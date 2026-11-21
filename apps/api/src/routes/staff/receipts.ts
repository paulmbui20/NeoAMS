import type { FastifyPluginAsync } from "fastify";
import type { RouteDeps } from "../../http/types";
import { IdParams, parse, PropertyParams, VerifyReceipt } from "@neoams/shared";

export const staffReceiptRoutes =
  ({ services: { receipt }, guards: { can } }: RouteDeps): FastifyPluginAsync =>
  async (app) => {
    app.get(
      "/bookings/:id/receipt",
      { preHandler: can("booking:read") },
      async (req) => {
        const { propertyId, id } = parse(IdParams, req.params);
        return receipt.get(propertyId, id);
      },
    );

    app.post(
      "/receipts/verify",
      { preHandler: can("booking:read") },
      async (req) => {
        const { propertyId } = parse(PropertyParams, req.params);
        const { token } = parse(VerifyReceipt, req.body);
        return receipt.verify(propertyId, token);
      },
    );
  };
