import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import {
  amenities,
  properties,
  propertyAmenities,
  propertyImages,
  roomTypeAmenities,
  roomTypeImages,
  roomTypes,
  services,
} from "../src/db/schema";
import {
  createTestCtx,
  seedLocation,
  seedProperty,
  type TestCtx,
} from "./helpers";

describe("public property listing API", () => {
  let ctx: TestCtx;
  let alpha: ReturnType<typeof seedProperty>;
  let beta: ReturnType<typeof seedProperty>;

  beforeAll(() => {
    ctx = createTestCtx();
    alpha = seedProperty(ctx, "Alpha Lodge");
    beta = seedProperty(ctx, "Beta Lodge");
    const mombasa = seedLocation(ctx, "Mombasa", "Nyali");
    ctx.db
      .update(properties)
      .set({
        countyId: mombasa.county.id,
        townId: mombasa.town.id,
        address: "10 Coast Road",
        phone: "+254700000001",
        email: "private@alpha.example",
        latitude: -1.2,
        longitude: 36.8,
      })
      .where(eq(properties.id, alpha.property.id))
      .run();

    const hidden = seedProperty(ctx, "Hidden Lodge");
    ctx.db
      .update(properties)
      .set({ isActive: false })
      .where(eq(properties.id, hidden.property.id))
      .run();

    const wifi = ctx.db
      .insert(amenities)
      .values({ propertyId: alpha.property.id, name: "Wi-Fi", icon: "wifi" })
      .returning()
      .get();
    const pool = ctx.db
      .insert(amenities)
      .values({ propertyId: beta.property.id, name: "Pool", icon: "pool" })
      .returning()
      .get();
    ctx.db
      .insert(propertyAmenities)
      .values([
        { propertyId: alpha.property.id, amenityId: wifi.id },
        { propertyId: alpha.property.id, amenityId: pool.id },
      ])
      .run();
    ctx.db
      .insert(roomTypeAmenities)
      .values([
        { roomTypeId: alpha.roomType.id, amenityId: wifi.id },
        { roomTypeId: alpha.roomType.id, amenityId: pool.id },
      ])
      .run();

    ctx.db
      .insert(propertyImages)
      .values({
        propertyId: alpha.property.id,
        imageUrl: "/uploads/alpha-cover.webp",
        altText: "Garden view",
        isPrimary: true,
      })
      .run();
    ctx.db
      .insert(roomTypeImages)
      .values({
        roomTypeId: alpha.roomType.id,
        imageUrl: "/uploads/alpha-room.webp",
        altText: "Standard room",
        isPrimary: true,
      })
      .run();
    ctx.db
      .insert(services)
      .values([
        {
          propertyId: alpha.property.id,
          name: "Breakfast",
          slug: "breakfast",
          description: "Daily breakfast",
          priceCents: 150_000,
          isActive: true,
        },
        {
          propertyId: alpha.property.id,
          name: "Retired service",
          slug: "retired-service",
          priceCents: 100,
          isActive: false,
        },
        {
          propertyId: beta.property.id,
          name: "Beta-only service",
          slug: "beta-only",
          priceCents: 200,
          isActive: true,
        },
      ])
      .run();
    ctx.db
      .insert(roomTypes)
      .values({
        propertyId: alpha.property.id,
        name: "Archived Room",
        slug: "archived-room",
        pricePerNightCents: 1,
        isActive: false,
      })
      .run();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it("lists only active properties with bounded pagination and public card fields", async () => {
    const response = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/public/properties?limit=1&offset=0&county=Mombasa",
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toContain("public");
    expect(response.json()).toEqual({
      data: [
        {
          name: "Alpha Lodge",
          slug: "alpha-lodge",
          description: null,
          location: {
            country: "kenya",
            county: "Mombasa",
            town: "Nyali",
            countySlug: "mombasa",
            townSlug: "nyali",
          },
          coverImage: {
            url: "/api/v1/uploads/alpha-cover.webp",
            altText: "Garden view",
          },
        },
      ],
      pagination: { limit: 1, offset: 0, total: 1 },
    });
  });

  it("omits inactive properties from the public directory", async () => {
    const response = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/public/properties?limit=50",
    });

    expect(response.statusCode).toBe(200);
    const slugs = response
      .json()
      .data.map((property: { slug: string }) => property.slug);
    expect(slugs).toEqual(["alpha-lodge", "beta-lodge"]);
  });

  it("filters public properties by town and city and lists public counties/towns", async () => {
    const byTown = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/public/properties?town=nyali",
    });
    expect(byTown.statusCode).toBe(200);
    expect(byTown.json().data.map((p: { slug: string }) => p.slug)).toEqual([
      "alpha-lodge",
    ]);

    const byCity = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/public/properties?city=Nyali",
    });
    expect(byCity.statusCode).toBe(200);
    expect(byCity.json().data.map((p: { slug: string }) => p.slug)).toEqual([
      "alpha-lodge",
    ]);

    const countiesRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/public/counties",
    });
    expect(countiesRes.statusCode).toBe(200);
    expect(
      countiesRes.json().data.map((c: { slug: string }) => c.slug),
    ).toContain("mombasa");

    const townsRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/public/towns?county=mombasa",
    });
    expect(townsRes.statusCode).toBe(200);
    expect(townsRes.json().data.map((t: { slug: string }) => t.slug)).toEqual([
      "nyali",
    ]);
  });

  it("returns property details with only active, property-owned listing data", async () => {
    const response = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/public/properties/alpha-lodge",
    });

    expect(response.statusCode).toBe(200);
    const detail = response.json();
    expect(detail.location).toMatchObject({
      county: "Mombasa",
    });
    expect(detail.location).not.toHaveProperty("address");
    expect(detail.location).not.toHaveProperty("latitude");
    expect(detail).not.toHaveProperty("contact");
    expect(detail).not.toHaveProperty("phone");
    expect(detail).not.toHaveProperty("email");
    expect(detail.images).toEqual([
      {
        url: "/api/v1/uploads/alpha-cover.webp",
        altText: "Garden view",
        isPrimary: true,
      },
    ]);
    expect(detail.amenities).toEqual([{ name: "Wi-Fi", icon: "wifi" }]);
    expect(detail.services).toEqual([
      {
        slug: "breakfast",
        name: "Breakfast",
        description: "Daily breakfast",
        priceCents: 150_000,
        currency: "KES",
      },
    ]);
    expect(detail.roomTypes).toHaveLength(1);
    expect(detail.roomTypes[0]).toMatchObject({
      slug: "standard-room",
      pricePerNightCents: 100_000,
      images: [
        {
          url: "/api/v1/uploads/alpha-room.webp",
          altText: "Standard room",
          isPrimary: true,
        },
      ],
      amenities: [{ name: "Wi-Fi", icon: "wifi" }],
    });
    expect(detail.roomTypes[0]).not.toHaveProperty("id");
    expect(detail.roomTypes[0]).not.toHaveProperty("roomNumber");
    expect(detail).not.toHaveProperty("isActive");
    expect(detail).not.toHaveProperty("propertyId");
  });

  it("does not reveal inactive or unknown properties", async () => {
    for (const slug of ["hidden-lodge", "missing-lodge"]) {
      const response = await ctx.app.inject({
        method: "GET",
        url: `/api/v1/public/properties/${slug}`,
      });
      expect(response.statusCode).toBe(404);
    }
  });

  it("rejects oversized pagination and does not expose write operations", async () => {
    const oversized = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/public/properties?limit=51",
    });
    expect(oversized.statusCode).toBe(400);

    const write = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/public/properties",
      payload: { name: "Not writable" },
    });
    expect(write.statusCode).toBe(404);
  });

  it("publishes the listing endpoints and their schemas in OpenAPI", async () => {
    await ctx.app.ready();
    const reference = ctx.app.swagger();
    const list = reference.paths?.["/api/v1/public/properties"]?.get;
    const detail = reference.paths?.["/api/v1/public/properties/{slug}"]?.get;

    expect(list?.summary).toBe(
      "List active properties for public listing sites",
    );
    expect(list?.parameters).toContainEqual(
      expect.objectContaining({ name: "limit", in: "query" }),
    );
    expect(list?.responses["200"]).toBeDefined();
    expect(list?.responses["200"]).toHaveProperty(
      "content.application/json.schema.properties.data",
    );
    expect(detail?.summary).toBe(
      "Get public property details and bookable room types",
    );
    expect(detail?.parameters).toContainEqual(
      expect.objectContaining({ name: "slug", in: "path" }),
    );
    expect(detail?.responses["200"]).toBeDefined();
    expect(detail?.responses["200"]).toHaveProperty(
      "content.application/json.schema.properties.roomTypes",
    );
  });
});
