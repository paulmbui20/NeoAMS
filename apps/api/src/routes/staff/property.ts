// src/routes/staff/property.ts  (prefix /api/v1/properties/:propertyId)
import type { FastifyPluginAsync } from "fastify";
import * as s from "superstruct";
import { randomUUID } from "node:crypto";
import {
  AddStaff,
  ResetPassword,
  UpdatePropertySettings,
  UpdateStaff,
  parse,
  PropertyParams,
  StaffParams,
} from "@neoams/shared";
import type { RouteDeps } from "../../http/types";
import { assertAllowedImage } from "../../core/uploads";
import { ValidationError } from "../../core/errors";

export const staffPropertyRoutes =
  ({
    services: { property, storage },
    guards: { can },
    env,
  }: RouteDeps): FastifyPluginAsync =>
  async (app) => {
    /** Read the property. */
    app.get("/", { preHandler: can("booking:read") }, async (req) => {
      const { propertyId } = parse(PropertyParams, req.params);
      return property.get(propertyId);
    });

    /** Edit property settings: times, deposit, contact details. */
    app.patch("/", { preHandler: can("property:manage") }, async (req) => {
      const { propertyId } = parse(PropertyParams, req.params);
      const patch = parse(UpdatePropertySettings, req.body);
      return property.update(propertyId, patch);
    });

    /* -------------------------------------------------------------- staff */

    app.get("/staff", { preHandler: can("staff:manage") }, async (req) => {
      const { propertyId } = parse(PropertyParams, req.params);
      return {
        data: property.listStaff(propertyId, {
          id: req.user.id,
          role: req.user.role,
        }),
      };
    });

    app.patch(
      "/staff/:staffId/account",
      { preHandler: can("staff:manage") },
      async (req) => {
        const { propertyId, staffId } = parse(StaffParams, req.params);
        const patch = parse(
          s.object({
            name: s.optional(s.size(s.string(), 1, 100)),
            email: s.optional(
              s.pattern(s.string(), /^[^\s@]+@[^\s@]+\.[^\s@]+$/),
            ),
            image: s.optional(
              s.nullable(
                s.pattern(
                  s.string(),
                  /^\/uploads\/[a-f0-9-]+\.(?:jpg|png|webp)$/,
                ),
              ),
            ),
            phone: s.optional(s.nullable(s.string())),
          }),
          req.body,
        );
        return property.updateStaffAccount(propertyId, staffId, patch, {
          id: req.user.id,
          role: req.user.role,
          isGlobalAdmin: req.user.role === "admin",
        });
      },
    );

    app.post(
      "/staff/:staffId/ban",
      { preHandler: can("staff:manage") },
      async (req) => {
        const { propertyId, staffId } = parse(StaffParams, req.params);
        const { reason } = parse(
          s.object({ reason: s.optional(s.size(s.string(), 1, 300)) }),
          req.body ?? {},
        );
        return property.banStaffAccount(propertyId, staffId, reason, {
          id: req.user.id,
          role: req.user.role,
          isGlobalAdmin: req.user.role === "admin",
        });
      },
    );

    app.post(
      "/staff/:staffId/unban",
      { preHandler: can("staff:manage") },
      async (req) => {
        const { propertyId, staffId } = parse(StaffParams, req.params);
        return property.unbanStaffAccount(propertyId, staffId, {
          id: req.user.id,
          role: req.user.role,
          isGlobalAdmin: req.user.role === "admin",
        });
      },
    );

    app.post(
      "/staff/:staffId/account-image",
      { preHandler: can("staff:manage") },
      async (req, reply) => {
        const { propertyId, staffId } = parse(StaffParams, req.params);
        const file = await req.file();
        if (!file || file.fieldname !== "file")
          throw new ValidationError(
            "Select an image file",
            undefined,
            "NO_FILE",
          );
        const buffer = await file.toBuffer();
        if (!buffer.length)
          throw new ValidationError(
            "The image file is empty",
            undefined,
            "EMPTY_FILE",
          );
        if (buffer.length > env.MAX_UPLOAD_BYTES)
          throw new ValidationError(
            `Images must be smaller than ${Math.floor(env.MAX_UPLOAD_BYTES / 1024 / 1024)} MB`,
            undefined,
            "FILE_TOO_LARGE",
          );
        const image = assertAllowedImage(buffer);
        const filename = `${randomUUID()}${image.ext}`;
        const saved = await storage.save(buffer, image, filename);
        return reply.code(201).send({ ...saved, propertyId, staffId });
      },
    );

    app.post(
      "/staff",
      { preHandler: can("staff:manage") },
      async (req, reply) => {
        const { propertyId } = parse(PropertyParams, req.params);
        const input = parse(AddStaff, req.body);
        const row = await property.addStaff(propertyId, input, {
          id: req.user.id,
          role: req.user.role,
          isGlobalAdmin: req.user.role === "admin",
        });
        return reply.code(201).send(row);
      },
    );

    app.patch(
      "/staff/:staffId",
      { preHandler: can("staff:manage") },
      async (req) => {
        const { propertyId, staffId } = parse(StaffParams, req.params);
        const { role } = parse(UpdateStaff, req.body);
        return property.setRole(propertyId, staffId, role, {
          id: req.user.id,
          role: req.user.role,
          isGlobalAdmin: req.user.role === "admin",
        });
      },
    );

    app.delete(
      "/staff/:staffId",
      { preHandler: can("staff:manage") },
      async (req) => {
        const { propertyId, staffId } = parse(StaffParams, req.params);
        return property.removeStaff(propertyId, staffId, {
          id: req.user.id,
          role: req.user.role,
          isGlobalAdmin: req.user.role === "admin",
        });
      },
    );

    app.post(
      "/staff/:staffId/reset-password",
      { preHandler: can("staff:manage") },
      async (req) => {
        const { propertyId, staffId } = parse(StaffParams, req.params);
        const { newPassword } = parse(ResetPassword, req.body);
        return property.resetPassword(propertyId, staffId, newPassword, {
          id: req.user.id,
          role: req.user.role,
          isGlobalAdmin: req.user.role === "admin",
        });
      },
    );
  };
