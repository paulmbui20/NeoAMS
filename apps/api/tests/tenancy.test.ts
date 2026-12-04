// tests/tenancy.test.ts
// End-to-end multi-tenancy isolation tests:
// Owners and staff are strictly scoped to their assigned property with zero cross-tenant leaks,
// while global admins retain full system-wide access across all properties.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  assignStaff,
  createTestCtx,
  createUser,
  seedProperty,
  signIn,
  type TestCtx,
} from "./helpers";

describe("property multi-tenancy isolation", () => {
  let ctx: TestCtx;
  let propA: number;
  let propB: number;
  let roomA: number;
  let roomB: number;
  let roomTypeB: number;
  let ownerACookie: string;
  let ownerBCookie: string;
  let adminCookie: string;

  beforeAll(async () => {
    ctx = createTestCtx();
    const a = seedProperty(ctx, "Alpha Lodge");
    const b = seedProperty(ctx, "Beta Suites");
    propA = a.property.id;
    propB = b.property.id;
    roomA = a.room.id;
    roomB = b.room.id;
    roomTypeB = b.roomType.id;

    const ownerA = await createUser(ctx, {
      email: "owner-a@example.com",
      password: "Password123!",
    });
    const ownerB = await createUser(ctx, {
      email: "owner-b@example.com",
      password: "Password123!",
    });
    await createUser(ctx, {
      email: "god-admin@example.com",
      password: "Password123!",
      role: "admin",
    });

    assignStaff(ctx, propA, ownerA.id, "owner");
    assignStaff(ctx, propB, ownerB.id, "owner");

    ownerACookie = await signIn(ctx, "owner-a@example.com", "Password123!");
    ownerBCookie = await signIn(ctx, "owner-b@example.com", "Password123!");
    adminCookie = await signIn(ctx, "god-admin@example.com", "Password123!");
  });

  afterAll(async () => {
    await ctx.close();
  });

  it("blocks owner A from accessing property B endpoints", async () => {
    for (const url of [
      `/api/v1/properties/${propB}`,
      `/api/v1/properties/${propB}/staff`,
      `/api/v1/properties/${propB}/guests`,
      `/api/v1/properties/${propB}/bookings`,
      `/api/v1/properties/${propB}/rooms`,
      `/api/v1/properties/${propB}/amenities`,
      `/api/v1/properties/${propB}/services`,
      `/api/v1/properties/${propB}/expenses`,
      `/api/v1/properties/${propB}/expense-categories`,
      `/api/v1/properties/${propB}/reports/summary`,
      `/api/v1/properties/${propB}/audit-logs`,
    ]) {
      const res = await ctx.app.inject({
        method: "GET",
        url,
        headers: { cookie: ownerACookie },
      });
      expect(res.statusCode).toBe(403);
    }
  });

  it("isolates guests per property and allows same ID document across properties", async () => {
    const createA = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propA}/guests`,
      headers: { cookie: ownerACookie, "content-type": "application/json" },
      payload: {
        firstName: "Alice",
        lastName: "TenantA",
        phone: "0712000111",
        idType: "national_id",
        idNumber: "ID-998877",
        notes: "VIP at Alpha",
      },
    });
    expect(createA.statusCode).toBe(201);
    const guestAId = createA.json().id;

    // Property B cannot see guest A in search, get, or update
    const searchB = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propB}/guests?q=TenantA`,
      headers: { cookie: ownerBCookie },
    });
    expect(searchB.statusCode).toBe(200);
    expect(searchB.json().data).toHaveLength(0);

    const getB = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propB}/guests/${guestAId}`,
      headers: { cookie: ownerBCookie },
    });
    expect(getB.statusCode).toBe(404);

    const patchB = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/properties/${propB}/guests/${guestAId}`,
      headers: { cookie: ownerBCookie, "content-type": "application/json" },
      payload: { notes: "Hacked" },
    });
    expect(patchB.statusCode).toBe(404);

    // Property B cannot attach guest A to a booking at property B
    const bookWithA = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propB}/bookings`,
      headers: { cookie: ownerBCookie, "content-type": "application/json" },
      payload: {
        roomId: roomB,
        guestId: guestAId,
        stay: {
          type: "nightly",
          checkInDate: "2026-12-10",
          checkOutDate: "2026-12-12",
        },
        adults: 1,
      },
    });
    expect(bookWithA.statusCode).toBe(404);

    // Property B can create its own guest with the exact same ID document without collision
    const createB = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propB}/guests`,
      headers: { cookie: ownerBCookie, "content-type": "application/json" },
      payload: {
        firstName: "Alice",
        lastName: "TenantB",
        phone: "0712000111",
        idType: "national_id",
        idNumber: "ID-998877",
      },
    });
    expect(createB.statusCode).toBe(201);
    expect(createB.json().id).not.toBe(guestAId);

    // Additional guest on a booking must also belong to the same property
    const validBookingB = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propB}/bookings`,
      headers: { cookie: ownerBCookie, "content-type": "application/json" },
      payload: {
        roomId: roomB,
        guestId: createB.json().id,
        stay: {
          type: "nightly",
          checkInDate: "2026-12-10",
          checkOutDate: "2026-12-12",
        },
        adults: 2,
      },
    });
    expect(validBookingB.statusCode).toBe(201);
    const addGuestFromA = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propB}/bookings/${validBookingB.json().booking.id}/guests`,
      headers: { cookie: ownerBCookie, "content-type": "application/json" },
      payload: { guestId: guestAId },
    });
    expect(addGuestFromA.statusCode).toBe(404);
  });

  it("isolates expense categories and expenses per property", async () => {
    const catA = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propA}/expense-categories`,
      headers: { cookie: ownerACookie, "content-type": "application/json" },
      payload: { name: "Utilities", description: "Power and water" },
    });
    expect(catA.statusCode).toBe(201);
    const catAId = catA.json().id;

    const expenseA = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propA}/expenses`,
      headers: { cookie: ownerACookie, "content-type": "application/json" },
      payload: {
        categoryId: catAId,
        description: "Alpha-only expense",
        amountCents: 1000,
        expenseDate: "2026-12-04",
      },
    });
    expect(expenseA.statusCode).toBe(201);

    // Property B does not see Property A's category
    const listB = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propB}/expense-categories`,
      headers: { cookie: ownerBCookie },
    });
    expect(listB.statusCode).toBe(200);
    expect(listB.json().data).toHaveLength(0);

    const expensesB = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propB}/expenses`,
      headers: { cookie: ownerBCookie },
    });
    expect(expensesB.statusCode).toBe(200);
    expect(expensesB.json().data).toHaveLength(0);
    const summaryB = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propB}/reports/summary`,
      headers: { cookie: ownerBCookie },
    });
    expect(summaryB.statusCode).toBe(200);
    expect(summaryB.json().expenseCents).toBe(0);

    // Property B cannot edit, delete, or use Property A's category
    const patchB = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/properties/${propB}/expense-categories/${catAId}`,
      headers: { cookie: ownerBCookie, "content-type": "application/json" },
      payload: { name: "Hijacked" },
    });
    expect(patchB.statusCode).toBe(404);

    const delB = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/properties/${propB}/expense-categories/${catAId}`,
      headers: { cookie: ownerBCookie },
    });
    expect(delB.statusCode).toBe(404);

    const expB = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propB}/expenses`,
      headers: { cookie: ownerBCookie, "content-type": "application/json" },
      payload: {
        categoryId: catAId,
        description: "Cross-tenant expense",
        amountCents: 1000,
        expenseDate: "2026-12-04",
      },
    });
    expect(expB.statusCode).toBe(404);

    // Property B can independently create a category with the same name
    const catB = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propB}/expense-categories`,
      headers: { cookie: ownerBCookie, "content-type": "application/json" },
      payload: { name: "Utilities" },
    });
    expect(catB.statusCode).toBe(201);
  });

  it("isolates amenities and services per property", async () => {
    const amA = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propA}/amenities`,
      headers: { cookie: ownerACookie, "content-type": "application/json" },
      payload: { name: "WiFi", icon: "wifi" },
    });
    expect(amA.statusCode).toBe(201);
    const amAId = amA.json().id;

    // Property B does not see Property A's amenity
    const listB = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propB}/amenities`,
      headers: { cookie: ownerBCookie },
    });
    expect(listB.statusCode).toBe(200);
    expect(listB.json().data.all).toHaveLength(0);

    // Property B cannot edit, delete, or attach Property A's amenity
    expect(
      (
        await ctx.app.inject({
          method: "PATCH",
          url: `/api/v1/properties/${propB}/amenities/${amAId}`,
          headers: { cookie: ownerBCookie, "content-type": "application/json" },
          payload: { name: "No WiFi" },
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await ctx.app.inject({
          method: "DELETE",
          url: `/api/v1/properties/${propB}/amenities/${amAId}`,
          headers: { cookie: ownerBCookie },
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await ctx.app.inject({
          method: "PUT",
          url: `/api/v1/properties/${propB}/amenities`,
          headers: { cookie: ownerBCookie, "content-type": "application/json" },
          payload: { amenityIds: [amAId] },
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await ctx.app.inject({
          method: "PUT",
          url: `/api/v1/properties/${propB}/room-types/${roomTypeB}/amenities`,
          headers: { cookie: ownerBCookie, "content-type": "application/json" },
          payload: { amenityIds: [amAId] },
        })
      ).statusCode,
    ).toBe(404);

    // Property B can independently create "WiFi"
    expect(
      (
        await ctx.app.inject({
          method: "POST",
          url: `/api/v1/properties/${propB}/amenities`,
          headers: { cookie: ownerBCookie, "content-type": "application/json" },
          payload: { name: "WiFi" },
        })
      ).statusCode,
    ).toBe(201);
  });

  it("isolates audit logs per property", async () => {
    const bookA = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propA}/bookings`,
      headers: { cookie: ownerACookie, "content-type": "application/json" },
      payload: {
        roomId: roomA,
        guest: {
          firstName: "Audit",
          lastName: "GuestA",
          phone: "0712000222",
        },
        stay: {
          type: "nightly",
          checkInDate: "2026-12-15",
          checkOutDate: "2026-12-16",
        },
        adults: 1,
      },
    });
    expect(bookA.statusCode).toBe(201);
    const bookingAId = String(bookA.json().booking.id);

    const bookingLookupB = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propB}/bookings/${bookingAId}`,
      headers: { cookie: ownerBCookie },
    });
    expect(bookingLookupB.statusCode).toBe(404);

    const paymentA = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propA}/bookings/${bookingAId}/payments`,
      headers: { cookie: ownerACookie, "content-type": "application/json" },
      payload: {
        type: "payment",
        amountCents: 100_000,
        paymentMethod: "cash",
      },
    });
    expect(paymentA.statusCode).toBe(201);
    const paymentId = paymentA.json().payment.id;

    const paymentsB = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propB}/payments`,
      headers: { cookie: ownerBCookie },
    });
    expect(paymentsB.statusCode).toBe(200);
    expect(paymentsB.json().data).toHaveLength(0);

    const reviewPaymentB = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propB}/payments/${paymentId}/review`,
      headers: { cookie: ownerBCookie, "content-type": "application/json" },
      payload: { decision: "failed" },
    });
    expect(reviewPaymentB.statusCode).toBe(404);

    const logsA = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propA}/audit-logs`,
      headers: { cookie: ownerACookie },
    });
    expect(logsA.statusCode).toBe(200);
    expect(logsA.json().data.some((l: any) => l.entityId === bookingAId)).toBe(
      true,
    );

    const logsB = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/properties/${propB}/audit-logs`,
      headers: { cookie: ownerBCookie },
    });
    expect(logsB.statusCode).toBe(200);
    expect(
      logsB
        .json()
        .data.some(
          (l: any) => l.entity === "booking" && l.entityId === bookingAId,
        ),
    ).toBe(false);
  });

  it("prevents owners from adding another owner, while global admins have full system access", async () => {
    const ownerAddOwner = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propA}/staff`,
      headers: { cookie: ownerACookie, "content-type": "application/json" },
      payload: {
        name: "Rogue Co-Owner",
        email: "rogue-owner@example.com",
        tempPassword: "Password123!",
        role: "owner",
      },
    });
    expect(ownerAddOwner.statusCode).toBe(403);
    expect(ownerAddOwner.json().error.code).toBe("OWNER_ADMIN_ONLY");

    // Global admin (not on propertyStaff) can access and manage BOTH properties
    for (const p of [propA, propB]) {
      expect(
        (
          await ctx.app.inject({
            method: "GET",
            url: `/api/v1/properties/${p}/guests`,
            headers: { cookie: adminCookie },
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await ctx.app.inject({
            method: "GET",
            url: `/api/v1/properties/${p}/audit-logs`,
            headers: { cookie: adminCookie },
          })
        ).statusCode,
      ).toBe(200);
    }

    const adminAddOwner = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propA}/staff`,
      headers: { cookie: adminCookie, "content-type": "application/json" },
      payload: {
        name: "Legit Co-Owner",
        email: "legit-owner@example.com",
        tempPassword: "Password123!",
        role: "owner",
      },
    });
    expect(adminAddOwner.statusCode).toBe(201);
  });
});
