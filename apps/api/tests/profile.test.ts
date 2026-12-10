import { afterEach, describe, expect, it } from "bun:test";
import { createTestCtx, createUser, signIn, type TestCtx } from "./helpers";

describe("self-service profile", () => {
  let ctx: TestCtx;
  afterEach(async () => {
    await ctx.close();
  });

  it("requires a session to update the profile", async () => {
    ctx = createTestCtx();
    const response = await ctx.app.inject({
      method: "PATCH",
      url: "/api/v1/me/profile",
      payload: { name: "Updated Name" },
    });
    expect(response.statusCode).toBe(401);
  });

  it("updates the signed-in user's name and normalized phone", async () => {
    ctx = createTestCtx();
    await createUser(ctx, { email: "profile@example.com", name: "Before" });
    const cookie = await signIn(ctx, "profile@example.com");

    const updated = await ctx.app.inject({
      method: "PATCH",
      url: "/api/v1/me/profile",
      headers: { cookie },
      payload: { name: "After", phone: "0712 345 678" },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      name: "After",
      phone: "+254712345678",
    });

    const me = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/me",
      headers: { cookie },
    });
    expect(me.json().user).toMatchObject({
      name: "After",
      phone: "+254712345678",
    });
  });

  it("rejects non-Kenyan phone numbers without changing the profile", async () => {
    ctx = createTestCtx();
    await createUser(ctx, {
      email: "invalid-phone@example.com",
      name: "Before",
    });
    const cookie = await signIn(ctx, "invalid-phone@example.com");

    const response = await ctx.app.inject({
      method: "PATCH",
      url: "/api/v1/me/profile",
      headers: { cookie },
      payload: { phone: "+12025550123" },
    });
    expect(response.statusCode).toBe(400);
    const me = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/me",
      headers: { cookie },
    });
    expect(me.json().user.phone).toBeNull();
  });
});

describe("self-service email verification", () => {
  let ctx: TestCtx;
  afterEach(async () => {
    await ctx.close();
  });

  it("sends and verifies an OTP for the signed-in account only", async () => {
    const sent: Array<{ to: string; otp: string; type: string }> = [];
    ctx = createTestCtx(
      {},
      {
        sendOtp: async (email) => {
          sent.push(email);
        },
      },
    );
    await createUser(ctx, { email: "verify-me@example.com" });
    const cookie = await signIn(ctx, "verify-me@example.com");

    const unauthenticated = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/me/email-verification/send",
      payload: {},
    });
    expect(unauthenticated.statusCode).toBe(401);

    const send = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/me/email-verification/send",
      headers: { cookie },
      payload: {},
    });
    expect(send.statusCode).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "verify-me@example.com",
      type: "email-verification",
    });

    const verify = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/me/email-verification/verify",
      headers: { cookie },
      payload: { otp: sent[0]!.otp },
    });
    expect(verify.statusCode).toBe(200);
    expect(verify.json()).toEqual({ emailVerified: true });

    const me = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/me",
      headers: { cookie },
    });
    expect(me.json().user.emailVerified).toBe(true);
  });
});
