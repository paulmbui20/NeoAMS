import type { FastifyPluginAsync } from "fastify";
import * as s from "superstruct";
import { parse, SlugParams } from "@neoams/shared";
import type { RouteDeps } from "../../http/types";

const queryText = s.optional(
  s.size(
    s.coerce(s.string(), s.string(), (value) => value.trim()),
    1,
    100,
  ),
);

const PublicPropertyListQuery = s.type({
  limit: s.defaulted(
    s.coerce(s.size(s.integer(), 1, 50), s.string(), Number),
    20,
  ),
  offset: s.defaulted(
    s.coerce(s.size(s.integer(), 0, 1_000_000), s.string(), Number),
    0,
  ),
  country: queryText,
  county: queryText,
  town: queryText,
});

const cacheHeaders = {
  "cache-control":
    "public, max-age=60, s-maxage=300, stale-while-revalidate=60",
};

export const publicPropertyRoutes =
  ({ services: { publicListings } }: RouteDeps): FastifyPluginAsync =>
  async (app) => {
    app.get(
      "/properties",
      {
        config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
        schema: {
          tags: ["Public"],
          summary: "List active properties for public listing sites",
        },
      },
      async (req, reply) => {
        reply.headers(cacheHeaders);
        return publicListings.list(parse(PublicPropertyListQuery, req.query));
      },
    );

    app.get(
      "/properties/:slug",
      {
        config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
        schema: {
          tags: ["Public"],
          summary: "Get public property details and bookable room types",
        },
      },
      async (req, reply) => {
        reply.headers(cacheHeaders);
        const { slug } = parse(SlugParams, req.params);
        return publicListings.get(slug);
      },
    );
  };
