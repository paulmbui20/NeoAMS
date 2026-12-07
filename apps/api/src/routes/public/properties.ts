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
  city: queryText,
});

const PublicTownListQuery = s.type({
  county: queryText,
});

const nullableStringSchema = {
  anyOf: [{ type: "string" }, { type: "null" }],
} as const;
const publicImageSchema = {
  type: "object",
  required: ["url", "altText", "isPrimary"],
  properties: {
    url: { type: "string", example: "/api/v1/uploads/property-image.webp" },
    altText: nullableStringSchema,
    isPrimary: { type: "boolean" },
  },
} as const;
const amenitySchema = {
  type: "object",
  required: ["name", "icon"],
  properties: { name: { type: "string" }, icon: nullableStringSchema },
} as const;
const errorSchema = {
  type: "object",
  required: ["error"],
  properties: {
    error: {
      type: "object",
      required: ["code", "message"],
      properties: {
        code: { type: "string" },
        message: { type: "string" },
        details: {},
        requestId: { type: "string" },
      },
    },
  },
} as const;

const cacheHeaders = {
  "cache-control":
    "public, max-age=60, s-maxage=300, stale-while-revalidate=60",
};

export const publicPropertyRoutes =
  ({ services: { publicListings } }: RouteDeps): FastifyPluginAsync =>
  async (app) => {
    app.get(
      "/counties",
      {
        config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
        schema: {
          tags: ["Public"],
          summary: "List counties for public location filtering",
          response: {
            200: {
              type: "object",
              required: ["data"],
              properties: {
                data: {
                  type: "array",
                  items: {
                    type: "object",
                    required: ["id", "name", "slug", "image", "description"],
                    properties: {
                      id: { type: "integer" },
                      name: { type: "string" },
                      slug: { type: "string" },
                      image: nullableStringSchema,
                      description: nullableStringSchema,
                    },
                  },
                },
              },
            },
            429: errorSchema,
          },
        },
      },
      async (_req, reply) => {
        reply.headers(cacheHeaders);
        return publicListings.listCounties();
      },
    );

    app.get(
      "/towns",
      {
        config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
        schema: {
          tags: ["Public"],
          summary: "List towns for public location filtering",
          querystring: {
            type: "object",
            properties: {
              county: {
                type: "string",
                minLength: 1,
                maxLength: 100,
                description: "Filter towns by county slug or name.",
              },
            },
          },
          response: {
            200: {
              type: "object",
              required: ["data"],
              properties: {
                data: {
                  type: "array",
                  items: {
                    type: "object",
                    required: [
                      "id",
                      "countyId",
                      "countyName",
                      "countySlug",
                      "name",
                      "slug",
                      "image",
                      "description",
                    ],
                    properties: {
                      id: { type: "integer" },
                      countyId: { type: "integer" },
                      countyName: { type: "string" },
                      countySlug: { type: "string" },
                      name: { type: "string" },
                      slug: { type: "string" },
                      image: nullableStringSchema,
                      description: nullableStringSchema,
                    },
                  },
                },
              },
            },
            400: errorSchema,
            429: errorSchema,
          },
        },
      },
      async (req, reply) => {
        reply.headers(cacheHeaders);
        const { county } = parse(PublicTownListQuery, req.query);
        return publicListings.listTowns(county);
      },
    );

    app.get(
      "/properties",
      {
        config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
        schema: {
          tags: ["Public"],
          summary: "List active properties for public listing sites",
          description:
            "Anonymous, read-only listing endpoint. Results are ordered by name, cached briefly, and limited to 120 requests per minute. Inactive properties are omitted.",
          querystring: {
            type: "object",
            properties: {
              limit: {
                type: "integer",
                minimum: 1,
                maximum: 50,
                default: 20,
                description: "Maximum number of properties in this page.",
              },
              offset: {
                type: "integer",
                minimum: 0,
                maximum: 1_000_000,
                default: 0,
              },
              country: {
                type: "string",
                minLength: 1,
                maxLength: 100,
                description: "Exact country filter.",
              },
              county: {
                type: "string",
                minLength: 1,
                maxLength: 100,
                description: "County name or slug filter.",
              },
              town: {
                type: "string",
                minLength: 1,
                maxLength: 100,
                description: "Town name or slug filter.",
              },
              city: {
                type: "string",
                minLength: 1,
                maxLength: 100,
                description: "Alias for town name or slug filter.",
              },
            },
          },
          response: {
            200: {
              type: "object",
              required: ["data", "pagination"],
              properties: {
                data: {
                  type: "array",
                  items: {
                    type: "object",
                    required: [
                      "name",
                      "slug",
                      "description",
                      "location",
                      "coverImage",
                    ],
                    properties: {
                      name: { type: "string" },
                      slug: { type: "string" },
                      description: nullableStringSchema,
                      location: {
                        type: "object",
                        required: ["country", "county", "town"],
                        properties: {
                          country: { type: "string" },
                          county: { type: "string" },
                          town: { type: "string" },
                          countySlug: { type: "string" },
                          townSlug: { type: "string" },
                        },
                      },
                      coverImage: {
                        anyOf: [
                          {
                            type: "object",
                            required: ["url", "altText"],
                            properties: {
                              url: {
                                type: "string",
                                example: "/api/v1/uploads/property-image.webp",
                              },
                              altText: nullableStringSchema,
                            },
                          },
                          { type: "null" },
                        ],
                      },
                    },
                  },
                },
                pagination: {
                  type: "object",
                  required: ["limit", "offset", "total"],
                  properties: {
                    limit: { type: "integer" },
                    offset: { type: "integer" },
                    total: { type: "integer" },
                  },
                },
              },
            },
            400: errorSchema,
            429: errorSchema,
          },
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
          description:
            "Anonymous, read-only details for an active property. Includes general location, check-in/out times, images, amenities, active services, and active room types. Direct contact details, exact address, precise coordinates, room numbers, and room status are not returned. Cached briefly; limited to 120 requests per minute.",
          params: {
            type: "object",
            required: ["slug"],
            properties: {
              slug: {
                type: "string",
                pattern: "^[a-z0-9-]{1,100}$",
                description: "The public property slug.",
              },
            },
          },
          response: {
            200: {
              type: "object",
              required: [
                "name",
                "slug",
                "description",
                "location",
                "checkInTime",
                "checkOutTime",
                "images",
                "amenities",
                "services",
                "roomTypes",
              ],
              properties: {
                name: { type: "string" },
                slug: { type: "string" },
                description: nullableStringSchema,
                location: {
                  type: "object",
                  required: ["country", "county", "town"],
                  properties: {
                    country: { type: "string" },
                    county: { type: "string" },
                    town: { type: "string" },
                    countySlug: { type: "string" },
                    townSlug: { type: "string" },
                  },
                },
                checkInTime: { type: "string", example: "14:00" },
                checkOutTime: { type: "string", example: "10:00" },
                images: { type: "array", items: publicImageSchema },
                amenities: { type: "array", items: amenitySchema },
                services: {
                  type: "array",
                  items: {
                    type: "object",
                    required: [
                      "slug",
                      "name",
                      "description",
                      "priceCents",
                      "currency",
                    ],
                    properties: {
                      slug: { type: "string" },
                      name: { type: "string" },
                      description: nullableStringSchema,
                      priceCents: { type: "integer", minimum: 0 },
                      currency: { type: "string", enum: ["KES"] },
                    },
                  },
                },
                roomTypes: {
                  type: "array",
                  items: {
                    type: "object",
                    required: [
                      "slug",
                      "name",
                      "description",
                      "pricePerNightCents",
                      "pricePerHourCents",
                      "currency",
                      "maxOccupancy",
                      "bedConfiguration",
                      "images",
                      "amenities",
                    ],
                    properties: {
                      slug: { type: "string" },
                      name: { type: "string" },
                      description: nullableStringSchema,
                      pricePerNightCents: { type: "integer", minimum: 0 },
                      pricePerHourCents: {
                        anyOf: [
                          { type: "integer", minimum: 0 },
                          { type: "null" },
                        ],
                      },
                      currency: { type: "string", enum: ["KES"] },
                      maxOccupancy: { type: "integer", minimum: 1 },
                      bedConfiguration: nullableStringSchema,
                      images: { type: "array", items: publicImageSchema },
                      amenities: { type: "array", items: amenitySchema },
                    },
                  },
                },
              },
            },
            404: errorSchema,
            429: errorSchema,
          },
        },
      },
      async (req, reply) => {
        reply.headers(cacheHeaders);
        const { slug } = parse(SlugParams, req.params);
        return publicListings.get(slug);
      },
    );
  };
