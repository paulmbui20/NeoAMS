// src/auth.ts
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin, emailOTP, twoFactor } from "better-auth/plugins";
import type { Db } from "./db";
import * as schema from "./db/schema";
import type { Env } from "./env";
import type { PasswordResetEmailService } from "./services/password-reset-email";

const passwordFields: Record<string, string> = {
  "/sign-up/email": "password",
  "/change-password": "newPassword",
  "/reset-password": "newPassword",
  "/email-otp/reset-password": "password",
  "/admin/create-user": "password",
  "/admin/set-user-password": "newPassword",
};

export const createAuth = (
  db: Db,
  env: Env,
  passwordResetEmail?: PasswordResetEmailService,
) =>
  betterAuth({
    database: drizzleAdapter(db, { provider: "sqlite", schema }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true, // Disable public sign-ups as per spec
      revokeSessionsOnPasswordReset: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      sendResetPassword: async ({ user, url }) => {
        // Keep the same public response for missing and unverified accounts,
        // but never send a self-service reset link to an unverified address.
        const account = db
          .select({
            emailVerified: schema.user.emailVerified,
            banned: schema.user.banned,
            banExpires: schema.user.banExpires,
          })
          .from(schema.user)
          .where(eq(schema.user.id, user.id))
          .get();
        if (
          !account?.emailVerified ||
          (account.banned &&
            (!account.banExpires || account.banExpires > new Date()))
        )
          return;
        if (!passwordResetEmail)
          throw new Error("Password reset email delivery is unavailable.");
        await passwordResetEmail.enqueue({ to: user.email, url });
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const field = passwordFields[ctx.path ?? ""];
        const password = field ? ctx.body?.[field] : undefined;
        if (
          typeof password === "string" &&
          (password.length < 10 || password.length > 100)
        ) {
          throw APIError.fromStatus("BAD_REQUEST", {
            message: "Passwords must be between 10 and 100 characters.",
          });
        }
        const authPaths = new Set([
          "/sign-in/email",
          "/sign-in/email-otp",
          "/email-otp/send-verification-otp",
          "/email-otp/request-password-reset",
          "/email-otp/reset-password",
          "/request-password-reset",
        ]);
        if (authPaths.has(ctx.path ?? "")) {
          const email = ctx.body?.email;
          if (typeof email === "string") {
            const account = db
              .select({
                banned: schema.user.banned,
                banExpires: schema.user.banExpires,
              })
              .from(schema.user)
              .where(eq(schema.user.email, email.trim().toLowerCase()))
              .get();
            const currentlyBanned =
              account?.banned &&
              (!account.banExpires || account.banExpires > new Date());
            if (currentlyBanned && ctx.path?.includes("sign-in")) {
              throw APIError.fromStatus("UNAUTHORIZED", {
                message: "This account is unavailable.",
              });
            }
          }
        }
      }),
    },
    trustedOrigins: [
      env.FRONTEND_URL,
      "http://localhost:5173",
      "https://localhost",
    ],
    user: {
      additionalFields: {
        role: { type: "string", input: false },
        phone: { type: "string", required: false, input: false },
        mustChangePassword: {
          type: "boolean",
          defaultValue: false,
          input: false,
        },
      },
    },
    /**
     * The sign-in rate limit.
     *
     * Better Auth's own default is 3 attempts per 10 seconds, which is
     * enabled in production only. That is fine for one person at a desk,
     * but a lodge's reception shares one address, and one person fumbling
     * their password would lock the whole team out for ten seconds.
     * Ten attempts a minute per address blunts a brute force just as well,
     * without getting in the way of a busy morning.
     *
     * The limit is counted per client address. Behind Traefik the address
     * comes from X-Forwarded-For, which Traefik sets itself and which
     * overwrites anything the client sends.
     */
    rateLimit: {
      enabled: env.RATE_LIMIT_ENABLED,
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: env.RATE_LIMIT_SIGN_IN_MAX },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 5 },
        "/change-password": { window: 60, max: 10 },
      },
    },
    // Cookie configuration: in production (behind Traefik) we use
    // SameSite=Lax. In development (separate ports) we need SameSite=None
    // with Secure, which requires HTTPS. For local HTTP development we
    // use a laxer setting that works cross-origin on localhost.
    cookieOptions: {
      sameSite: env.TRUST_PROXY ? "lax" : "none",
      secure: env.TRUST_PROXY,
      // Allow cookies to work on localhost across ports in development
      domain: env.TRUST_PROXY ? undefined : "localhost",
    },
    advanced: {
      ipAddress: {
        // Traefik sets X-Forwarded-For. X-Real-IP is the fallback for
        // installations behind nginx.
        ipAddressHeaders: ["x-forwarded-for", "x-real-ip"],
      },
    },
    plugins: [
      admin(),
      emailOTP({
        overrideDefaultEmailVerification: true,
        disableSignUp: true,
        sendVerificationOTP: async ({ email, otp, type }) => {
          const account = db
            .select({
              emailVerified: schema.user.emailVerified,
              banned: schema.user.banned,
              banExpires: schema.user.banExpires,
            })
            .from(schema.user)
            .where(eq(schema.user.email, email.trim().toLowerCase()))
            .get();
          if (
            !account ||
            (account.banned &&
              (!account.banExpires || account.banExpires > new Date()))
          )
            return;
          if (type === "forget-password" && !account.emailVerified) return;
          if (!passwordResetEmail)
            throw new Error("Email code delivery is unavailable.");
          await passwordResetEmail.sendOtp({ to: email, otp, type });
        },
      }),
      twoFactor({
        otpOptions: {
          sendOTP: async ({ user, otp }) => {
            if (!passwordResetEmail)
              throw new Error("Email code delivery is unavailable.");
            await passwordResetEmail.sendOtp({
              to: user.email,
              otp,
              type: "two-factor",
            });
          },
        },
      }),
    ],
  });
export type Auth = ReturnType<typeof createAuth>;
