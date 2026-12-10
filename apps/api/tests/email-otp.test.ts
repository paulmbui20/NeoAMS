import { afterAll, describe, expect, it } from "bun:test";
import { createTestCtx, createUser, type TestCtx } from "./helpers";

describe("email OTP authentication", () => {
  let ctx: TestCtx;
  const delivered: Array<{ to: string; otp: string; type: string }> = [];

  afterAll(async () => {
    await ctx.close();
  });

  it("supports passwordless sign-in for an existing verified account", async () => {
    ctx = createTestCtx(
      {},
      {
        sendOtp: async (message) => {
          delivered.push(message);
        },
      },
    );
    await createUser(ctx, {
      email: "otp-signin@example.com",
      emailVerified: true,
    });

    const requested = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/email-otp/send-verification-otp",
      payload: { email: "otp-signin@example.com", type: "sign-in" },
    });
    expect(requested.statusCode).toBe(200);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({
      to: "otp-signin@example.com",
      type: "sign-in",
    });

    const signedIn = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email-otp",
      payload: { email: "otp-signin@example.com", otp: delivered[0]!.otp },
    });
    expect(signedIn.statusCode).toBe(200);
    expect(signedIn.headers["set-cookie"]).toBeDefined();
  });

  it("does not send password-reset codes to unverified accounts", async () => {
    await createUser(ctx, { email: "otp-unverified@example.com" });
    const before = delivered.length;
    const response = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/email-otp/request-password-reset",
      payload: { email: "otp-unverified@example.com" },
    });
    expect(response.statusCode).toBe(200);
    expect(delivered).toHaveLength(before);
  });

  it("allows a verified account to reset its password with an email code", async () => {
    await createUser(ctx, {
      email: "otp-reset@example.com",
      password: "Original123!",
      emailVerified: true,
    });
    const requested = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/email-otp/request-password-reset",
      payload: { email: "otp-reset@example.com" },
    });
    expect(requested.statusCode).toBe(200);
    const resetCode = delivered.at(-1)!;
    expect(resetCode.type).toBe("forget-password");

    const reset = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/email-otp/reset-password",
      payload: {
        email: "otp-reset@example.com",
        otp: resetCode.otp,
        password: "Recovered123!",
      },
    });
    expect(reset.statusCode).toBe(200);
    const oldPassword = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      payload: { email: "otp-reset@example.com", password: "Original123!" },
    });
    const newPassword = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      payload: { email: "otp-reset@example.com", password: "Recovered123!" },
    });
    expect(oldPassword.statusCode).toBe(401);
    expect(newPassword.statusCode).toBe(200);
  });
});
