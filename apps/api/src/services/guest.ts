// src/services/guest.ts
import { and, count, desc, eq, isNull, like, or, sql } from "drizzle-orm";
import { NotFoundError, ValidationError } from "../core/errors";
import { normalizeCode, normalizePhone } from "../core/normalize";
import { paged, type Page } from "../core/pagination";
import type { Conn, Db } from "../db";
import { bookings, guests, rooms } from "../db/schema";
import type {
  DeskGuestInput,
  GuestProfileInput,
  PublicGuestInput,
} from "@neoams/shared";

const profileColumns = {
  id: guests.id,
  firstName: guests.firstName,
  middleName: guests.middleName,
  lastName: guests.lastName,
  email: guests.email,
  phone: guests.phone,
  country: guests.country,
  nationality: guests.nationality,
  dateOfBirth: guests.dateOfBirth,
  gender: guests.gender,
  address: guests.address,
}; // deliberately excludes staff `notes` and ID document

const profileValues = (g: GuestProfileInput) => ({
  firstName: g.firstName,
  middleName: g.middleName ?? null,
  lastName: g.lastName,
  phone: normalizePhone(g.phone),
  email: g.email?.toLowerCase() ?? null,
  country: g.country ?? null,
  nationality: g.nationality ?? null,
  dateOfBirth: g.dateOfBirth ?? null,
  gender: g.gender ?? null,
  address: g.address ?? null,
});

const insert = (
  c: Conn,
  g: DeskGuestInput,
  userId: string | null,
  propertyId: number | null,
) =>
  c
    .insert(guests)
    .values({
      ...profileValues(g),
      propertyId,
      userId,
      idType: g.idType ?? null,
      idNumber: g.idNumber ? normalizeCode(g.idNumber) : null,
      notes: g.notes ?? null,
    })
    .returning({ id: guests.id })
    .get().id;

