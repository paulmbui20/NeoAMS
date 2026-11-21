import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  assignStaff,
  createTestCtx,
  createUser,
  seedProperty,
  signIn,
  type TestCtx,
} from "./helpers";

describe("booking receipts", () => {
  let ctx: TestCtx;
  let propertyId: number;
  let otherPropertyId: number;
  let cookie: string;
  let checkInCookie: string;
  let bookingId: number;

  const get = (url: string) =>
    ctx.app.inject({ method: "GET", url, headers: { cookie } });
  const postAs = (url: string, payload: unknown, sessionCookie: string) =>
    ctx.app.inject({
      method: "POST",
      url,
      headers: { cookie: sessionCookie, "content-type": "application/json" },
      payload: JSON.stringify(payload),
    });
  const post = (url: string, payload: unknown) => postAs(url, payload, cookie);

  beforeAll(async () => {
    ctx = createTestCtx();
    propertyId = seedProperty(ctx, "Receipt Lodge").property.id;
    otherPropertyId = seedProperty(ctx, "Other Receipt Lodge").property.id;
    const owner = await createUser(ctx, {
      email: "receipt-owner@example.com",
      name: "Booking Desk",
    });
    assignStaff(ctx, propertyId, owner.id, "owner");
    assignStaff(ctx, otherPropertyId, owner.id, "owner");
    cookie = await signIn(ctx, "receipt-owner@example.com");

    const checkInStaff = await createUser(ctx, {
      email: "receipt-checkin@example.com",
      name: "Front Desk",
    });
    assignStaff(ctx, propertyId, checkInStaff.id, "owner");
    checkInCookie = await signIn(ctx, "receipt-checkin@example.com");

    const bookingResponse = await post(
      `/api/v1/properties/${propertyId}/bookings`,
      {
        roomId: 1,
        stay: {
          type: "nightly",
          checkInDate: "2027-06-01",
          checkOutDate: "2027-06-03",
        },
        adults: 1,
        children: 0,
        guest: {
          firstName: "Rita",
          lastName: "Guest",
          phone: "+254700000333",
        },
      },
    );
    expect(bookingResponse.statusCode).toBe(201);
    bookingId = bookingResponse.json().booking.id;

    const paymentResponse = await post(
      `/api/v1/properties/${propertyId}/bookings/${bookingId}/payments`,
      {
        type: "deposit",
        amountCents: 60_000,
        paymentMethod: "cash",
      },
    );
    expect(paymentResponse.statusCode).toBe(201);
  });

  afterAll(async () => {
    await ctx.close();
  });

  it("issues a booking receipt with totals and a verifiable token", async () => {
    const response = await get(
      `/api/v1/properties/${propertyId}/bookings/${bookingId}/receipt`,
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      currency: "KES",
      booking: {
        reference: expect.stringMatching(/^BK-/),
        guestName: "Rita Guest",
        servedBy: "Booking Desk",
        roomNumber: "101",
      },
      roomChargesCents: 200_000,
      totalChargesCents: 200_000,
      paidCents: 60_000,
      refundedCents: 0,
      balanceCents: 140_000,
    });
    expect(response.json().verificationToken).toMatch(
      /^v1\.\d+\.\d+\.[A-Za-z0-9_-]{43}$/,
    );
    expect(response.json().payments).toHaveLength(1);
    expect(response.json().payments[0].proofMessage).toBeUndefined();
  });

  it("authenticates a receipt and reports whether the guest may re-enter", async () => {
    const receipt = await get(
      `/api/v1/properties/${propertyId}/bookings/${bookingId}/receipt`,
    );
    const { verificationToken } = receipt.json();
    const url = `/api/v1/properties/${propertyId}/receipts/verify`;

    const beforeCheckIn = await post(url, { token: verificationToken });
    expect(beforeCheckIn.statusCode).toBe(200);
    expect(beforeCheckIn.json()).toMatchObject({
      authentic: true,
      accessAllowed: false,
      booking: { status: "confirmed", guestName: "Rita Guest" },
    });

    const checkIn = await postAs(
      `/api/v1/properties/${propertyId}/bookings/${bookingId}/check-in`,
      {},
      checkInCookie,
    );
    expect(checkIn.statusCode).toBe(200);

    const checkedInReceipt = await get(
      `/api/v1/properties/${propertyId}/bookings/${bookingId}/receipt`,
    );
    expect(checkedInReceipt.json().booking.servedBy).toBe("Front Desk");

    const afterCheckIn = await post(url, { token: verificationToken });
    expect(afterCheckIn.statusCode).toBe(200);
    expect(afterCheckIn.json()).toMatchObject({
      authentic: true,
      accessAllowed: true,
      booking: { status: "checked_in", guestName: "Rita Guest" },
    });
  });

  it("rejects altered tokens and tokens used against another property", async () => {
    const receipt = await get(
      `/api/v1/properties/${propertyId}/bookings/${bookingId}/receipt`,
    );
    const { verificationToken } = receipt.json();
    const alteredToken = verificationToken.replace(
      /.$/,
      verificationToken.endsWith("A") ? "B" : "A",
    );

    const altered = await post(
      `/api/v1/properties/${propertyId}/receipts/verify`,
      { token: alteredToken },
    );
    const wrongProperty = await post(
      `/api/v1/properties/${otherPropertyId}/receipts/verify`,
      { token: verificationToken },
    );

    expect(altered.statusCode).toBe(404);
    expect(wrongProperty.statusCode).toBe(404);
  });

  it("requires staff access to verify a receipt", async () => {
    const response = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/properties/${propertyId}/receipts/verify`,
      payload: { token: "v1.1.1.invalid" },
    });
    expect(response.statusCode).toBe(401);
  });
});
