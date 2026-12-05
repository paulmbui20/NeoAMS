import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { NotFoundError } from "../core/errors";
import type { Db } from "../db";
import {
  amenities,
  properties,
  propertyAmenities,
  propertyImages,
  roomTypeAmenities,
  roomTypeImages,
  roomTypes,
  services,
} from "../db/schema";

export type PublicPropertyQuery = {
  limit: number;
  offset: number;
  country?: string;
  county?: string;
  town?: string;
};

const publicImageUrl = (storedUrl: string) =>
  storedUrl.startsWith("/uploads/")
    ? `/api/v1/uploads/${storedUrl.slice("/uploads/".length)}`
    : storedUrl;

export const createPublicListingService = ({ db }: { db: Db }) => {
  const filters = (query: PublicPropertyQuery) =>
    and(
      eq(properties.isActive, true),
      query.country ? eq(properties.country, query.country) : undefined,
      query.county ? eq(properties.county, query.county) : undefined,
      query.town ? eq(properties.town, query.town) : undefined,
    );

  return {
    list(query: PublicPropertyQuery) {
      const where = filters(query);
      const rows = db
        .select({
          name: properties.name,
          slug: properties.slug,
          description: properties.description,
          country: properties.country,
          county: properties.county,
          town: properties.town,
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
        .where(where)
        .orderBy(asc(properties.name), asc(properties.id))
        .limit(query.limit)
        .offset(query.offset)
        .all();
      const total = db
        .select({ count: count() })
        .from(properties)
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
          county: properties.county,
          town: properties.town,
          checkInTime: properties.checkInTime,
          checkOutTime: properties.checkOutTime,
        })
        .from(properties)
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
