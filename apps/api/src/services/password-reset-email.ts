import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import {
  Queue,
  shutdownManager,
  UnrecoverableError,
  Worker,
} from "bunqueue/client";
import nodemailer from "nodemailer";
import type { Env } from "../env";

const QUEUE_NAME = "password-reset-email";

export type ResetEmail = { to: string; url: string };
export type AuthOtpEmail = { to: string; otp: string; type: string };
type EncryptedResetEmail = {
  version: 1;
  iv: string;
  tag: string;
  ciphertext: string;
};

export type ResetEmailQueue = {
  add(
    name: string,
    data: EncryptedResetEmail,
    options: {
      jobId: string;
      attempts: number;
      backoff: { type: "exponential"; delay: number; maxDelay: number };
      durable: boolean;
      removeOnComplete: boolean;
    },
  ): Promise<unknown>;
  close(): void;
};

export type PasswordResetEmailDependencies = {
  queue?: ResetEmailQueue;
  sendOtp?: (email: AuthOtpEmail) => Promise<void>;
};

function smtpConfigured(env: Env): boolean {
  return Boolean(
    env.SMTP_HOST?.trim() &&
    env.SMTP_FROM?.trim() &&
    Boolean(env.SMTP_USER) === Boolean(env.SMTP_PASSWORD),
  );
}

function encryptionKey(secret: string): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      secret,
      "neoams-password-reset-email",
      "queue-payload-v1",
      32,
    ),
  );
}

export function encryptResetEmailPayload(
  data: ResetEmail,
  secret: string,
): EncryptedResetEmail {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(data), "utf8"),
    cipher.final(),
  ]);
  return {
    version: 1,
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
  };
}

export function decryptResetEmailPayload(
  payload: EncryptedResetEmail,
  secret: string,
): ResetEmail {
  if (payload.version !== 1)
    throw new Error("Unsupported reset email payload.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(secret),
    Buffer.from(payload.iv, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(payload.tag, "base64url"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
  const parsed = JSON.parse(plaintext) as Partial<ResetEmail>;
  if (typeof parsed.to !== "string" || typeof parsed.url !== "string")
    throw new Error("Invalid reset email payload.");
  return { to: parsed.to, url: parsed.url };
}

export function createPasswordResetEmailService(
  env: Env,
  dependencies: PasswordResetEmailDependencies = {},
) {
  let queue = dependencies.queue;
  const getQueue = () => {
    queue ??= new Queue<EncryptedResetEmail>(QUEUE_NAME, {
      embedded: true,
      dataPath: env.BUNQUEUE_DATA_PATH ?? `${env.DB_FILE_NAME}.bunqueue.sqlite`,
    }) as unknown as ResetEmailQueue;
    return queue;
  };
  let transporter: ReturnType<typeof nodemailer.createTransport> | undefined;
  let workerStarted = false;

  const getTransporter = () => {
    if (!transporter) {
      const secure = env.SMTP_SECURE || env.SMTP_PORT === 465;
      const localMailpit =
        env.SMTP_PORT === 1025 &&
        ["localhost", "127.0.0.1", "::1"].includes(
          env.SMTP_HOST!.toLowerCase(),
        ) &&
        !env.SMTP_USER;
      transporter = nodemailer.createTransport({
        host: env.SMTP_HOST!,
        port: env.SMTP_PORT,
        secure,
        requireTLS: !secure && !localMailpit,
        pool: true,
        maxConnections: 2,
        maxMessages: 100,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 30_000,
        ...(env.SMTP_USER
          ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD! } }
          : {}),
      });
    }
    return transporter;
  };

  return {
    isConfigured: () => smtpConfigured(env),

    async enqueue(data: ResetEmail) {
      if (!smtpConfigured(env)) {
        throw new Error(
          "Password reset email delivery is not configured correctly.",
        );
      }

      // A retry of the same BetterAuth callback must not create a second job.
      // The token is encrypted in the durable queue payload and never in the job ID.
      const jobId = `password-reset-${createHash("sha256").update(data.url).digest("hex")}`;
      await getQueue().add(
        "send-reset-link",
        encryptResetEmailPayload(data, env.BETTER_AUTH_SECRET),
        {
          jobId,
          attempts: 5,
          backoff: { type: "exponential", delay: 2_000, maxDelay: 60 * 60_000 },
          durable: true,
          removeOnComplete: true,
        },
      );
    },

    async sendOtp({ to, otp, type }: AuthOtpEmail) {
      if (dependencies.sendOtp) {
        await dependencies.sendOtp({ to, otp, type });
        return;
      }
      if (!smtpConfigured(env)) {
        throw new Error("Email code delivery is not configured correctly.");
      }
      const purpose =
        type === "sign-in"
          ? "sign in"
          : type === "email-verification"
            ? "verify your email address"
            : type === "two-factor"
              ? "complete two-step verification"
              : "reset your password";
      await getTransporter().sendMail({
        from: env.SMTP_FROM!,
        to,
        subject: "Your NeoAMS verification code",
        text: `Use ${otp} to ${purpose}. This code expires shortly. If you did not request it, you can ignore this email.`,
      });
    },

    startWorker() {
      if (!smtpConfigured(env)) return undefined;

      const worker = new Worker<EncryptedResetEmail>(
        QUEUE_NAME,
        async ({ data }) => {
          const email = decryptResetEmailPayload(data, env.BETTER_AUTH_SECRET);
          try {
            await getTransporter().sendMail({
              from: env.SMTP_FROM!,
              to: email.to,
              subject: "Reset your NeoAMS password",
              text: `We received a request to reset your NeoAMS password.\n\nUse this link to choose a new password:\n${email.url}\n\nIf you did not request this, you can ignore this email.`,
            });
          } catch (error) {
            const responseCode = (error as { responseCode?: number })
              .responseCode;
            if (responseCode !== undefined && responseCode >= 500)
              throw new UnrecoverableError(
                "SMTP rejected the reset email permanently.",
              );
            throw error;
          }
          return { sent: true };
        },
        {
          embedded: true,
          concurrency: 2,
          dataPath:
            env.BUNQUEUE_DATA_PATH ?? `${env.DB_FILE_NAME}.bunqueue.sqlite`,
        },
      );
      workerStarted = true;
      worker.on("error", (error) =>
        console.error("Password reset email worker error", error),
      );
      return worker;
    },

    close() {
      transporter?.close();
      queue?.close();
      if (workerStarted || (!dependencies.queue && queue)) shutdownManager();
    },
  };
}

export type PasswordResetEmailService = ReturnType<
  typeof createPasswordResetEmailService
>;
