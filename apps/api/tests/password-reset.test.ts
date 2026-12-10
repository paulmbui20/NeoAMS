import { afterAll, describe, expect, it } from "bun:test";
import {
  decryptResetEmailPayload,
  encryptResetEmailPayload,
  type ResetEmailQueue,
} from "../src/services/password-reset-email";
import { createTestCtx, createUser, signIn, type TestCtx } from "./helpers";

const testSecret = "test-secret-0123456789abcdef0123456789abcdef";

describe("password reset email security", () => {
  it("encrypts reset links and rejects tampered or wrongly keyed payloads", () => {
    const email = {
      to: "private@example.com",
      url: "https://auth.example/api/auth/reset-password/secret-token",
    };
    const encrypted = encryptResetEmailPayload(email, testSecret);
    const serialized = JSON.stringify(encrypted);

    expect(serialized).not.toContain(email.to);
    expect(serialized).not.toContain("secret-token");
    expect(decryptResetEmailPayload(encrypted, testSecret)).toEqual(email);
    expect(() =>
      decryptResetEmailPayload(encrypted, `${testSecret}-different`),
    ).toThrow();

    const tampered = {
      ...encrypted,
      ciphertext: `${encrypted.ciphertext[0] === "A" ? "B" : "A"}${encrypted.ciphertext.slice(1)}`,
    };
    expect(() => decryptResetEmailPayload(tampered, testSecret)).toThrow();
  });

  describe("when SMTP is not configured", () => {
    let ctx: TestCtx;

    afterAll(async () => {
      await ctx.close();
    });

    it("returns the same unavailable response for known and unknown emails", async () => {
      ctx = createTestCtx();
      await createUser(ctx, { email: "known-reset@example.com" });

      const request = (email: string) =>
        ctx.app.inject({
          method: "POST",
          url: "/api/auth/request-password-reset",
          payload: {
            email,
            redirectTo: "http://localhost:5173/reset-password",
          },
        });
      const known = await request("known-reset@example.com");
      const unknown = await request("unknown-reset@example.com");

      expect(known.statusCode).toBe(503);
      expect(unknown.statusCode).toBe(503);
      expect(known.json()).toEqual(unknown.json());
      expect(known.json().code).toBe("PASSWORD_RESET_UNAVAILABLE");
    });
  });

  describe("with SMTP configured", () => {
    let ctx: TestCtx;
    const jobs: Array<{
      name: string;
      data: Parameters<ResetEmailQueue["add"]>[1];
      options: Parameters<ResetEmailQueue["add"]>[2];
    }> = [];

    afterAll(async () => {
      await ctx.close();
    });

    it("queues a protected email and resets the password once, revoking sessions", async () => {
      const queue: ResetEmailQueue = {
        async add(name, data, options) {
          jobs.push({ name, data, options });
          return undefined;
        },
        close() {},
      };
      ctx = createTestCtx(
        {
          SMTP_HOST: "smtp.example.test",
          SMTP_FROM: "NeoAMS <no-reply@example.test>",
        },
        { queue },
      );
      await createUser(ctx, {
        email: "reset-flow@example.com",
        password: "Original123!",
        mustChangePassword: true,
        emailVerified: true,
      });

      const sessionCookie = await signIn(
        ctx,
        "reset-flow@example.com",
        "Original123!",
      );
      const requested = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/request-password-reset",
        payload: {
          email: "reset-flow@example.com",
          redirectTo: "http://localhost:5173/reset-password",
        },
      });
      expect(requested.statusCode).toBe(200);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.options).toMatchObject({
        attempts: 5,
        backoff: { type: "exponential", delay: 2_000, maxDelay: 3_600_000 },
        durable: true,
        removeOnComplete: true,
      });

      const resetEmail = decryptResetEmailPayload(jobs[0]!.data, testSecret);
      expect(resetEmail.to).toBe("reset-flow@example.com");
      const token = new URL(resetEmail.url).pathname.split("/").at(-1)!;
      expect(resetEmail.url).toContain("/api/auth/reset-password/");
      await ctx.services.passwordResetEmail.enqueue(resetEmail);
      expect(jobs[1]!.options.jobId).toBe(jobs[0]!.options.jobId);

      const shortPassword = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/reset-password",
        payload: { token, newPassword: "Short123" },
      });
      expect(shortPassword.statusCode).not.toBe(200);

      const longPassword = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/reset-password",
        payload: { token, newPassword: "A".repeat(101) },
      });
      expect(longPassword.statusCode).not.toBe(200);

      const recoveredPassword = "A".repeat(100);
      const reset = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/reset-password",
        payload: { token, newPassword: recoveredPassword },
      });
      expect(reset.statusCode).toBe(200);

      const staleSession = await ctx.app.inject({
        method: "GET",
        url: "/api/v1/me",
        headers: { cookie: sessionCookie },
      });
      expect(staleSession.statusCode).toBe(401);

      const oldPassword = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        payload: { email: "reset-flow@example.com", password: "Original123!" },
      });
      expect(oldPassword.statusCode).toBe(401);

      const recoveredSession = await signIn(
        ctx,
        "reset-flow@example.com",
        recoveredPassword,
      );
      const currentUser = await ctx.app.inject({
        method: "GET",
        url: "/api/v1/me",
        headers: { cookie: recoveredSession },
      });
      expect(currentUser.json().mustChangePassword).toBe(true);

      const changed = await ctx.app.inject({
        method: "POST",
        url: "/api/v1/me/password",
        headers: {
          cookie: recoveredSession,
          "content-type": "application/json",
        },
        payload: {
          currentPassword: recoveredPassword,
          newPassword: "Changed123!",
        },
      });
      expect(changed.statusCode).toBe(200);

      const recoveredAgain = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        payload: {
          email: "reset-flow@example.com",
          password: recoveredPassword,
        },
      });
      expect(recoveredAgain.statusCode).toBe(401);
      const newPassword = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        payload: { email: "reset-flow@example.com", password: "Changed123!" },
      });
      expect(newPassword.statusCode).toBe(200);

      const reusedToken = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/reset-password",
        payload: { token, newPassword: "Another123!" },
      });
      expect(reusedToken.statusCode).not.toBe(200);
    });

    it("does not queue a self-service reset for an unverified email", async () => {
      await createUser(ctx, { email: "unverified-reset@example.com" });
      const queuedBefore = jobs.length;
      const response = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/request-password-reset",
        payload: {
          email: "unverified-reset@example.com",
          redirectTo: "http://localhost:5173/reset-password",
        },
      });
      expect(response.statusCode).toBe(200);
      expect(jobs).toHaveLength(queuedBefore);
    });
  });
});