export const createGuestService = ({ db }: { db: Db }) => {
  /**
   * tx-first. Reuse a guest within the same property only on a certain match:
   * same ID document, or same phone AND same name.
   * Never updates the match, so public input can't overwrite a real guest's record.
   */
  const findOrCreate = (
    c: Conn,
    propertyId: number,
    input: DeskGuestInput,
  ): { id: number; created: boolean } => {
    const v = profileValues(input);
    const idNumber = input.idNumber ? normalizeCode(input.idNumber) : null;
    const byId =
      input.idType && idNumber
        ? c
            .select({ id: guests.id })
            .from(guests)
            .where(
              and(
                eq(guests.propertyId, propertyId),
                eq(guests.idType, input.idType),
                eq(guests.idNumber, idNumber),
              ),
            )
            .get()
        : undefined;
    const existing =
      byId ??
      c
        .select({ id: guests.id })
        .from(guests)
        .where(
          and(
            eq(guests.propertyId, propertyId),
            eq(guests.phone, v.phone),
            sql`lower(${guests.firstName}) = ${v.firstName.toLowerCase()}`,
            sql`lower(${guests.lastName}) = ${v.lastName.toLowerCase()}`,
          ),
        )
        .get();
    return existing
      ? { id: existing.id, created: false }
      : { id: insert(c, input, null, propertyId), created: true };
  };

  return {
    findOrCreate,

    /** db-level wrapper: opens an immediate transaction so the route never touches db. */
    findOrCreateOne: (propertyId: number, input: DeskGuestInput) =>
      db.transaction((tx) => findOrCreate(tx, propertyId, input), {
        behavior: "immediate",
      }),

    /** tx-first */
    requireId(c: Conn, propertyId: number, id: number): number {
      if (
        !c
          .select({ id: guests.id })
          .from(guests)
          .where(and(eq(guests.id, id), eq(guests.propertyId, propertyId)))
          .get()
      )
        throw new NotFoundError("Guest");
      return id;
    },

    /**
     * tx-first. Online bookings:
     *  - signed in: use their property-scoped guest record, or create it from input / personal profile
     *  - anonymous: find-or-create within this property by phone + name
     */
    forOnlineBooking(
      c: Conn,
      propertyId: number,
      userId: string | null,
      input?: PublicGuestInput,
    ): number {
      if (userId) {
        const mine = c
          .select({ id: guests.id })
          .from(guests)
          .where(
            and(eq(guests.propertyId, propertyId), eq(guests.userId, userId)),
          )
          .get();
        if (mine) return mine.id;

        if (!input) {
          const personal = c
            .select(profileColumns)
            .from(guests)
            .where(and(eq(guests.userId, userId), isNull(guests.propertyId)))
            .get();
          if (personal) {
            return insert(
              c,
              {
                firstName: personal.firstName,
                middleName: personal.middleName ?? undefined,
                lastName: personal.lastName,
                phone: personal.phone,
                email: personal.email ?? undefined,
                country: personal.country ?? undefined,
                nationality: personal.nationality ?? undefined,
                dateOfBirth: personal.dateOfBirth ?? undefined,
                gender: personal.gender ?? undefined,
                address: personal.address ?? undefined,
              },
              userId,
              propertyId,
            );
          }
        }
      }
      if (!input)
        throw new ValidationError(
          "Guest details are required",
          undefined,
          "GUEST_REQUIRED",
        );
      return userId
        ? insert(c, input, userId, propertyId)
        : findOrCreate(c, propertyId, input).id;
    },

    // ---- self-service ----
    profileFor: (userId: string) =>
      db
        .select(profileColumns)
        .from(guests)
        .where(and(eq(guests.userId, userId), isNull(guests.propertyId)))
        .get() ?? null,

    upsertForUser(userId: string, input: GuestProfileInput) {
      return db.transaction(
        (tx) => {
          const mine = tx
            .select({ id: guests.id })
            .from(guests)
            .where(and(eq(guests.userId, userId), isNull(guests.propertyId)))
            .get();
          if (mine)
            tx.update(guests)
              .set(profileValues(input))
              .where(eq(guests.id, mine.id))
              .run();
          else insert(tx, input, userId, null);
          return tx
            .select(profileColumns)
            .from(guests)
            .where(and(eq(guests.userId, userId), isNull(guests.propertyId)))
            .get()!;
        },
        { behavior: "immediate" },
      );
    },

    // ---- desk ----
    search(propertyId: number, q: string, page: Page) {
      const term = q.replace(/[%_\\]/g, "");
      let phone: string | undefined;
      try {
        phone = normalizePhone(q);
      } catch {
        /* not a phone number */
      }
      const searchMatch = or(
        like(guests.firstName, `%${term}%`),
        like(guests.lastName, `%${term}%`),
        like(guests.email, `%${term}%`),
        eq(guests.idNumber, normalizeCode(q)),
        phone ? eq(guests.phone, phone) : undefined,
      );
      const where = and(eq(guests.propertyId, propertyId), searchMatch);
      const total = db.select({ n: count() }).from(guests).where(where).get()!
        .n;
      const rows = db
        .select(profileColumns)
        .from(guests)
        .where(where)
        .orderBy(desc(guests.id))
        .limit(page.limit)
        .offset(page.offset)
        .all();
      return paged(rows, total, page);
    },

    get(propertyId: number, id: number) {
      const guest = db
        .select()
        .from(guests)
        .where(and(eq(guests.id, id), eq(guests.propertyId, propertyId)))
        .get();
      if (!guest) throw new NotFoundError("Guest");
      const history = db
        .select({
          id: bookings.id,
          reference: bookings.bookingReferenceCode,
          status: bookings.status,
          checkInDate: bookings.checkInDate,
          checkOutDate: bookings.checkOutDate,
        })
        .from(bookings)
        .innerJoin(rooms, eq(rooms.id, bookings.roomId))
        .where(and(eq(bookings.guestId, id), eq(rooms.propertyId, propertyId)))
        .orderBy(desc(bookings.checkInDate))
        .limit(20)
        .all();
      return { ...guest, bookings: history };
    },

    update(propertyId: number, id: number, patch: Partial<DeskGuestInput>) {
      const existing = db
        .select()
        .from(guests)
        .where(and(eq(guests.id, id), eq(guests.propertyId, propertyId)))
        .get();
      if (!existing) throw new NotFoundError("Guest");
      const values: Record<string, unknown> = {};
      if (patch.firstName !== undefined) values.firstName = patch.firstName;
      if (patch.middleName !== undefined)
        values.middleName = patch.middleName || null;
      if (patch.lastName !== undefined) values.lastName = patch.lastName;
      if (patch.phone !== undefined) values.phone = normalizePhone(patch.phone);
      if (patch.email !== undefined)
        values.email = patch.email ? patch.email.toLowerCase() : null;
      if (patch.country !== undefined) values.country = patch.country || null;
      if (patch.nationality !== undefined)
        values.nationality = patch.nationality || null;
      if (patch.dateOfBirth !== undefined)
        values.dateOfBirth = patch.dateOfBirth || null;
      if (patch.gender !== undefined) values.gender = patch.gender || null;
      if (patch.address !== undefined) values.address = patch.address || null;
      if (patch.idType !== undefined) values.idType = patch.idType || null;
      if (patch.idNumber !== undefined)
        values.idNumber = patch.idNumber ? normalizeCode(patch.idNumber) : null;
      if (patch.notes !== undefined) values.notes = patch.notes || null;
      if (Object.keys(values).length > 0) {
        db.update(guests)
          .set(values)
          .where(and(eq(guests.id, id), eq(guests.propertyId, propertyId)))
          .run();
      }
      return this.get(propertyId, id);
    },
  };
};
export type GuestService = ReturnType<typeof createGuestService>;
