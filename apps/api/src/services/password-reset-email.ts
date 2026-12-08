import { createHash } from "node:crypto";
import { Queue, Worker } from "bunqueue/client";
import nodemailer from "nodemailer";
import type { Env } from "../env";

const QUEUE_NAME = "password-reset-email";

type ResetEmail = { to: string; url: string };

function smtpConfigured(env: Env): boolean {
  return Boolean(env.SMTP_HOST?.trim() && env.SMTP_FROM?.trim());
}

export function createPasswordResetEmailService(env: Env) {
  const queue = new Queue<ResetEmail>(QUEUE_NAME, {
    embedded: true,
    dataPath: env.BUNQUEUE_DATA_PATH ?? `${env.DB_FILE_NAME}.bunqueue.sqlite`,
  });

  return {
    async enqueue(data: ResetEmail) {
      if (!smtpConfigured(env)) {
        throw new Error(
          "Password reset is unavailable because SMTP_HOST and SMTP_FROM are not configured.",
        );
      }
      if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) {
        throw new Error(
          "Password reset is unavailable because SMTP_USER and SMTP_PASSWORD must be configured together.",
        );
      }

      // A retry of the same BetterAuth callback must not create a second job.
      // The token itself stays in the durable queue payload, never in the job ID.
      const jobId = `password-reset-${createHash("sha256").update(data.url).digest("hex")}`;
      await queue.add("send-reset-link", data, {
        jobId,
        attempts: 5,
        backoff: { type: "exponential", delay: 2_000, maxDelay: 60 * 60_000 },
        durable: true,
      });
    },

    startWorker() {
      if (
        !smtpConfigured(env) ||
        Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)
      )
        return undefined;

      const worker = new Worker<ResetEmail>(
        QUEUE_NAME,
        async ({ data }) => {
          const transporter = nodemailer.createTransport({
            host: env.SMTP_HOST!,
            port: env.SMTP_PORT,
            secure: env.SMTP_SECURE || env.SMTP_PORT === 465,
            ...(env.SMTP_USER
              ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD! } }
              : {}),
          });
          try {
            await transporter.sendMail({
              from: env.SMTP_FROM!,
              to: data.to,
              subject: "Reset your NeoAMS password",
              text: `We received a request to reset your NeoAMS password.\n\nUse this link to choose a new password:\n${data.url}\n\nIf you did not request this, you can ignore this email.`,
            });
          } finally {
            transporter.close();
          }
          return { sent: true };
        },
        {
          embedded: true,
          dataPath:
            env.BUNQUEUE_DATA_PATH ?? `${env.DB_FILE_NAME}.bunqueue.sqlite`,
        },
      );
      worker.on("error", (error) =>
        console.error("Password reset email worker error", error),
      );
      return worker;
    },

    close() {
      queue.close();
    },
  };
}

export type PasswordResetEmailService = ReturnType<
  typeof createPasswordResetEmailService
>;
