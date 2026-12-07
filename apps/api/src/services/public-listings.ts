import { and, asc, count, desc, eq, exists, inArray, sql } from "drizzle-orm";
import { NotFoundError } from "../core/errors";
import type { Db } from "../db";
import {
  amenities,
  counties,
  properties,
  propertyAmenities,
  propertyImages,
  roomTypeAmenities,
  roomTypeImages,
  roomTypes,
  services,
  towns,
} from "../db/schema";

export type PublicPropertyQuery = {
  limit: number;
  offset: number;
  country?: string;
  county?: string;
  town?: string;
  city?: string;
};

const publicImageUrl = (storedUrl: string) =>
  storedUrl.startsWith("/uploads/")
    ? `/api/v1/uploads/${storedUrl.slice("/uploads/".length)}`
    : storedUrl;

const foldLocation = (value: string) => value.normalize("NFKC").toLowerCase();

export const createPublicListingService = ({ db }: { db: Db }) => {
  /**
   * Resolve one location value to at most one identity: a slug match wins,
   * and name matches are only used when no slug matches. This keeps a value
   * like `west-lands` from selecting one county by slug and another by name.
   */
  const resolveLocationIds = <
    T extends { id: number; name: string; slug: string },
  >(
    rows: T[],
    query: string,
  ) => {
    const needle = foldLocation(query);
    const bySlug = rows.filter((row) => foldLocation(row.slug) === needle);
    if (bySlug.length > 0) return bySlug.map((row) => row.id);
    return rows
      .filter((row) => foldLocation(row.name) === needle)
      .map((row) => row.id);
  };

  const matchingCountyIds = (countyQuery: string) =>
    resolveLocationIds(
      db
        .select({ id: counties.id, name: counties.name, slug: counties.slug })
        .from(counties)
        .all(),
      countyQuery,
    );

  const matchingTownIds = (townQuery: string) =>
    resolveLocationIds(
      db
        .select({ id: towns.id, name: towns.name, slug: towns.slug })
        .from(towns)
        .all(),
      townQuery,
    );

  const filters = (query: PublicPropertyQuery) => {
    const townFilter = query.town ?? query.city;
    const countyIds = query.county
      ? matchingCountyIds(query.county)
      : undefined;
    const townIds = townFilter ? matchingTownIds(townFilter) : undefined;
    return and(
      eq(properties.isActive, true),
      query.country ? eq(properties.country, query.country) : undefined,
      countyIds !== undefined
        ? countyIds.length > 0
          ? inArray(properties.countyId, countyIds)
          : sql`0 = 1`
        : undefined,
      townIds !== undefined
        ? townIds.length > 0
          ? inArray(properties.townId, townIds)
          : sql`0 = 1`
        : undefined,
    );
  };

  // The public directory only advertises locations that have at least one
  // active listing. Locations known only from inactive properties stay out of
  // the anonymous catalog.
  return {
    listCounties() {
      const rows = db
        .select({
          id: counties.id,
          name: counties.name,
          slug: counties.slug,
          image: counties.image,
          description: counties.description,
        })
        .from(counties)
        .where(
          exists(
            db
              .select({ id: properties.id })
              .from(properties)
              .where(
                and(
                  eq(properties.isActive, true),
                  eq(properties.countyId, counties.id),
                ),
              ),
          ),
        )
        .orderBy(asc(counties.name), asc(counties.id))
        .all();
      return {
        data: rows.map((row) => ({
          ...row,
          image: row.image ? publicImageUrl(row.image) : null,
        })),
      };
    },

    listTowns(county?: string) {
      const countyIds = county ? matchingCountyIds(county) : undefined;
      if (countyIds !== undefined && countyIds.length === 0) {
        return { data: [] };
      }
      const rows = db
        .select({
          id: towns.id,
          countyId: towns.countyId,
          countyName: counties.name,
          countySlug: counties.slug,
          name: towns.name,
          slug: towns.slug,
          image: towns.image,
          description: towns.description,
        })
        .from(towns)
        .innerJoin(counties, eq(counties.id, towns.countyId))
        .where(
          and(
            countyIds !== undefined
              ? inArray(towns.countyId, countyIds)
              : undefined,
            exists(
              db
                .select({ id: properties.id })
                .from(properties)
                .where(
                  and(
                    eq(properties.isActive, true),
                    eq(properties.townId, towns.id),
                  ),
                ),
            ),
          ),
        )
        .orderBy(asc(counties.name), asc(towns.name), asc(towns.id))
        .all();
      return {
        data: rows.map((row) => ({
          ...row,
          image: row.image ? publicImageUrl(row.image) : null,
        })),
      };
    },

    list(query: PublicPropertyQuery) {
      const where = filters(query);
      const rows = db
        .select({
          name: properties.name,
          slug: properties.slug,
          description: properties.description,
          country: properties.country,
          county: counties.name,
          countySlug: counties.slug,
          town: towns.name,
          townSlug: towns.slug,
          coverImageUrl: sql<string | null>`(
            SELECT ${propertyImages.imageUrl}
            FROM ${propertyImages}
            WHERE ${propertyImages.propertyId} = ${properties.id}
            ORDER BY ${propertyImages.isPrimary} DESC, ${propertyImages.id} ASC
            LIMIT 1
          )`,
          coverImageAltText: sql<string | null>`(
            SELECT ${propertyImages.altText}
            FROM ${propertyImages}
            WHERE ${propertyImages.propertyId} = ${properties.id}
            ORDER BY ${propertyImages.isPrimary} DESC, ${propertyImages.id} ASC
            LIMIT 1
          )`,
        })
        .from(properties)
        .innerJoin(counties, eq(counties.id, properties.countyId))
        .innerJoin(towns, eq(towns.id, properties.townId))
        .where(where)
        .orderBy(asc(properties.name), asc(properties.id))
        .limit(query.limit)
        .offset(query.offset)
        .all();
      const total = db
        .select({ count: count() })
        .from(properties)
        .innerJoin(counties, eq(counties.id, properties.countyId))
        .innerJoin(towns, eq(towns.id, properties.townId))
        .where(where)
        .get()!.count;

      return {
        data: rows.map((row) => ({
          name: row.name,
          slug: row.slug,
          description: row.description,
          location: {
            country: row.country,
            county: row.county,
            town: row.town,
            countySlug: row.countySlug,
            townSlug: row.townSlug,
          },
          coverImage: row.coverImageUrl
            ? {
                url: publicImageUrl(row.coverImageUrl),
                altText: row.coverImageAltText,
              }
            : null,
        })),
        pagination: { limit: query.limit, offset: query.offset, total },
      };
    },

    get(slug: string) {
      const property = db
        .select({
          id: properties.id,
          name: properties.name,
          slug: properties.slug,
          description: properties.description,
          country: properties.country,
          county: counties.name,
          countySlug: counties.slug,
          town: towns.name,
          townSlug: towns.slug,
          checkInTime: properties.checkInTime,
          checkOutTime: properties.checkOutTime,
        })
        .from(properties)
        .innerJoin(counties, eq(counties.id, properties.countyId))
        .innerJoin(towns, eq(towns.id, properties.townId))
        .where(and(eq(properties.slug, slug), eq(properties.isActive, true)))
        .get();
      if (!property) throw new NotFoundError("Property");

      const propertyImagesList = db
        .select({
          url: propertyImages.imageUrl,
          altText: propertyImages.altText,
          isPrimary: propertyImages.isPrimary,
        })
        .from(propertyImages)
        .where(eq(propertyImages.propertyId, property.id))
        .orderBy(desc(propertyImages.isPrimary), asc(propertyImages.id))
        .all();

      const propertyAmenityList = db
        .select({ name: amenities.name, icon: amenities.icon })
        .from(propertyAmenities)
        .innerJoin(
          amenities,
          and(
            eq(propertyAmenities.amenityId, amenities.id),
            eq(amenities.propertyId, property.id),
          ),
        )
        .where(eq(propertyAmenities.propertyId, property.id))
        .orderBy(asc(amenities.name))
        .all();

      const serviceList = db
        .select({
          slug: services.slug,
          name: services.name,
          description: services.description,
          priceCents: services.priceCents,
        })
        .from(services)
        .where(
          and(
            eq(services.propertyId, property.id),
            eq(services.isActive, true),
          ),
        )
        .orderBy(asc(services.name))
        .all()
        .map((service) => ({ ...service, currency: "KES" }));

      const types = db
        .select({
          id: roomTypes.id,
          slug: roomTypes.slug,
          name: roomTypes.name,
          description: roomTypes.description,
          pricePerNightCents: roomTypes.pricePerNightCents,
          pricePerHourCents: roomTypes.pricePerHourCents,
          maxOccupancy: roomTypes.maxOccupancy,
          bedConfiguration: roomTypes.bedConfiguration,
        })
        .from(roomTypes)
        .where(
          and(
            eq(roomTypes.propertyId, property.id),
            eq(roomTypes.isActive, true),
          ),
        )
        .orderBy(asc(roomTypes.name))
        .all();
      const typeIds = types.map((type) => type.id);

      const typeImages = typeIds.length
        ? db
            .select({
              roomTypeId: roomTypeImages.roomTypeId,
              url: roomTypeImages.imageUrl,
              altText: roomTypeImages.altText,
              isPrimary: roomTypeImages.isPrimary,
            })
            .from(roomTypeImages)
            .innerJoin(roomTypes, eq(roomTypeImages.roomTypeId, roomTypes.id))
            .where(
              and(
                inArray(roomTypeImages.roomTypeId, typeIds),
                eq(roomTypes.propertyId, property.id),
              ),
            )
            .orderBy(
              asc(roomTypeImages.roomTypeId),
              desc(roomTypeImages.isPrimary),
              asc(roomTypeImages.id),
            )
            .all()
        : [];
      const typeAmenities = typeIds.length
        ? db
            .select({
              roomTypeId: roomTypeAmenities.roomTypeId,
              name: amenities.name,
              icon: amenities.icon,
            })
            .from(roomTypeAmenities)
            .innerJoin(
              roomTypes,
              eq(roomTypeAmenities.roomTypeId, roomTypes.id),
            )
            .innerJoin(
              amenities,
              and(
                eq(roomTypeAmenities.amenityId, amenities.id),
                eq(amenities.propertyId, property.id),
              ),
            )
            .where(
              and(
                inArray(roomTypeAmenities.roomTypeId, typeIds),
                eq(roomTypes.propertyId, property.id),
              ),
            )
            .orderBy(asc(roomTypeAmenities.roomTypeId), asc(amenities.name))
            .all()
        : [];

      const imagesByType = new Map<number, typeof typeImages>();
      for (const image of typeImages) {
        const group = imagesByType.get(image.roomTypeId) ?? [];
        group.push(image);
        imagesByType.set(image.roomTypeId, group);
      }
      const amenitiesByType = new Map<number, typeof typeAmenities>();
      for (const amenity of typeAmenities) {
        const group = amenitiesByType.get(amenity.roomTypeId) ?? [];
        group.push(amenity);
        amenitiesByType.set(amenity.roomTypeId, group);
      }

      return {
        name: property.name,
        slug: property.slug,
        description: property.description,
        location: {
          country: property.country,
          county: property.county,
          town: property.town,
          countySlug: property.countySlug,
          townSlug: property.townSlug,
        },
        checkInTime: property.checkInTime,
        checkOutTime: property.checkOutTime,
        images: propertyImagesList.map((image) => ({
          ...image,
          url: publicImageUrl(image.url),
        })),
        amenities: propertyAmenityList,
        services: serviceList,
        roomTypes: types.map((type) => ({
          slug: type.slug,
          name: type.name,
          description: type.description,
          pricePerNightCents: type.pricePerNightCents,
          pricePerHourCents: type.pricePerHourCents,
          currency: "KES",
          maxOccupancy: type.maxOccupancy,
          bedConfiguration: type.bedConfiguration,
          images: (imagesByType.get(type.id) ?? []).map(
            ({ url, altText, isPrimary }) => ({
              url: publicImageUrl(url),
              altText,
              isPrimary,
            }),
          ),
          amenities: (amenitiesByType.get(type.id) ?? []).map(
            ({ name, icon }) => ({ name, icon }),
          ),
        })),
      };
    },
  };
};

export type PublicListingService = ReturnType<
  typeof createPublicListingService
>;
