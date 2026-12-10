// src/routes/admin.ts  (prefix /api/v1/admin, global admin only)
import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import * as s from "superstruct";
import {
  AdminPropertyQuery,
  AdminUserQuery,
  BanUser,
  CountyQuery,
  CreateAdminUser,
  CreateCounty,
  CreateProperty,
  CreateTown,
  LegacyDeskGuestQuery,
  ResetPassword,
  SingleIdParams,
  TownQuery,
  UpdateAdminUser,
  UpdateCounty,
  UpdateProperty,
  UpdateTown,
  parse,
} from "@neoams/shared";
import { ForbiddenError, ValidationError } from "../core/errors";
import { assertAllowedImage } from "../core/uploads";
import type { RouteDeps } from "../http/types";

export const adminRoutes =
  ({
    services: { admin, users, storage },
    guards,
    env,
  }: RouteDeps): FastifyPluginAsync =>
  async (app) => {
    /**
     * Global admin only. `requireUser` runs first so the session is resolved,
     * then the role is checked. Nothing below this point trusts the client.
     */
    const requireAdmin = async (req: any, reply: any) => {
      await guards.requireUser(req);
      if (req.user?.role !== "admin") {
        throw new ForbiddenError(
          "ADMIN_REQUIRED",
          "This area is for system administrators",
        );
      }
    };

    /* --------------------------------------------------------- properties */

    app.get("/properties", { preHandler: requireAdmin }, async (req) => {
      const query = parse(AdminPropertyQuery, req.query);
      return admin.listProperties(query);
    });

    app.post(
      "/properties",
      { preHandler: requireAdmin },
      async (req, reply) => {
        const input = parse(CreateProperty, req.body);
        const property = await admin.createProperty(input);
        return reply.code(201).send(property);
      },
    );

    app.get("/properties/:id", { preHandler: requireAdmin }, async (req) => {
      const { id } = parse(SingleIdParams, req.params);
      return admin.getProperty(id);
    });

    app.patch("/properties/:id", { preHandler: requireAdmin }, async (req) => {
      const { id } = parse(SingleIdParams, req.params);
      const patch = parse(UpdateProperty, req.body);
      return admin.updateProperty(id, patch);
    });

    /* ---------------------------------------------------------- locations */

    app.get("/counties", { preHandler: requireAdmin }, async (req) => {
      const query = parse(CountyQuery, req.query);
      return admin.listCounties(query);
    });

    app.post("/counties", { preHandler: requireAdmin }, async (req, reply) => {
      const input = parse(CreateCounty, req.body);
      const county = admin.createCounty(input);
      return reply.code(201).send(county);
    });

    app.get("/counties/:id", { preHandler: requireAdmin }, async (req) => {
      const { id } = parse(SingleIdParams, req.params);
      return admin.getCounty(id);
    });

    app.patch("/counties/:id", { preHandler: requireAdmin }, async (req) => {
      const { id } = parse(SingleIdParams, req.params);
      const patch = parse(UpdateCounty, req.body);
      return admin.updateCounty(id, patch);
    });

    app.delete("/counties/:id", { preHandler: requireAdmin }, async (req) => {
      const { id } = parse(SingleIdParams, req.params);
      return admin.deleteCounty(id);
    });

    app.get("/towns", { preHandler: requireAdmin }, async (req) => {
      const query = parse(TownQuery, req.query);
      return admin.listTowns(query);
    });

    app.post("/towns", { preHandler: requireAdmin }, async (req, reply) => {
      const input = parse(CreateTown, req.body);
      const town = admin.createTown(input);
      return reply.code(201).send(town);
    });

    app.get("/towns/:id", { preHandler: requireAdmin }, async (req) => {
      const { id } = parse(SingleIdParams, req.params);
      return admin.getTown(id);
    });

    app.patch("/towns/:id", { preHandler: requireAdmin }, async (req) => {
      const { id } = parse(SingleIdParams, req.params);
      const patch = parse(UpdateTown, req.body);
      return admin.updateTown(id, patch);
    });

    app.delete("/towns/:id", { preHandler: requireAdmin }, async (req) => {
      const { id } = parse(SingleIdParams, req.params);
      return admin.deleteTown(id);
    });

    app.post("/uploads", { preHandler: requireAdmin }, async (req, reply) => {
      const file = await req.file();
      if (!file) {
        throw new ValidationError("No file was uploaded", undefined, "NO_FILE");
      }
      if (file.fieldname !== "file") {
        throw new ValidationError(
          "Unexpected file field",
          undefined,
          "NO_FILE",
        );
      }
      const limit = env.MAX_UPLOAD_BYTES;
      const buffer = await file.toBuffer();
      if (buffer.length === 0) {
        throw new ValidationError("The file is empty", undefined, "EMPTY_FILE");
      }
      if (buffer.length > limit) {
        throw new ValidationError(
          `Images must be smaller than ${Math.floor(limit / 1024 / 1024)} MB`,
          undefined,
          "FILE_TOO_LARGE",
        );
      }
      const image = assertAllowedImage(buffer);
      const filename = `${randomUUID()}${image.ext}`;
      const saved = await storage.save(buffer, image, filename);
      return reply.code(201).send(saved);
    });

    app.get(
      "/legacy-desk-guests",
      { preHandler: requireAdmin },
      async (req) => {
        const query = parse(LegacyDeskGuestQuery, req.query);
        return admin.listLegacyDeskGuests(query);
      },
    );

    app.post(
      "/legacy-desk-guests/:id/assign",
      { preHandler: requireAdmin },
      async (req) => {
        const { id } = parse(SingleIdParams, req.params);
        const { propertyId } = parse(
          s.object({ propertyId: s.integer() }),
          req.body,
        );
        return admin.assignLegacyDeskGuest(id, propertyId);
      },
    );

    /* -------------------------------------------------------------- users */

    app.get("/users", { preHandler: requireAdmin }, async (req) => {
      const query = parse(AdminUserQuery, req.query);
      return users.list(query);
    });

    app.post("/users", { preHandler: requireAdmin }, async (req, reply) => {
      const input = parse(CreateAdminUser, req.body);
      const created = await admin.createUser(
        {
          ...input,
          tempPassword: input.tempPassword,
          mustChangePassword: input.mustChangePassword ?? true,
        },
        req.user.role,
      );
      return reply.code(201).send(created);
    });

    app.get("/users/:id", { preHandler: requireAdmin }, async (req, reply) => {
      const { id } = parse(s.object({ id: s.string() }), req.params);
      const found = users.findById(id);
      if (!found) {
        return reply
          .code(404)
          .send({ error: { code: "NOT_FOUND", message: "User not found" } });
      }
      return found;
    });

    app.patch("/users/:id", { preHandler: requireAdmin }, async (req) => {
      const { id } = parse(s.object({ id: s.string() }), req.params);
      const patch = parse(UpdateAdminUser, req.body);
      let current = users.findById(id);
      if (
        patch.name !== undefined ||
        patch.email !== undefined ||
        patch.phone !== undefined ||
        patch.image !== undefined
      ) {
        current = users.setAccountDetails(id, {
          name: patch.name,
          email: patch.email,
          phone: patch.phone,
          image: patch.image,
        });
      }
      if (patch.role !== undefined) {
        current = admin.setUserRole(id, patch.role, req.user.id, req.user.role);
      }
      return current;
    });

    app.post("/users/:id/ban", { preHandler: requireAdmin }, async (req) => {
      const { id } = parse(s.object({ id: s.string() }), req.params);
      const { reason } = parse(BanUser, req.body ?? {});
      return admin.banUser(id, reason, req.user.id, req.user.role);
    });

    app.post("/users/:id/unban", { preHandler: requireAdmin }, async (req) => {
      const { id } = parse(s.object({ id: s.string() }), req.params);
      return admin.unbanUser(id, req.user.id, req.user.role);
    });

    app.post(
      "/users/:id/reset-password",
      { preHandler: requireAdmin },
      async (req) => {
        const { id } = parse(s.object({ id: s.string() }), req.params);
        const { newPassword } = parse(ResetPassword, req.body);
        return admin.resetPassword(id, newPassword, req.user.id, req.user.role);
      },
    );

    app.post(
      "/users/:id/revoke-sessions",
      { preHandler: requireAdmin },
      async (req) => {
        const { id } = parse(s.object({ id: s.string() }), req.params);
        return admin.revokeSessions(id, req.user.id, req.user.role);
      },
    );
  };
