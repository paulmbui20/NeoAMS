import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq } from "drizzle-orm";
import type { Clock } from "../core/clock";
import { NotFoundError } from "../core/errors";
import type { Db } from "../db";
import {
  bookings,
  auditLogs,
  counties,
  guests,
  payments,
  properties,
  roomTypes,
  rooms,
  serviceBookings,
  services,
  towns,
  user,
} from "../db/schema";

const signatureFor = (
  secret: string,
  propertyId: number,
  bookingId: number,
  reference: string,
) =>
  createHmac("sha256", secret)
    .update(`neoams:receipt:v1:${propertyId}:${bookingId}:${reference}`)
    .digest();

export const createReceiptService = ({
  db,
  clock,
  secret,
}: {
  db: Db;
  clock: Clock;
  secret: string;
}) => {
  const scopedBooking = (propertyId: number, bookingId: number) => {
    const row = db
      .select({
        booking: bookings,
        guest: guests,
        room: rooms,
        roomType: roomTypes,
        property: properties,
        county: counties.name,
        town: towns.name,
      })
      .from(bookings)
      .innerJoin(guests, eq(guests.id, bookings.guestId))
      .innerJoin(rooms, eq(rooms.id, bookings.roomId))
      .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
      .innerJoin(properties, eq(properties.id, rooms.propertyId))
      .innerJoin(counties, eq(counties.id, properties.countyId))
      .innerJoin(towns, eq(towns.id, properties.townId))
      .where(and(eq(bookings.id, bookingId), eq(properties.id, propertyId)))
      .get();
    if (!row) throw new NotFoundError("Booking");
    return row;
  };

  const tokenFor = (
    propertyId: number,
    bookingId: number,
    reference: string,
  ) => {
    const signature = signatureFor(secret, propertyId, bookingId, reference);
    return `v1.${propertyId}.${bookingId}.${signature.toString("base64url")}`;
  };

  return {
    get(propertyId: number, bookingId: number) {
      const { booking, guest, room, roomType, property, county, town } =
        scopedBooking(propertyId, bookingId);
      const checkInStaff = db
        .select({ name: user.name })
        .from(auditLogs)
        .innerJoin(user, eq(user.id, auditLogs.userId))
        .where(
          and(
            eq(auditLogs.entity, "booking"),
            eq(auditLogs.entityId, String(bookingId)),
            eq(auditLogs.action, "booking.checkIn"),
          ),
        )
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .get();
      const bookingCreator = booking.createdBy
        ? db
            .select({ name: user.name })
            .from(user)
            .where(eq(user.id, booking.createdBy))
            .get()
        : undefined;
      const servedBy = checkInStaff?.name ?? bookingCreator?.name ?? null;
      const serviceLines = db
        .select({
          name: services.name,
          quantity: serviceBookings.quantity,
          unitPriceCents: serviceBookings.unitPriceCents,
          subtotalCents: serviceBookings.subtotalCents,
        })
        .from(serviceBookings)
        .innerJoin(services, eq(services.id, serviceBookings.serviceId))
        .where(eq(serviceBookings.bookingId, bookingId))
        .all();
      const paymentRows = db
        .select({
          id: payments.id,
          type: payments.type,
          status: payments.status,
          amountCents: payments.amountCents,
          paymentMethod: payments.paymentMethod,
          transactionReferenceCode: payments.transactionReferenceCode,
          paymentDate: payments.paymentDate,
          refundOfPaymentId: payments.refundOfPaymentId,
        })
        .from(payments)
        .where(eq(payments.bookingId, bookingId))
        .orderBy(asc(payments.paymentDate), asc(payments.id))
        .all();

      const successful = paymentRows.filter(
        (payment) => payment.status === "succeeded",
      );
      const paidCents = successful.reduce(
        (total, payment) =>
          total + (payment.type === "refund" ? 0 : payment.amountCents),
        0,
      );
      const refundedCents = successful.reduce(
        (total, payment) =>
          total + (payment.type === "refund" ? payment.amountCents : 0),
        0,
      );
      const serviceChargesCents = serviceLines.reduce(
        (total, line) => total + line.subtotalCents,
        0,
      );
      const totalChargesCents = booking.totalCostCents + serviceChargesCents;

      return {
        currency: "KES",
        issuedAt: clock.now(),
        verificationToken: tokenFor(
          propertyId,
          bookingId,
          booking.bookingReferenceCode,
        ),
        property: {
          name: property.name,
          address: property.address,
          town,
          county,
          phone: property.phone,
          email: property.email,
        },
        booking: {
          reference: booking.bookingReferenceCode,
          status: booking.status,
          guestName: `${guest.firstName} ${guest.lastName}`,
          guestPhone: guest.phone,
          servedBy,
          roomNumber: room.roomNumber,
          roomType: roomType.name,
          rateType: booking.rateType,
          adults: booking.adults,
          children: booking.children,
          checkInDate: booking.checkInDate,
          checkOutDate: booking.checkOutDate,
        },
        roomChargesCents: booking.totalCostCents,
        services: serviceLines,
        totalChargesCents,
        paidCents,
        refundedCents,
        balanceCents: totalChargesCents - paidCents + refundedCents,
        payments: paymentRows,
      };
    },

    verify(propertyId: number, token: string) {
      const parts = /^v1\.([1-9]\d*)\.([1-9]\d*)\.([A-Za-z0-9_-]{43})$/.exec(
        token,
      );
      if (!parts) throw new NotFoundError("Receipt");
      const tokenPropertyId = Number(parts[1]);
      const bookingId = Number(parts[2]);
      if (
        !Number.isSafeInteger(tokenPropertyId) ||
        !Number.isSafeInteger(bookingId) ||
        tokenPropertyId !== propertyId
      ) {
        throw new NotFoundError("Receipt");
      }

      const { booking, guest, room, roomType, property, county, town } =
        scopedBooking(propertyId, bookingId);
      const suppliedSignature = Buffer.from(parts[3]!, "base64url");
      const expectedSignature = signatureFor(
        secret,
        propertyId,
        bookingId,
        booking.bookingReferenceCode,
      );
      if (
        suppliedSignature.length !== expectedSignature.length ||
        !timingSafeEqual(suppliedSignature, expectedSignature)
      ) {
        throw new NotFoundError("Receipt");
      }

      const now = clock.now();
      const accessAllowed =
        booking.status === "checked_in" &&
        booking.checkOutDate.getTime() > now.getTime();
      return {
        authentic: true,
        accessAllowed,
        checkedAt: now,
        booking: {
          reference: booking.bookingReferenceCode,
          status: booking.status,
          guestName: `${guest.firstName} ${guest.lastName}`,
          roomNumber: room.roomNumber,
          roomType: roomType.name,
          checkInDate: booking.checkInDate,
          checkOutDate: booking.checkOutDate,
        },
        property: { name: property.name },
      };
    },
  };
};

export type ReceiptService = ReturnType<typeof createReceiptService>;
