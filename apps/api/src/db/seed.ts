// src/db/seed.ts
import { and, eq } from "drizzle-orm";
import { createAuth } from "../auth";
import { createDb } from "./index";
import { env } from "../env";
import {
  counties,
  properties,
  propertyStaff,
  roomTypes,
  rooms,
  paymentOptions,
  towns,
} from "./schema";
import { user, account } from "./schema/auth";

export async function seed(db = createDb(env.DB_FILE_NAME)) {
  const auth = createAuth(db, env);
  const authCtx = await auth.$context;

  // 1. Admin user & Manager/Staff user
  const adminEmail = "admin@neoams.com";
  let admin = db.select().from(user).where(eq(user.email, adminEmail)).get();

  if (!admin) {
    const adminId = "admin_seed_01";
    const hashedPassword = await authCtx.password.hash("Admin1234#");

    db.insert(user)
      .values({
        id: adminId,
        name: "NeoAMS Admin",
        email: adminEmail,
        emailVerified: true,
        role: "admin",
      })
      .run();

    db.insert(account)
      .values({
        id: "acc_admin_seed_01",
        accountId: adminId,
        providerId: "credential",
        userId: adminId,
        password: hashedPassword,
      })
      .run();

    admin = db.select().from(user).where(eq(user.email, adminEmail)).get()!;
  }

  const managerEmail = "manager@safarihaven.co.ke";
  let manager = db
    .select()
    .from(user)
    .where(eq(user.email, managerEmail))
    .get();

  if (!manager) {
    const managerId = "mgr_seed_01";
    const hashedPassword = await authCtx.password.hash("Manager1234#");

    db.insert(user)
      .values({
        id: managerId,
        name: "Jane Mwangi",
        email: managerEmail,
        emailVerified: true,
        role: "user",
      })
      .run();

    db.insert(account)
      .values({
        id: "acc_mgr_seed_01",
        accountId: managerId,
        providerId: "credential",
        userId: managerId,
        password: hashedPassword,
      })
      .run();

    manager = db.select().from(user).where(eq(user.email, managerEmail)).get()!;
  }

  // 2. Locations (Counties & Towns)
  const seedLocations = [
    {
      name: "Nairobi",
      slug: "nairobi",
      description: "Kenya's capital city and major hospitality hub.",
      towns: [
        {
          name: "Karen",
          slug: "karen",
          description:
            "Leafy suburb known for serene gardens and boutique stays.",
        },
        {
          name: "Westlands",
          slug: "westlands",
          description: "Vibrant commercial and dining district.",
        },
        {
          name: "Kilimani",
          slug: "kilimani",
          description: "Central residential and business neighborhood.",
        },
      ],
    },
    {
      name: "Mombasa",
      slug: "mombasa",
      description: "Coastal county with beaches and historic Swahili heritage.",
      towns: [
        {
          name: "Nyali",
          slug: "nyali",
          description: "Upscale coastal suburb north of Mombasa Island.",
        },
        {
          name: "Bamburi",
          slug: "bamburi",
          description: "Popular beachfront resort area.",
        },
      ],
    },
    {
      name: "Nakuru",
      slug: "nakuru",
      description: "Rift Valley county famed for lakes and national parks.",
      towns: [
        {
          name: "Naivasha",
          slug: "naivasha",
          description: "Scenic lakeside town popular for weekend retreats.",
        },
      ],
    },
  ];

  const countyBySlug = new Map<string, { id: number; name: string }>();
  const townBySlug = new Map<string, { id: number; countyId: number }>();

  for (const c of seedLocations) {
    let county = db
      .select()
      .from(counties)
      .where(eq(counties.slug, c.slug))
      .get();
    if (!county) {
      county = db
        .insert(counties)
        .values({
          name: c.name,
          slug: c.slug,
          description: c.description,
        })
        .returning()
        .get();
    }
    countyBySlug.set(c.slug, { id: county.id, name: county.name });

    for (const t of c.towns) {
      let town = db
        .select()
        .from(towns)
        .where(
          and(
            eq(towns.countyId, county.id),
            eq(towns.slug, t.slug),
            eq(towns.name, t.name),
          ),
        )
        .get();
      if (!town) {
        // Town slugs are globally unique, so keep suffixing until the
        // candidate is free or is exactly the town being seeded.
        let targetSlug = t.slug;
        let suffix = 1;
        for (;;) {
          const owner = db
            .select({ countyId: towns.countyId, name: towns.name })
            .from(towns)
            .where(eq(towns.slug, targetSlug))
            .get();
          if (!owner) break;
          if (owner.countyId === county.id && owner.name === t.name) break;
          targetSlug = `${t.slug}-${c.slug}${suffix > 1 ? `-${suffix}` : ""}`;
          suffix += 1;
        }
        town =
          db
            .select()
            .from(towns)
            .where(
              and(eq(towns.countyId, county.id), eq(towns.slug, targetSlug)),
            )
            .get() ??
          db
            .insert(towns)
            .values({
              countyId: county.id,
              name: t.name,
              slug: targetSlug,
              description: t.description,
            })
            .returning()
            .get();
      }
      townBySlug.set(t.slug, { id: town.id, countyId: town.countyId });
    }
  }

  const nairobi = countyBySlug.get("nairobi")!;
  const karen = townBySlug.get("karen")!;

  // 3. Property
  const propertySlug = "safari-haven-residence";
  let property = db
    .select()
    .from(properties)
    .where(eq(properties.slug, propertySlug))
    .get();

  if (!property) {
    property = db
      .insert(properties)
      .values({
        name: "Safari Haven Residence",
        slug: propertySlug,
        description:
          "Serene bed & breakfast nestled in leafy Karen, offering tranquil garden views and curated hospitality.",
        country: "kenya",
        countyId: nairobi.id,
        townId: karen.id,
        address: "123 Dagoretti Road, Karen",
        phone: "+254712345678",
        email: "reservations@safarihaven.co.ke",
        latitude: -1.3194,
        longitude: 36.7065,
        isActive: true,
        checkInTime: "19:00",
        checkOutTime: "10:00",
        depositPercent: 30,
      })
      .returning()
      .get();
  }

  // 3. Property Staff assignments
  const existingAdminStaff = db
    .select()
    .from(propertyStaff)
    .where(eq(propertyStaff.userId, admin.id))
    .get();
  if (!existingAdminStaff) {
    db.insert(propertyStaff)
      .values({
        propertyId: property.id,
        userId: admin.id,
        role: "owner",
      })
      .run();
  }

  const existingManagerStaff = db
    .select()
    .from(propertyStaff)
    .where(eq(propertyStaff.userId, manager.id))
    .get();
  if (!existingManagerStaff) {
    db.insert(propertyStaff)
      .values({
        propertyId: property.id,
        userId: manager.id,
        role: "manager",
      })
      .run();
  }

  // 4. Room Types
  const deluxeSlug = "deluxe-king-suite";
  let deluxeType = db
    .select()
    .from(roomTypes)
    .where(eq(roomTypes.slug, deluxeSlug))
    .get();

  if (!deluxeType) {
    deluxeType = db
      .insert(roomTypes)
      .values({
        propertyId: property.id,
        name: "Deluxe King Suite",
        slug: deluxeSlug,
        description:
          "Spacious master suite featuring a plush king-size bed and garden patio.",
        pricePerNightCents: 850000, // 8,500 KES
        pricePerHourCents: 150000, // 1,500 KES
        maxOccupancy: 2,
        bedConfiguration: "1 King Bed",
        isActive: true,
      })
      .returning()
      .get();
  }

  const standardSlug = "standard-queen-room";
  let standardType = db
    .select()
    .from(roomTypes)
    .where(eq(roomTypes.slug, standardSlug))
    .get();

  if (!standardType) {
    standardType = db
      .insert(roomTypes)
      .values({
        propertyId: property.id,
        name: "Standard Queen Room",
        slug: standardSlug,
        description:
          "Cozy queen room with dedicated workspace and en-suite rainfall shower.",
        pricePerNightCents: 550000, // 5,500 KES
        pricePerHourCents: 100000, // 1,000 KES
        maxOccupancy: 2,
        bedConfiguration: "1 Queen Bed",
        isActive: true,
      })
      .returning()
      .get();
  }

  // 5. Rooms
  const seedRooms = [
    {
      roomNumber: "101",
      floor: "Ground Floor",
      roomTypeId: deluxeType.id,
      description: "Corner deluxe suite with private terrace",
    },
    {
      roomNumber: "102",
      floor: "Ground Floor",
      roomTypeId: deluxeType.id,
      description: "Deluxe suite facing central fountain",
    },
    {
      roomNumber: "201",
      floor: "First Floor",
      roomTypeId: standardType.id,
      description: "Standard queen room with balcony",
    },
    {
      roomNumber: "202",
      floor: "First Floor",
      roomTypeId: standardType.id,
      description: "Standard queen room with garden view",
    },
  ];

  for (const r of seedRooms) {
    const exists = db
      .select({ id: rooms.id })
      .from(rooms)
      .where(eq(rooms.roomNumber, r.roomNumber))
      .get();
    if (!exists) {
      db.insert(rooms)
        .values({
          propertyId: property.id,
          roomTypeId: r.roomTypeId,
          roomNumber: r.roomNumber,
          floor: r.floor,
          description: r.description,
          status: "available",
          isActive: true,
        })
        .run();
    }
  }

  // 6. Payment Options
  const existingPaymentOption = db
    .select({ id: paymentOptions.id })
    .from(paymentOptions)
    .where(eq(paymentOptions.propertyId, property.id))
    .get();

  if (!existingPaymentOption) {
    db.insert(paymentOptions)
      .values({
        propertyId: property.id,
        kind: "mpesa_till",
        label: "Safari Haven Buy Goods Till",
        accountNumber: "5428901",
        accountName: "Safari Haven Residence",
        instructions:
          "Go to M-PESA > Lipa na M-PESA > Buy Goods and Services. Enter Till Number 5428901 and use your booking reference code.",
        sortOrder: 1,
        isActive: true,
      })
      .run();

    db.insert(paymentOptions)
      .values({
        propertyId: property.id,
        kind: "mpesa_paybill",
        label: "Safari Haven Paybill",
        accountNumber: "247247",
        accountName: "Safari Haven Acc",
        instructions:
          "Go to M-PESA > Lipa na M-PESA > Paybill 247247. Enter Account number matching your booking reference code.",
        sortOrder: 2,
        isActive: true,
      })
      .run();
  }

  return {
    admin,
    manager,
    property,
    roomTypes: [deluxeType, standardType],
  };
}

// Execute if run directly from CLI: `bun src/db/seed.ts`
if (import.meta.main) {
  console.log("Seeding NeoAMS database...");
  await seed();
  console.log("Seeding complete!");
}
