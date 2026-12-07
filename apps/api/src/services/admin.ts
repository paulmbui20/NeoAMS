// src/services/admin.ts
// Global administration: properties and user accounts.
// The god account (global admin) is the only role that reaches these.
import {
  and,
  asc,
  desc,
  eq,
  isNull,
  like,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import {
  ConflictError,
  ForbiddenError,
  InvalidStateError,
  NotFoundError,
  ValidationError,
} from "../core/errors";
import type { Db } from "../db";
import {
  additionalGuests,
  bookings,
  counties,
  guests,
  properties,
  propertyStaff,
  towns,
  user,
} from "../db/schema";
import type { UserRole } from "@neoams/shared";
import type { UsersService } from "./users";

export const createAdminService = ({
  db,
  users,
}: {
  db: Db;
  users: UsersService;
}) => {
  const propertySelect = {
    id: properties.id,
    name: properties.name,
    slug: properties.slug,
    description: properties.description,
    country: properties.country,
    countyId: properties.countyId,
    townId: properties.townId,
    county: counties.name,
    town: towns.name,
    countySlug: counties.slug,
    townSlug: towns.slug,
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
  };

  const listProperties = (query: {
    limit: number;
    offset: number;
    countyId?: number;
    townId?: number;
    q?: string;
  }) => {
    const pattern = query.q ? `%${query.q}%` : undefined;
    const where = and(
      query.countyId ? eq(properties.countyId, query.countyId) : undefined,
      query.townId ? eq(properties.townId, query.townId) : undefined,
      pattern
        ? or(
            like(properties.name, pattern),
            like(properties.slug, pattern),
            like(counties.name, pattern),
            like(towns.name, pattern),
          )
        : undefined,
    );
    const rows = db
      .select(propertySelect)
      .from(properties)
      .innerJoin(counties, eq(counties.id, properties.countyId))
      .innerJoin(towns, eq(towns.id, properties.townId))
      .where(where)
      .orderBy(desc(properties.createdAt))
      .limit(query.limit)
      .offset(query.offset)
      .all();
    const total =
      db
        .select({ c: sql<number>`count(*)` })
        .from(properties)
        .innerJoin(counties, eq(counties.id, properties.countyId))
        .innerJoin(towns, eq(towns.id, properties.townId))
        .where(where)
        .get()?.c ?? 0;
    return {
      data: rows,
      meta: { total, limit: query.limit, offset: query.offset },
    };
  };

  const getProperty = (id: number) => {
    const property = db
      .select(propertySelect)
      .from(properties)
      .innerJoin(counties, eq(counties.id, properties.countyId))
      .innerJoin(towns, eq(towns.id, properties.townId))
      .where(eq(properties.id, id))
      .get();
    if (!property) throw new NotFoundError("Property");
    return property;
  };

  const slugify = (name: string) =>
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 100);

  const uniqueSlug = (
    table: typeof properties | typeof counties | typeof towns,
    base: string,
    fallback = "item",
  ) => {
    const root = base || fallback;
    let candidate = root;
    let n = 1;
    while (db.select().from(table).where(eq(table.slug, candidate)).get()) {
      candidate = `${root}-${n++}`;
    }
    return candidate;
  };

  const assertLocationPair = (
    countyId: number,
    townId: number,
    conn: Pick<Db, "select"> = db,
  ) => {
    const county = conn
      .select()
      .from(counties)
      .where(eq(counties.id, countyId))
      .get();
    if (!county) throw new NotFoundError("County");
    const town = conn.select().from(towns).where(eq(towns.id, townId)).get();
    if (!town) throw new NotFoundError("Town");
    if (town.countyId !== county.id) {
      throw new ValidationError(
        "Selected town does not belong to the selected county",
        undefined,
        "TOWN_COUNTY_MISMATCH",
      );
    }
    return { county, town };
  };

  /**
   * Create a property and its first owner in one transaction, so a property
   * never exists without somebody able to administer it.
   */
  const createProperty = async (input: {
    name: string;
    slug?: string;
    description?: string;
    country?: string;
    countyId: number;
    townId: number;
    address?: string;
    phone?: string;
    email?: string;
    checkInTime?: string;
    checkOutTime?: string;
    depositPercent?: number;
    owner:
      | { userId: string }
      | { name: string; email: string; tempPassword: string };
  }) => {
    assertLocationPair(input.countyId, input.townId);

    const createdNewOwner = !("userId" in input.owner);
    const ownerUserId =
      "userId" in input.owner
        ? input.owner.userId
        : (
            await users.create({
              name: input.owner.name,
              email: input.owner.email,
              role: "user",
              tempPassword: input.owner.tempPassword,
              mustChangePassword: true,
            })
          ).id;

    const ownerExists = users.findById(ownerUserId);
    if (!ownerExists) throw new NotFoundError("User");

    let createdId: number;
    try {
      createdId = db.transaction((tx) => {
        // Re-check inside the transaction so a concurrent town move cannot
        // commit a mismatched county/town pair.
        assertLocationPair(input.countyId, input.townId, tx);

        const property = tx
          .insert(properties)
          .values({
            name: input.name,
            slug: uniqueSlug(
              properties,
              input.slug ?? slugify(input.name),
              "property",
            ),
            description: input.description ?? null,
            country: input.country ?? "kenya",
            countyId: input.countyId,
            townId: input.townId,
            address: input.address ?? null,
            phone: input.phone ?? null,
            email: input.email ?? null,
            checkInTime: input.checkInTime ?? "19:00",
            checkOutTime: input.checkOutTime ?? "10:00",
            depositPercent: input.depositPercent ?? 30,
          })
          .returning()
          .get();

        tx.insert(propertyStaff)
          .values({
            propertyId: property.id,
            userId: ownerUserId,
            role: "owner",
          })
          .run();

        return property.id;
      });
    } catch (error) {
      if (createdNewOwner) {
        try {
          db.delete(user).where(eq(user.id, ownerUserId)).run();
        } catch {
          /* best-effort cleanup so the failed transaction error surfaces */
        }
      }
      throw error;
    }

    return getProperty(createdId);
  };

  const updateProperty = (
    id: number,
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
      isActive: boolean;
    }>,
  ) => {
    const existing = getProperty(id);
    if (patch.countyId !== undefined || patch.townId !== undefined) {
      assertLocationPair(
        patch.countyId ?? existing.countyId,
        patch.townId ?? existing.townId,
      );
    }
    db.update(properties).set(patch).where(eq(properties.id, id)).run();
    return getProperty(id);
  };

  /* ----------------------------------------------------------- locations */

  const listCounties = (query: {
    q?: string;
    limit: number;
    offset: number;
  }) => {
    const pattern = query.q ? `%${query.q}%` : undefined;
    const where = pattern
      ? or(like(counties.name, pattern), like(counties.slug, pattern))
      : undefined;
    const rows = db
      .select({
        id: counties.id,
        name: counties.name,
        slug: counties.slug,
        image: counties.image,
        description: counties.description,
        createdAt: counties.createdAt,
        updatedAt: counties.updatedAt,
        townCount: sql<number>`(SELECT count(*) FROM ${towns} WHERE ${towns.countyId} = ${counties.id})`,
        propertyCount: sql<number>`(SELECT count(*) FROM ${properties} WHERE ${properties.countyId} = ${counties.id})`,
      })
      .from(counties)
      .where(where)
      .orderBy(asc(counties.name), asc(counties.id))
      .limit(query.limit)
      .offset(query.offset)
      .all();
    const total =
      db
        .select({ c: sql<number>`count(*)` })
        .from(counties)
        .where(where)
        .get()?.c ?? 0;
    return {
      data: rows,
      meta: { total, limit: query.limit, offset: query.offset },
    };
  };

  const getCounty = (id: number) => {
    const row = db
      .select({
        id: counties.id,
        name: counties.name,
        slug: counties.slug,
        image: counties.image,
        description: counties.description,
        createdAt: counties.createdAt,
        updatedAt: counties.updatedAt,
        townCount: sql<number>`(SELECT count(*) FROM ${towns} WHERE ${towns.countyId} = ${counties.id})`,
        propertyCount: sql<number>`(SELECT count(*) FROM ${properties} WHERE ${properties.countyId} = ${counties.id})`,
      })
      .from(counties)
      .where(eq(counties.id, id))
      .get();
    if (!row) throw new NotFoundError("County");
    return row;
  };

  const createCounty = (input: {
    name: string;
    image?: string | null;
    description?: string | null;
  }) => {
    const created = db
      .insert(counties)
      .values({
        name: input.name,
        slug: uniqueSlug(counties, slugify(input.name), "county"),
        image: input.image ?? null,
        description: input.description ?? null,
      })
      .returning()
      .get();
    return getCounty(created.id);
  };

  const updateCounty = (
    id: number,
    patch: {
      name?: string;
      image?: string | null;
      description?: string | null;
    },
  ) => {
    getCounty(id);
    db.update(counties).set(patch).where(eq(counties.id, id)).run();
    return getCounty(id);
  };

  const deleteCounty = (id: number) => {
    const county = getCounty(id);
    if (county.townCount > 0) {
      throw new ConflictError(
        "COUNTY_HAS_TOWNS",
        "Remove or reassign all towns in this county before deleting it",
      );
    }
    if (county.propertyCount > 0) {
      throw new ConflictError(
        "COUNTY_IN_USE",
        "Cannot delete a county that is assigned to properties",
      );
    }
    db.delete(counties).where(eq(counties.id, id)).run();
    return { deleted: true };
  };

  const listTowns = (query: {
    q?: string;
    countyId?: number;
    limit: number;
    offset: number;
  }) => {
    const pattern = query.q ? `%${query.q}%` : undefined;
    const where = and(
      query.countyId ? eq(towns.countyId, query.countyId) : undefined,
      pattern
        ? or(
            like(towns.name, pattern),
            like(towns.slug, pattern),
            like(counties.name, pattern),
          )
        : undefined,
    );
    const rows = db
      .select({
        id: towns.id,
        countyId: towns.countyId,
        countyName: counties.name,
        countySlug: counties.slug,
        name: towns.name,
        slug: towns.slug,
        image: towns.image,
        description: towns.description,
        createdAt: towns.createdAt,
        updatedAt: towns.updatedAt,
        propertyCount: sql<number>`(SELECT count(*) FROM ${properties} WHERE ${properties.townId} = ${towns.id})`,
      })
      .from(towns)
      .innerJoin(counties, eq(counties.id, towns.countyId))
      .where(where)
      .orderBy(asc(counties.name), asc(towns.name), asc(towns.id))
      .limit(query.limit)
      .offset(query.offset)
      .all();
    const total =
      db
        .select({ c: sql<number>`count(*)` })
        .from(towns)
        .innerJoin(counties, eq(counties.id, towns.countyId))
        .where(where)
        .get()?.c ?? 0;
    return {
      data: rows,
      meta: { total, limit: query.limit, offset: query.offset },
    };
  };

  const getTown = (id: number) => {
    const row = db
      .select({
        id: towns.id,
        countyId: towns.countyId,
        countyName: counties.name,
        countySlug: counties.slug,
        name: towns.name,
        slug: towns.slug,
        image: towns.image,
        description: towns.description,
        createdAt: towns.createdAt,
        updatedAt: towns.updatedAt,
        propertyCount: sql<number>`(SELECT count(*) FROM ${properties} WHERE ${properties.townId} = ${towns.id})`,
      })
      .from(towns)
      .innerJoin(counties, eq(counties.id, towns.countyId))
      .where(eq(towns.id, id))
      .get();
    if (!row) throw new NotFoundError("Town");
    return row;
  };

  const createTown = (input: {
    countyId: number;
    name: string;
    image?: string | null;
    description?: string | null;
  }) => {
    getCounty(input.countyId);
    const created = db
      .insert(towns)
      .values({
        countyId: input.countyId,
        name: input.name,
        slug: uniqueSlug(towns, slugify(input.name), "town"),
        image: input.image ?? null,
        description: input.description ?? null,
      })
      .returning()
      .get();
    return getTown(created.id);
  };

  const updateTown = (
    id: number,
    patch: {
      countyId?: number;
      name?: string;
      image?: string | null;
      description?: string | null;
    },
  ) => {
    const existing = getTown(id);
    if (patch.countyId !== undefined) {
      getCounty(patch.countyId);
    }
    db.transaction((tx) => {
      tx.update(towns).set(patch).where(eq(towns.id, id)).run();
      if (
        patch.countyId !== undefined &&
        patch.countyId !== existing.countyId
      ) {
        tx.update(properties)
          .set({ countyId: patch.countyId })
          .where(eq(properties.townId, id))
          .run();
      }
    });
    return getTown(id);
  };

  const deleteTown = (id: number) => {
    const town = getTown(id);
    if (town.propertyCount > 0) {
      throw new ConflictError(
        "TOWN_IN_USE",
        "Cannot delete a town that is assigned to properties",
      );
    }
    db.delete(towns).where(eq(towns.id, id)).run();
    return { deleted: true };
  };

  const listLegacyDeskGuests = (query: {
    limit: number;
    offset: number;
    q?: string;
  }) => {
    const term = query.q?.trim();
    const search = term
      ? or(
          like(guests.firstName, `%${term}%`),
          like(guests.lastName, `%${term}%`),
          like(guests.email, `%${term}%`),
          like(guests.phone, `%${term}%`),
        )
      : undefined;
    const where = and(
      isNull(guests.propertyId),
      isNull(guests.userId),
      notExists(
        db
          .select({ id: bookings.id })
          .from(bookings)
          .where(eq(bookings.guestId, guests.id)),
      ),
      notExists(
        db
          .select({ id: additionalGuests.id })
          .from(additionalGuests)
          .where(eq(additionalGuests.guestId, guests.id)),
      ),
      search,
    );
    const rows = db
      .select({
        id: guests.id,
        firstName: guests.firstName,
        middleName: guests.middleName,
        lastName: guests.lastName,
        email: guests.email,
        phone: guests.phone,
        idType: guests.idType,
        idNumber: guests.idNumber,
        createdAt: guests.createdAt,
      })
      .from(guests)
      .where(where)
      .orderBy(guests.id)
      .limit(query.limit)
      .offset(query.offset)
      .all();
    const total =
      db
        .select({ c: sql<number>`count(*)` })
        .from(guests)
        .where(where)
        .get()?.c ?? 0;
    return {
      data: rows,
      meta: { total, limit: query.limit, offset: query.offset },
    };
  };

  const assignLegacyDeskGuest = (guestId: number, propertyId: number) =>
    db.transaction(
      (tx) => {
        const property = tx
          .select({ id: properties.id })
          .from(properties)
          .where(eq(properties.id, propertyId))
          .get();
        if (!property) throw new NotFoundError("Property");

        const legacyGuest = tx
          .select()
          .from(guests)
          .where(
            and(
              eq(guests.id, guestId),
              isNull(guests.propertyId),
              isNull(guests.userId),
            ),
          )
          .get();
        if (!legacyGuest) throw new NotFoundError("Legacy desk guest");

        const hasBooking = tx
          .select({ id: bookings.id })
          .from(bookings)
          .where(eq(bookings.guestId, guestId))
          .get();
        const isAdditionalGuest = tx
          .select({ id: additionalGuests.id })
          .from(additionalGuests)
          .where(eq(additionalGuests.guestId, guestId))
          .get();
        if (hasBooking || isAdditionalGuest) {
          throw new ConflictError(
            "GUEST_HAS_BOOKING",
            "A guest linked to a booking cannot be assigned through legacy recovery",
          );
        }

        if (legacyGuest.idType && legacyGuest.idNumber) {
          const duplicate = tx
            .select({ id: guests.id })
            .from(guests)
            .where(
              and(
                eq(guests.propertyId, propertyId),
                eq(guests.idType, legacyGuest.idType),
                eq(guests.idNumber, legacyGuest.idNumber),
              ),
            )
            .get();
          if (duplicate) {
            throw new ConflictError(
              "GUEST_ALREADY_EXISTS",
              "A guest with this identification document already exists at the property",
            );
          }
        }

        tx.update(guests)
          .set({ propertyId })
          .where(
            and(
              eq(guests.id, guestId),
              isNull(guests.propertyId),
              isNull(guests.userId),
            ),
          )
          .run();
        return { id: guestId, propertyId };
      },
      { behavior: "immediate" },
    );

  /** A property with no owner would be unmanageable, so the last one is protected. */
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

  const assertNotLastOwner = (propertyId: number) => {
    if (countOwners(propertyId) <= 1) {
      throw new InvalidStateError(
        "LAST_OWNER",
        "The last owner of this property cannot be removed",
      );
    }
  };

  /**
   * Only a global admin may touch a global admin.
   * Nobody may change their own role or ban themselves.
   */
  const assertMayManageUser = (
    targetId: string,
    actorId: string,
    actorRole: string,
  ) => {
    if (targetId === actorId) {
      throw new ForbiddenError(
        "SELF_EDIT_FORBIDDEN",
        "You cannot change your own account here",
      );
    }
    const target = users.findById(targetId);
    if (!target) throw new NotFoundError("User");
    if (target.role === "admin" && actorRole !== "admin") {
      throw new ForbiddenError(
        "ADMIN_PROTECTED",
        "Administrators can only be managed by an administrator",
      );
    }
    return target;
  };

  const setUserRole = (
    targetId: string,
    role: UserRole,
    actorId: string,
    actorRole: string,
  ) => {
    assertMayManageUser(targetId, actorId, actorRole);
    return users.setRole(targetId, role, actorId);
  };

  const banUser = (
    targetId: string,
    reason: string | undefined,
    actorId: string,
    actorRole: string,
  ) => {
    assertMayManageUser(targetId, actorId, actorRole);
    users.assertNotLastAdmin(targetId);
    return users.ban(targetId, reason);
  };

  const unbanUser = (targetId: string, actorId: string, actorRole: string) => {
    assertMayManageUser(targetId, actorId, actorRole);
    return users.unban(targetId);
  };

  const resetPassword = async (
    targetId: string,
    newPassword: string,
    actorId: string,
    actorRole: string,
  ) => {
    assertMayManageUser(targetId, actorId, actorRole);
    await users.setPassword(targetId, newPassword);
    users.revokeSessions(targetId);
    return users.findById(targetId)!;
  };

  const revokeSessions = (
    targetId: string,
    actorId: string,
    actorRole: string,
  ) => {
    assertMayManageUser(targetId, actorId, actorRole);
    const n = users.revokeSessions(targetId);
    return { revoked: n };
  };

  const createUser = async (
    input: {
      name: string;
      email: string;
      role?: UserRole;
      tempPassword?: string;
      mustChangePassword?: boolean;
    },
    actorRole: string,
  ) => {
    // Only an admin may mint another admin.
    if (input.role === "admin" && actorRole !== "admin") {
      throw new ForbiddenError(
        "ADMIN_PROTECTED",
        "Only an administrator can create an administrator",
      );
    }
    return users.create(input);
  };

  return {
    listProperties,
    getProperty,
    createProperty,
    updateProperty,
    listCounties,
    getCounty,
    createCounty,
    updateCounty,
    deleteCounty,
    listTowns,
    getTown,
    createTown,
    updateTown,
    deleteTown,
    listLegacyDeskGuests,
    assignLegacyDeskGuest,
    countOwners,
    assertNotLastOwner,
    assertMayManageUser,
    setUserRole,
    banUser,
    unbanUser,
    resetPassword,
    revokeSessions,
    createUser,
  };
};

export type AdminService = ReturnType<typeof createAdminService>;
