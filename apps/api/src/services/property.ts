// src/services/property.ts
// Property settings and the staff roster for one property.
import { and, desc, eq, sql } from "drizzle-orm";
import {
  ConflictError,
  ForbiddenError,
  InvalidStateError,
  NotFoundError,
  ValidationError,
} from "../core/errors";
import type { Db } from "../db";
import { counties, properties, propertyStaff, towns } from "../db/schema";
import { user } from "../db/schema/auth";
import type { PropertyRole } from "@neoams/shared";
import type { UsersService } from "./users";
import { normalizeKenyanPhone } from "../core/normalize";

export const createPropertyService = ({
  db,
  users,
}: {
  db: Db;
  users: UsersService;
}) => {
  const get = (propertyId: number) => {
    const property = db
      .select({
        id: properties.id,
        name: properties.name,
        slug: properties.slug,
        description: properties.description,
        country: properties.country,
        countyId: properties.countyId,
        townId: properties.townId,
        county: counties.name,
        town: towns.name,
        address: properties.address,
        phone: properties.phone,
        email: properties.email,
        latitude: properties.latitude,
        longitude: properties.longitude,
        isActive: properties.isActive,
        checkInTime: properties.checkInTime,
        checkOutTime: properties.checkOutTime,
        depositPercent: properties.depositPercent,
        createdAt: properties.createdAt,
        updatedAt: properties.updatedAt,
      })
      .from(properties)
      .innerJoin(counties, eq(counties.id, properties.countyId))
      .innerJoin(towns, eq(towns.id, properties.townId))
      .where(eq(properties.id, propertyId))
      .get();
    if (!property) throw new NotFoundError("Property");
    return property;
  };

  const update = (
    propertyId: number,
    patch: Partial<{
      name: string;
      description: string;
      country: string;
      countyId: number;
      townId: number;
      address: string;
      phone: string;
      email: string;
      checkInTime: string;
      checkOutTime: string;
      depositPercent: number;
    }>,
  ) => {
    const existing = get(propertyId);
    if (patch.countyId !== undefined || patch.townId !== undefined) {
      const nextCountyId = patch.countyId ?? existing.countyId;
      const nextTownId = patch.townId ?? existing.townId;
      const county = db
        .select()
        .from(counties)
        .where(eq(counties.id, nextCountyId))
        .get();
      if (!county) throw new NotFoundError("County");
      const town = db
        .select()
        .from(towns)
        .where(eq(towns.id, nextTownId))
        .get();
      if (!town) throw new NotFoundError("Town");
      if (town.countyId !== county.id) {
        throw new ValidationError(
          "Selected town does not belong to the selected county",
          undefined,
          "TOWN_COUNTY_MISMATCH",
        );
      }
    }
    db.update(properties).set(patch).where(eq(properties.id, propertyId)).run();
    return get(propertyId);
  };

  const listStaff = (
    propertyId: number,
    actor: { id: string; role: string },
  ) => {
    const rows = db
      .select({
        id: propertyStaff.id,
        userId: propertyStaff.userId,
        role: propertyStaff.role,
        globalRole: user.role,
        name: user.name,
        email: user.email,
        phone: user.phone,
        image: user.image,
        banned: user.banned,
        mustChangePassword: user.mustChangePassword,
        createdAt: propertyStaff.createdAt,
      })
      .from(propertyStaff)
      .innerJoin(user, eq(user.id, propertyStaff.userId))
      .where(eq(propertyStaff.propertyId, propertyId))
      .orderBy(desc(propertyStaff.createdAt))
      .all();
    const publicRows = (visible: typeof rows) =>
      visible.map(({ globalRole: _globalRole, ...row }) => row);
    if (actor.role === "admin") return publicRows(rows);
    const actorRole = db
      .select({ role: propertyStaff.role })
      .from(propertyStaff)
      .where(
        and(
          eq(propertyStaff.propertyId, propertyId),
          eq(propertyStaff.userId, actor.id),
        ),
      )
      .get()?.role;
    const hierarchy = [
      "owner",
      "manager",
      "receptionist",
      "accountant",
      "staff",
    ];
    const actorRank = actorRole ? hierarchy.indexOf(actorRole) : -1;
    if (actorRank < 0) return [];
    return publicRows(
      rows.filter(
        (row) =>
          row.globalRole !== "admin" &&
          hierarchy.indexOf(row.role) >= actorRank,
      ),
    );
  };

  /** Edit account contact details only; authorization is evaluated against the
   * target's property role so global roles and unrelated fields stay protected. */
  const updateStaffAccount = (
    propertyId: number,
    staffId: number,
    patch: {
      name?: string;
      email?: string;
      image?: string | null;
      phone?: string | null;
    },
    actor: { id: string; role: string; isGlobalAdmin: boolean },
  ) => {
    const rosterEntry = db
      .select()
      .from(propertyStaff)
      .where(
        and(
          eq(propertyStaff.id, staffId),
          eq(propertyStaff.propertyId, propertyId),
        ),
      )
      .get();
    if (!rosterEntry) throw new NotFoundError("Staff member");
    const userId = rosterEntry.userId;
    const target = db.select().from(user).where(eq(user.id, userId)).get();
    if (!target) throw new NotFoundError("Staff member");
    if (!actor.isGlobalAdmin) {
      const actorRole = db
        .select({ role: propertyStaff.role })
        .from(propertyStaff)
        .where(
          and(
            eq(propertyStaff.propertyId, propertyId),
            eq(propertyStaff.userId, actor.id),
          ),
        )
        .get()?.role;
      const targetRole = rosterEntry.role;
      if (!actorRole || !targetRole) throw new NotFoundError("Staff member");
      const hierarchy = [
        "owner",
        "manager",
        "receptionist",
        "accountant",
        "staff",
      ];
      if (
        hierarchy.indexOf(targetRole) < 0 ||
        hierarchy.indexOf(targetRole) < hierarchy.indexOf(actorRole)
      ) {
        throw new ForbiddenError(
          "ACCOUNT_SCOPE_FORBIDDEN",
          "You cannot edit this account",
        );
      }
    }
    if (
      patch.email !== undefined &&
      patch.email !== target.email &&
      db.select().from(user).where(eq(user.email, patch.email)).get()
    ) {
      throw new ConflictError(
        "EMAIL_IN_USE",
        "That email is already registered",
      );
    }
    const values = { ...patch, updatedAt: new Date() };
    if (patch.phone !== undefined)
      values.phone =
        patch.phone === null || patch.phone.trim() === ""
          ? null
          : normalizeKenyanPhone(patch.phone);
    db.update(user).set(values).where(eq(user.id, userId)).run();
    return db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        image: user.image,
      })
      .from(user)
      .where(eq(user.id, userId))
      .get()!;
  };

  const banStaffAccount = (
    propertyId: number,
    staffId: number,
    reason: string | undefined,
    actor: { id: string; role: string; isGlobalAdmin: boolean },
  ) => {
    const rosterEntry = db
      .select()
      .from(propertyStaff)
      .where(
        and(
          eq(propertyStaff.id, staffId),
          eq(propertyStaff.propertyId, propertyId),
        ),
      )
      .get();
    if (!rosterEntry) throw new NotFoundError("Staff member");
    const target = db
      .select()
      .from(user)
      .where(eq(user.id, rosterEntry.userId))
      .get();
    if (!target) throw new NotFoundError("Staff member");
    if (!actor.isGlobalAdmin) {
      const actorRole = db
        .select({ role: propertyStaff.role })
        .from(propertyStaff)
        .where(
          and(
            eq(propertyStaff.propertyId, propertyId),
            eq(propertyStaff.userId, actor.id),
          ),
        )
        .get()?.role;
      const hierarchy = [
        "owner",
        "manager",
        "receptionist",
        "accountant",
        "staff",
      ];
      if (
        target.role === "admin" ||
        !actorRole ||
        hierarchy.indexOf(rosterEntry.role) < hierarchy.indexOf(actorRole)
      )
        throw new ForbiddenError(
          "ACCOUNT_SCOPE_FORBIDDEN",
          "You cannot ban this account",
        );
    }
    return users.ban(target.id, reason);
  };

  const unbanStaffAccount = (
    propertyId: number,
    staffId: number,
    actor: { id: string; role: string; isGlobalAdmin: boolean },
  ) => {
    const rosterEntry = db
      .select()
      .from(propertyStaff)
      .where(
        and(
          eq(propertyStaff.id, staffId),
          eq(propertyStaff.propertyId, propertyId),
        ),
      )
      .get();
    if (!rosterEntry) throw new NotFoundError("Staff member");
    const target = db
      .select()
      .from(user)
      .where(eq(user.id, rosterEntry.userId))
      .get();
    if (!target) throw new NotFoundError("Staff member");
    if (!actor.isGlobalAdmin) {
      const actorRole = db
        .select({ role: propertyStaff.role })
        .from(propertyStaff)
        .where(
          and(
            eq(propertyStaff.propertyId, propertyId),
            eq(propertyStaff.userId, actor.id),
          ),
        )
        .get()?.role;
      const hierarchy = [
        "owner",
        "manager",
        "receptionist",
        "accountant",
        "staff",
      ];
      if (
        target.role === "admin" ||
        !actorRole ||
        hierarchy.indexOf(rosterEntry.role) < hierarchy.indexOf(actorRole)
      )
        throw new ForbiddenError(
          "ACCOUNT_SCOPE_FORBIDDEN",
          "You cannot unban this account",
        );
    }
    return users.unban(target.id);
  };

  const countOwners = (propertyId: number) =>
    db
      .select({ c: sql<number>`count(*)` })
      .from(propertyStaff)
      .where(
        and(
          eq(propertyStaff.propertyId, propertyId),
          eq(propertyStaff.role, "owner"),
        ),
      )
      .get()?.c ?? 0;

  const countPropertiesFor = (userId: string) =>
    db
      .select({ c: sql<number>`count(*)` })
      .from(propertyStaff)
      .where(eq(propertyStaff.userId, userId))
      .get()?.c ?? 0;

  /**
   * Add someone to the roster.
   * A new user is created with a temporary password and must change it.
   * An existing user is attached directly.
   */
  const addStaff = async (
    propertyId: number,
    input:
      | { userId: string; role: PropertyRole }
      | {
          name: string;
          email: string;
          tempPassword: string;
          role: PropertyRole;
        },
    actor: { id: string; role: string; isGlobalAdmin: boolean },
  ) => {
    get(propertyId);

    if (input.role === "owner" && !actor.isGlobalAdmin) {
      throw new ForbiddenError(
        "OWNER_ADMIN_ONLY",
        "Only an administrator can add an owner",
      );
    }

    let userId: string;
    if ("userId" in input) {
      const target = users.findById(input.userId);
      if (!target) throw new NotFoundError("User");
      userId = target.id;
    } else {
      userId = (
        await users.create({
          name: input.name,
          email: input.email,
          role: "user",
          tempPassword: input.tempPassword,
          mustChangePassword: true,
        })
      ).id;
    }

    const existing = db
      .select()
      .from(propertyStaff)
      .where(
        and(
          eq(propertyStaff.propertyId, propertyId),
          eq(propertyStaff.userId, userId),
        ),
      )
      .get();
    if (existing) {
      throw new ConflictError(
        "ALREADY_ON_ROSTER",
        "That person already works at this property",
      );
    }

    return db
      .insert(propertyStaff)
      .values({ propertyId, userId, role: input.role })
      .returning()
      .get();
  };

  /**
   * Change a role on the roster.
   * Owners manage everyone below them. Promoting to owner, or demoting an
   * owner, is admin-only — so the route passes `actorIsGlobalAdmin`.
   */
  const setRole = (
    propertyId: number,
    staffId: number,
    role: PropertyRole,
    actor: { id: string; role: string; isGlobalAdmin: boolean },
  ) => {
    const row = db
      .select()
      .from(propertyStaff)
      .where(
        and(
          eq(propertyStaff.id, staffId),
          eq(propertyStaff.propertyId, propertyId),
        ),
      )
      .get();
    if (!row) throw new NotFoundError("Staff member");

    if (row.userId === actor.id) {
      throw new ForbiddenError(
        "SELF_EDIT_FORBIDDEN",
        "You cannot change your own role here",
      );
    }

    const isOwnerMove = row.role === "owner" || role === "owner";
    if (isOwnerMove && !actor.isGlobalAdmin) {
      throw new ForbiddenError(
        "OWNER_ADMIN_ONLY",
        "Only an administrator can add or remove an owner",
      );
    }

    if (
      row.role === "owner" &&
      role !== "owner" &&
      countOwners(propertyId) <= 1
    ) {
      throw new InvalidStateError(
        "LAST_OWNER",
        "The last owner of this property cannot be demoted",
      );
    }

    db.update(propertyStaff)
      .set({ role, updatedAt: new Date() })
      .where(eq(propertyStaff.id, staffId))
      .run();

    return db
      .select()
      .from(propertyStaff)
      .where(eq(propertyStaff.id, staffId))
      .get()!;
  };

  /** Remove someone from the roster. The last owner is protected. */
  const removeStaff = (
    propertyId: number,
    staffId: number,
    actor: { id: string; role: string; isGlobalAdmin: boolean },
  ) => {
    const row = db
      .select()
      .from(propertyStaff)
      .where(
        and(
          eq(propertyStaff.id, staffId),
          eq(propertyStaff.propertyId, propertyId),
        ),
      )
      .get();
    if (!row) throw new NotFoundError("Staff member");

    if (row.userId === actor.id) {
      throw new ForbiddenError(
        "SELF_EDIT_FORBIDDEN",
        "You cannot remove yourself from a property",
      );
    }

    if (row.role === "owner" && !actor.isGlobalAdmin) {
      throw new ForbiddenError(
        "OWNER_ADMIN_ONLY",
        "Only an administrator can remove an owner",
      );
    }

    if (row.role === "owner" && countOwners(propertyId) <= 1) {
      throw new InvalidStateError(
        "LAST_OWNER",
        "The last owner of this property cannot be removed",
      );
    }

    db.delete(propertyStaff).where(eq(propertyStaff.id, staffId)).run();
    return { removed: true };
  };

  /**
   * Reset a staff member's password.
   * An owner may only reset someone who works at no other property; otherwise
   * the reset would leak access to properties the owner cannot see.
   */
  const resetPassword = async (
    propertyId: number,
    staffId: number,
    newPassword: string,
    actor: { id: string; role: string; isGlobalAdmin: boolean },
  ) => {
    const row = db
      .select()
      .from(propertyStaff)
      .where(
        and(
          eq(propertyStaff.id, staffId),
          eq(propertyStaff.propertyId, propertyId),
        ),
      )
      .get();
    if (!row) throw new NotFoundError("Staff member");

    if (!actor.isGlobalAdmin && countPropertiesFor(row.userId) > 1) {
      throw new ForbiddenError(
        "MULTI_PROPERTY_RESET",
        "This person works at more than one property; ask an administrator",
      );
    }

    await users.setPassword(row.userId, newPassword);
    users.revokeSessions(row.userId);
    db.update(user)
      .set({ mustChangePassword: true })
      .where(eq(user.id, row.userId))
      .run();
    return { reset: true, userId: row.userId };
  };

  return {
    get,
    update,
    listStaff,
    updateStaffAccount,
    banStaffAccount,
    unbanStaffAccount,
    countOwners,
    addStaff,
    setRole,
    removeStaff,
    resetPassword,
  };
};

export type PropertyService = ReturnType<typeof createPropertyService>;
