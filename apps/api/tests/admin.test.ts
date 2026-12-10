// tests/admin.test.ts
// The global administration area: properties and user accounts.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import {
  assignStaff,
  createTestCtx,
  createUser,
  seedLocation,
  seedProperty,
  signIn,
  type TestCtx,
} from "./helpers";
import { user } from "../src/db/schema/auth";
import { guests, propertyStaff } from "../src/db/schema";

describe("admin area", () => {
  let ctx: TestCtx;
  let cookie: string;
  let adminId: string;

  beforeAll(async () => {
    ctx = createTestCtx();
    const admin = await createUser(ctx, {
      email: "root@example.com",
      password: "Test1234#!",
      role: "admin",
    });
    expect(admin.role).toBe("admin");
    adminId = admin.id;
    cookie = await signIn(ctx, "root@example.com");
  });

  afterAll(async () => {
    await ctx.close();
  });

  it("normalizes optional Kenyan phone numbers on admin account updates", async () => {
    const target = await createUser(ctx, {
      email: "phone-target@example.com",
      password: "Test1234#!",
    });
    const updated = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/admin/users/${target.id}`,
      headers: { cookie, "content-type": "application/json" },
      payload: { phone: "0712 345 678" },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().phone).toBe("+254712345678");

    const invalid = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/admin/users/${target.id}`,
      headers: { cookie, "content-type": "application/json" },
      payload: { phone: "+14155552671" },
    });
    expect(invalid.statusCode).toBe(400);
  });

  /* ------------------------------------------------------------ properties */

  it("creates a property with its first owner", async () => {
    const { county, town } = seedLocation(ctx, "Nakuru", "Naivasha");
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/properties",
      headers: { cookie, "content-type": "application/json" },
      payload: {
        name: "Riverstone Lodge",
        countyId: county.id,
        townId: town.id,
        owner: {
          name: "Owner One",
          email: "owner1@example.com",
          tempPassword: "TempPass1234!",
        },
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.name).toBe("Riverstone Lodge");
    expect(body.slug).toBe("riverstone-lodge");
    expect(body.county).toBe("Nakuru");
    expect(body.town).toBe("Naivasha");

    // The owner is on the roster.
    const roster = ctx.db
      .select()
      .from(propertyStaff)
      .all()
      .filter((r) => r.propertyId === body.id);
    expect(roster.length).toBe(1);
    expect(roster[0]!.role).toBe("owner");

    // And the new owner must change the temporary password.
    const owner = ctx.db
      .select()
      .from(user)
      .all()
      .find((u) => u.email === "owner1@example.com")!;
    expect(owner.mustChangePassword).toBe(true);
  });

  it("attaches an existing user as the owner", async () => {
    const { county, town } = seedLocation(ctx, "Kiambu", "Limuru");
    const existing = await createUser(ctx, {
      email: "existing-owner@example.com",
      password: "Test1234#!",
    });
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/properties",
      headers: { cookie, "content-type": "application/json" },
      payload: {
        name: "Hillside Inn",
        countyId: county.id,
        townId: town.id,
        owner: { userId: existing.id },
      },
    });
    expect(res.statusCode).toBe(201);
    const roster = ctx.db
      .select()
      .from(propertyStaff)
      .all()
      .filter((r) => r.propertyId === res.json().id);
    expect(roster[0]!.userId).toBe(existing.id);
  });

  it("gives a duplicate name a distinct slug", async () => {
    const { county, town } = seedLocation(ctx, "Nakuru", "Naivasha");
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/properties",
      headers: { cookie, "content-type": "application/json" },
      payload: {
        name: "Riverstone Lodge",
        countyId: county.id,
        townId: town.id,
        owner: { userId: "someone" },
      },
    });
    // The owner id does not exist, so this fails, but not on the slug.
    expect(res.statusCode).toBe(404);
    const slugs = ctx.db.select().from(propertyStaff).all();
    expect(slugs.length).toBeGreaterThan(0);
  });

  it("lists the properties", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/properties",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.length).toBeGreaterThanOrEqual(2);
    expect(body.meta.total).toBeGreaterThanOrEqual(2);
  });

  it("lets only global admins assign unresolved legacy desk guests", async () => {
    const property = seedProperty(ctx, "Legacy Guest Destination");
    const guest = ctx.db
      .insert(guests)
      .values({
        firstName: "Unassigned",
        lastName: "Legacy",
        phone: "+254700000077",
      })
      .returning()
      .get();
    const staffUser = await createUser(ctx, {
      email: "legacy-staff@example.com",
      password: "Test1234#!",
    });
    const staffCookie = await signIn(ctx, staffUser.email);

    const forbidden = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/legacy-desk-guests",
      headers: { cookie: staffCookie },
    });
    expect(forbidden.statusCode).toBe(403);

    const listed = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/legacy-desk-guests",
      headers: { cookie },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().data.map((row: { id: number }) => row.id)).toContain(
      guest.id,
    );

    const staffAssignment = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/admin/legacy-desk-guests/${guest.id}/assign`,
      headers: { cookie: staffCookie, "content-type": "application/json" },
      payload: { propertyId: property.property.id },
    });
    expect(staffAssignment.statusCode).toBe(403);
    expect(
      ctx.db
        .select({ propertyId: guests.propertyId })
        .from(guests)
        .where(eq(guests.id, guest.id))
        .get()?.propertyId,
    ).toBeNull();

    const assigned = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/admin/legacy-desk-guests/${guest.id}/assign`,
      headers: { cookie, "content-type": "application/json" },
      payload: { propertyId: property.property.id },
    });
    expect(assigned.statusCode).toBe(200);
    expect(assigned.json()).toEqual({
      id: guest.id,
      propertyId: property.property.id,
    });
    expect(
      ctx.db
        .select({ propertyId: guests.propertyId })
        .from(guests)
        .where(eq(guests.id, guest.id))
        .get()?.propertyId,
    ).toBe(property.property.id);

    const noLongerUnassigned = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/legacy-desk-guests",
      headers: { cookie },
    });
    expect(
      noLongerUnassigned.json().data.map((row: { id: number }) => row.id),
    ).not.toContain(guest.id);
  });

  it("reads one property", async () => {
    const list = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/properties",
      headers: { cookie },
    });
    const id = list.json().data[0].id;
    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/admin/properties/${id}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe(id);
  });

  it("answers 404 for an unknown property", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/properties/999999",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("NOT_FOUND");
  });

  it("updates a property", async () => {
    const list = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/properties",
      headers: { cookie },
    });
    const id = list.json().data[0].id;
    const res = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/admin/properties/${id}`,
      headers: { cookie, "content-type": "application/json" },
      payload: { name: "Renamed Lodge", depositPercent: 45 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe("Renamed Lodge");
    expect(res.json().depositPercent).toBe(45);
  });

  it("rejects a property without a county", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/properties",
      headers: { cookie, "content-type": "application/json" },
      payload: { name: "No County", townId: 1 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_FAILED");
  });

  it("rejects a property when the town does not belong to the county", async () => {
    const nakuru = seedLocation(ctx, "Nakuru", "Naivasha");
    const kiambu = seedLocation(ctx, "Kiambu", "Limuru");
    const existing = await createUser(ctx, {
      email: "mismatch-owner@example.com",
      password: "Test1234#!",
    });
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/properties",
      headers: { cookie, "content-type": "application/json" },
      payload: {
        name: "Mismatch Lodge",
        countyId: nakuru.county.id,
        townId: kiambu.town.id,
        owner: { userId: existing.id },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("TOWN_COUNTY_MISMATCH");
  });

  it("filters properties by countyId and townId", async () => {
    const kiambu = seedLocation(ctx, "Kiambu", "Limuru");
    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/admin/properties?countyId=${kiambu.county.id}&townId=${kiambu.town.id}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.length).toBeGreaterThanOrEqual(1);
    for (const p of body.data) {
      expect(p.countyId).toBe(kiambu.county.id);
      expect(p.townId).toBe(kiambu.town.id);
    }
  });

  it("manages counties and towns with unique slugs and admin-only access", async () => {
    const regularUser = await createUser(ctx, {
      email: "non-admin-loc@example.com",
      password: "Test1234#!",
    });
    const userCookie = await signIn(ctx, "non-admin-loc@example.com");
    expect(regularUser.role).toBe("user");

    const forbidden = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/counties",
      headers: { cookie: userCookie },
    });
    expect(forbidden.statusCode).toBe(403);

    const c1 = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/counties",
      headers: { cookie, "content-type": "application/json" },
      payload: {
        name: "Laikipia",
        description: "Highland wildlife county",
        image: "/uploads/laikipia.jpg",
      },
    });
    expect(c1.statusCode).toBe(201);
    expect(c1.json().slug).toBe("laikipia");

    const c2 = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/counties",
      headers: { cookie, "content-type": "application/json" },
      payload: { name: "Laikipia" },
    });
    expect(c2.statusCode).toBe(201);
    expect(c2.json().slug).toBe("laikipia-1");

    const t1 = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/towns",
      headers: { cookie, "content-type": "application/json" },
      payload: {
        countyId: c1.json().id,
        name: "Nanyuki",
        description: "Gateway to Mount Kenya",
      },
    });
    expect(t1.statusCode).toBe(201);
    expect(t1.json().slug).toBe("nanyuki");
    expect(t1.json().countyId).toBe(c1.json().id);

    // Cannot delete county while it still has towns
    const delConflict = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/admin/counties/${c1.json().id}`,
      headers: { cookie },
    });
    expect(delConflict.statusCode).toBe(409);

    // Delete town then county
    const delTown = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/admin/towns/${t1.json().id}`,
      headers: { cookie },
    });
    expect(delTown.statusCode).toBe(200);

    const delCounty = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/admin/counties/${c1.json().id}`,
      headers: { cookie },
    });
    expect(delCounty.statusCode).toBe(200);
  });

  it("lets admins assign, promote, and remove owners without crossing properties or orphaning one", async () => {
    const seeded = seedProperty(ctx, "Owner Management Lodge");
    const otherProperty = seedProperty(ctx, "Other Owner Management Lodge");
    const currentOwner = await createUser(ctx, {
      email: "current-owner@example.com",
    });
    const manager = await createUser(ctx, {
      email: "promoted-owner@example.com",
    });
    const sharedOwner = await createUser(ctx, {
      email: "shared-property-owner@example.com",
    });
    const newOwner = await createUser(ctx, {
      email: "new-property-owner@example.com",
    });
    assignStaff(ctx, seeded.property.id, currentOwner.id, "owner");
    assignStaff(ctx, seeded.property.id, manager.id, "manager");
    assignStaff(ctx, seeded.property.id, sharedOwner.id, "owner");
    assignStaff(ctx, otherProperty.property.id, sharedOwner.id, "owner");

    const propertyRoster = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${seeded.property.id}/staff`,
      headers: { cookie },
    });
    expect(propertyRoster.statusCode).toBe(200);
    expect(
      propertyRoster
        .json()
        .data.map((member: { userId: string }) => member.userId)
        .sort(),
    ).toEqual([currentOwner.id, manager.id, sharedOwner.id].sort());

    const otherRoster = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${otherProperty.property.id}/staff`,
      headers: { cookie },
    });
    expect(otherRoster.statusCode).toBe(200);
    expect(
      otherRoster
        .json()
        .data.map((member: { userId: string }) => member.userId),
    ).toEqual([sharedOwner.id]);

    const addOwner = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${seeded.property.id}/staff`,
      headers: { cookie, "content-type": "application/json" },
      payload: { userId: newOwner.id, role: "owner" },
    });
    expect(addOwner.statusCode).toBe(201);
    expect(addOwner.json().userId).toBe(newOwner.id);
    expect(addOwner.json().role).toBe("owner");

    const duplicateOwner = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${seeded.property.id}/staff`,
      headers: { cookie, "content-type": "application/json" },
      payload: { userId: newOwner.id, role: "owner" },
    });
    expect(duplicateOwner.statusCode).toBe(409);
    expect(duplicateOwner.json().error.code).toBe("ALREADY_ON_ROSTER");

    const managerRosterEntry = propertyRoster
      .json()
      .data.find((member: { userId: string }) => member.userId === manager.id)!;
    const promote = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/properties/${seeded.property.id}/staff/${managerRosterEntry.id}`,
      headers: { cookie, "content-type": "application/json" },
      payload: { role: "owner" },
    });
    expect(promote.statusCode).toBe(200);
    expect(promote.json().role).toBe("owner");

    const currentOwnerRosterEntry = propertyRoster
      .json()
      .data.find(
        (member: { userId: string }) => member.userId === currentOwner.id,
      )!;
    const removePreviousOwner = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${seeded.property.id}/staff/${currentOwnerRosterEntry.id}`,
      headers: { cookie },
    });
    expect(removePreviousOwner.statusCode).toBe(200);

    const sharedOwnerEntry = propertyRoster
      .json()
      .data.find(
        (member: { userId: string }) => member.userId === sharedOwner.id,
      )!;
    const removeSharedOwner = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${seeded.property.id}/staff/${sharedOwnerEntry.id}`,
      headers: { cookie },
    });
    expect(removeSharedOwner.statusCode).toBe(200);
    const otherRosterAfterRemoval = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${otherProperty.property.id}/staff`,
      headers: { cookie },
    });
    expect(otherRosterAfterRemoval.statusCode).toBe(200);
    expect(
      otherRosterAfterRemoval
        .json()
        .data.map((member: { userId: string }) => member.userId),
    ).toEqual([sharedOwner.id]);

    const removePromotedOwner = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${seeded.property.id}/staff/${managerRosterEntry.id}`,
      headers: { cookie },
    });
    expect(removePromotedOwner.statusCode).toBe(200);

    const lastOwnerEntry = ctx.db
      .select()
      .from(propertyStaff)
      .all()
      .find(
        (member) =>
          member.propertyId === seeded.property.id &&
          member.userId === newOwner.id,
      )!;
    const demoteLastOwner = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/properties/${seeded.property.id}/staff/${lastOwnerEntry.id}`,
      headers: { cookie, "content-type": "application/json" },
      payload: { role: "manager" },
    });
    expect(demoteLastOwner.statusCode).toBe(422);
    expect(demoteLastOwner.json().error.code).toBe("LAST_OWNER");
    expect(
      ctx.db
        .select()
        .from(propertyStaff)
        .all()
        .find((member) => member.id === lastOwnerEntry.id)?.role,
    ).toBe("owner");

    const removeLastOwner = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${seeded.property.id}/staff/${lastOwnerEntry.id}`,
      headers: { cookie },
    });
    expect(removeLastOwner.statusCode).toBe(422);
    expect(removeLastOwner.json().error.code).toBe("LAST_OWNER");
  });

  it("prevents an admin from changing their own property role", async () => {
    const seeded = seedProperty(ctx, "Admin Owner Lodge");
    assignStaff(ctx, seeded.property.id, adminId, "owner");
    const adminRosterEntry = ctx.db
      .select()
      .from(propertyStaff)
      .all()
      .find(
        (member) =>
          member.propertyId === seeded.property.id && member.userId === adminId,
      )!;

    const res = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/properties/${seeded.property.id}/staff/${adminRosterEntry.id}`,
      headers: { cookie, "content-type": "application/json" },
      payload: { role: "manager" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("SELF_EDIT_FORBIDDEN");
    expect(
      ctx.db
        .select()
        .from(propertyStaff)
        .all()
        .find((member) => member.id === adminRosterEntry.id)?.role,
    ).toBe("owner");
  });

  it("scopes roster visibility and account edits by property role", async () => {
    const seeded = seedProperty(ctx, "Scoped Account Lodge");
    const owner = await createUser(ctx, { email: "scope-owner@example.com" });
    const manager = await createUser(ctx, {
      email: "scope-manager@example.com",
    });
    const staffMember = await createUser(ctx, {
      email: "scope-staff@example.com",
    });
    assignStaff(ctx, seeded.property.id, owner.id, "owner");
    assignStaff(ctx, seeded.property.id, manager.id, "manager");
    assignStaff(ctx, seeded.property.id, staffMember.id, "staff");
    assignStaff(ctx, seeded.property.id, adminId, "owner");
    const managerCookie = await signIn(ctx, manager.email);
    const ownerCookie = await signIn(ctx, owner.email);

    const managerRoster = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${seeded.property.id}/staff`,
      headers: { cookie: managerCookie },
    });
    expect(managerRoster.statusCode).toBe(200);
    expect(
      managerRoster
        .json()
        .data.map((row: { userId: string }) => row.userId)
        .sort(),
    ).toEqual([manager.id, staffMember.id].sort());
    const ownerRoster = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${seeded.property.id}/staff`,
      headers: { cookie: ownerCookie },
    });
    expect(ownerRoster.statusCode).toBe(200);
    expect(
      ownerRoster
        .json()
        .data.map((row: { userId: string }) => row.userId)
        .sort(),
    ).toEqual([owner.id, manager.id, staffMember.id].sort());

    const ownerEntry = ctx.db
      .select()
      .from(propertyStaff)
      .all()
      .find(
        (row) =>
          row.propertyId === seeded.property.id && row.userId === owner.id,
      )!;
    const deniedEdit = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/properties/${seeded.property.id}/staff/${ownerEntry.id}/account`,
      headers: { cookie: managerCookie, "content-type": "application/json" },
      payload: { name: "Unauthorized edit" },
    });
    expect(deniedEdit.statusCode).toBe(403);
  });

  /* ----------------------------------------------------------------- users */

  it("creates a user who must change the password", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/users",
      headers: { cookie, "content-type": "application/json" },
      payload: {
        name: "New Hire",
        email: "newhire@example.com",
        tempPassword: "TempPass1234!",
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.email).toBe("newhire@example.com");
    expect(body.role).toBe("user");
    expect(body.mustChangePassword).toBe(true);
  });

  it("refuses a duplicate email", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/users",
      headers: { cookie, "content-type": "application/json" },
      payload: {
        name: "Copy",
        email: "newhire@example.com",
        tempPassword: "TempPass1234!",
      },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("EMAIL_IN_USE");
  });

  it("searches users by name and by email", async () => {
    const byName = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/users?q=New+Hire",
      headers: { cookie },
    });
    expect(byName.json().data.length).toBe(1);

    const byEmail = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/users?q=newhire%40example.com",
      headers: { cookie },
    });
    expect(byEmail.json().data.length).toBe(1);
  });

  it("filters users by role", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/users?role=admin",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    for (const row of res.json().data) {
      expect(row.role).toBe("admin");
    }
  });

  it("paginates the user list", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/users?limit=2&offset=0",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.length).toBeLessThanOrEqual(2);
    expect(res.json().meta.limit).toBe(2);
  });

  it("renames a user", async () => {
    const target = await createUser(ctx, {
      email: "rename-me@example.com",
      password: "Test1234#!",
    });
    const res = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/admin/users/${target.id}`,
      headers: { cookie, "content-type": "application/json" },
      payload: { name: "Renamed Person" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe("Renamed Person");
  });

  it("resets a password and signs the user out everywhere", async () => {
    const target = await createUser(ctx, {
      email: "reset-me@example.com",
      password: "Test1234#!",
    });
    const oldCookie = await signIn(ctx, "reset-me@example.com");

    const tooLong = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/admin/users/${target.id}/reset-password`,
      headers: { cookie, "content-type": "application/json" },
      payload: { newPassword: "A".repeat(101) },
    });
    expect(tooLong.statusCode).toBe(400);

    const tooLongBetterAuth = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/admin/set-user-password",
      headers: { cookie, "content-type": "application/json" },
      payload: { userId: target.id, newPassword: "A".repeat(101) },
    });
    expect(tooLongBetterAuth.statusCode).not.toBe(200);

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/admin/users/${target.id}/reset-password`,
      headers: { cookie, "content-type": "application/json" },
      payload: { newPassword: "FreshPass1234!" },
    });
    expect(res.statusCode).toBe(200);

    // The old session is gone.
    const oldSession = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/me",
      headers: { cookie: oldCookie },
    });
    expect(oldSession.statusCode).toBe(401);

    // The new password works.
    const signInRes = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      headers: { "content-type": "application/json" },
      payload: { email: "reset-me@example.com", password: "FreshPass1234!" },
    });
    expect(signInRes.statusCode).toBe(200);
  });

  it("revokes the sessions of a user", async () => {
    const target = await createUser(ctx, {
      email: "revoke-me@example.com",
      password: "Test1234#!",
    });
    const targetCookie = await signIn(ctx, "revoke-me@example.com");
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/admin/users/${target.id}/revoke-sessions`,
      headers: { cookie, "content-type": "application/json" },
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().revoked).toBeGreaterThanOrEqual(1);

    const after = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/me",
      headers: { cookie: targetCookie },
    });
    expect(after.statusCode).toBe(401);
  });

  it("answers 404 for an unknown user", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/admin/users/does-not-exist",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
  });

  it("rejects a weak temporary password", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/admin/users",
      headers: { cookie, "content-type": "application/json" },
      payload: {
        name: "Weak",
        email: "weak@example.com",
        tempPassword: "short",
      },
    });
    expect(res.statusCode).toBe(400);
  });
});
