import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { runMigrations } from "../src/db/migrate";

const migrationsDir = join(import.meta.dir, "..", "drizzle");

const runMigration = (db: Database, file: string) => {
  const contents = readFileSync(file, "utf8");
  for (const statement of contents.split("--> statement-breakpoint")) {
    const trimmed = statement.trim();
    if (trimmed) db.run(trimmed);
  }
};

describe("property tenancy data migration", () => {
  let db: Database;

  beforeAll(() => {
    db = new Database(":memory:");
    db.run("PRAGMA foreign_keys = ON");

    const directories = readdirSync(migrationsDir)
      .filter((name) => !name.endsWith(".json"))
      .sort();
    runMigration(db, join(migrationsDir, directories[0]!, "migration.sql"));
    db.run(`CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
      id INTEGER PRIMARY KEY,
      hash text NOT NULL,
      created_at numeric,
      name text,
      applied_at TEXT
    )`);
    db.query(
      "INSERT INTO __drizzle_migrations (hash, created_at, name, applied_at) VALUES (?, ?, ?, ?)",
    ).run(
      "legacy-first-migration",
      null,
      directories[0]!,
      new Date().toISOString(),
    );

    for (const [name, slug] of [
      ["Alpha Lodge", "alpha-lodge"],
      ["Beta Suites", "beta-suites"],
    ] as const) {
      db.query(
        `INSERT INTO properties (name, slug, county, town, check_in_time, check_out_time)
         VALUES (?, ?, 'Nairobi', 'Nairobi', '14:00', '10:00')`,
      ).run(name, slug);
    }

    db.query(
      `INSERT INTO room_types (property_id, name, slug, price_per_night_cents)
       VALUES (1, 'Standard', 'standard', 10000), (2, 'Standard', 'standard', 10000)`,
    ).run();
    db.query(
      `INSERT INTO rooms (property_id, room_type_id, room_number)
       VALUES (1, 1, '101'), (2, 2, '101')`,
    ).run();
    db.query(
      `INSERT INTO property_images (property_id, image_url)
       VALUES (1, '/uploads/legacy-shared.png')`,
    ).run();
    db.query(
      `INSERT INTO room_type_images (room_type_id, image_url)
       VALUES (2, '/uploads/legacy-shared.png')`,
    ).run();
    db.query(
      `INSERT INTO guests (first_name, last_name, phone, id_type, id_number)
       VALUES ('Shared', 'Guest', '+254700000001', 'national_id', 'ID-1')`,
    ).run();
    db.query(
      `INSERT INTO user (id, name, email, email_verified, role)
       VALUES ('legacy-user', 'Legacy User', 'legacy@example.com', 1, 'user')`,
    ).run();
    db.query(
      `INSERT INTO guests (
         user_id, first_name, middle_name, last_name, email, phone,
         country, nationality, id_type, id_number, gender, address, notes
       ) VALUES (
         'legacy-user', 'Legacy', 'M', 'User', 'legacy@example.com', '+254700000002',
         'Kenya', 'Kenyan', 'passport', 'PRIVATE-DOC', 'female', 'Private address', 'Staff-only note'
       )`,
    ).run();
    db.query(
      `INSERT INTO bookings (
         guest_id, room_id, booking_reference_code, status, total_cost_cents,
         deposit_required_cents, check_in_date, check_out_date
       ) VALUES
         (1, 1, 'LEGACY-A', 'confirmed', 10000, 0, 1800000000000, 1800086400000),
         (1, 2, 'LEGACY-B', 'confirmed', 10000, 0, 1800000000000, 1800086400000)`,
    ).run();
    db.query(
      `INSERT INTO bookings (
         guest_id, room_id, booking_reference_code, status, total_cost_cents,
         deposit_required_cents, check_in_date, check_out_date
       ) VALUES
         (2, 1, 'LEGACY-USER-A', 'confirmed', 10000, 0, 1800000000000, 1800086400000)`,
    ).run();
    db.query(
      `INSERT INTO audit_logs (action, entity, entity_id)
       VALUES ('booking.create', 'booking', '1')`,
    ).run();

    db.query(
      `INSERT INTO amenities (name, icon) VALUES ('WiFi', 'wifi')`,
    ).run();
    db.query(
      `INSERT INTO property_amenities (property_id, amenity_id)
       VALUES (1, 1), (2, 1)`,
    ).run();
    db.query(
      `INSERT INTO room_type_amenities (room_type_id, amenity_id)
       VALUES (1, 1), (2, 1)`,
    ).run();

    db.query(
      `INSERT INTO expense_categories (name) VALUES ('Utilities')`,
    ).run();
    db.query(
      `INSERT INTO expenses (property_id, category_id, description, amount_cents, expense_date)
       VALUES (1, 1, 'Power', 1000, '2026-01-01'), (2, 1, 'Water', 2000, '2026-01-01')`,
    ).run();

    runMigrations(db, migrationsDir);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  afterAll(() => {
    db.close();
  });

  it("duplicates legacy guests and reassigns bookings to their property", () => {
    const rows = db
      .query(
        `SELECT rooms.property_id AS property_id, guests.property_id AS guest_property_id,
                guests.id_type AS id_type, guests.id_number AS id_number
         FROM bookings
         INNER JOIN rooms ON rooms.id = bookings.room_id
         INNER JOIN guests ON guests.id = bookings.guest_id
         WHERE guests.id_number = 'ID-1'
         ORDER BY rooms.property_id`,
      )
      .all() as Array<Record<string, unknown>>;
    expect(rows).toEqual([
      {
        property_id: 1,
        guest_property_id: 1,
        id_type: "national_id",
        id_number: "ID-1",
      },
      {
        property_id: 2,
        guest_property_id: 2,
        id_type: "national_id",
        id_number: "ID-1",
      },
    ]);
  });

  it("preserves an unscoped personal profile and excludes staff-only identity fields", () => {
    const rows = db
      .query(
        `SELECT user_id, property_id, first_name, last_name,
                id_type, id_number, notes
         FROM guests
         WHERE user_id = 'legacy-user'`,
      )
      .all() as Array<Record<string, unknown>>;
    expect(rows).toEqual([
      {
        user_id: "legacy-user",
        property_id: null,
        first_name: "Legacy",
        last_name: "User",
        id_type: null,
        id_number: null,
        notes: null,
      },
    ]);
  });

  it("duplicates shared amenities and expense categories per property", () => {
    const amenityRows = db
      .query(
        `SELECT property_amenities.property_id, amenities.property_id AS amenity_property_id
         FROM property_amenities
         INNER JOIN amenities ON amenities.id = property_amenities.amenity_id
         ORDER BY property_amenities.property_id`,
      )
      .all() as Array<Record<string, unknown>>;
    expect(amenityRows).toEqual([
      { property_id: 1, amenity_property_id: 1 },
      { property_id: 2, amenity_property_id: 2 },
    ]);

    const roomTypeAmenityRows = db
      .query(
        `SELECT room_types.property_id, amenities.property_id AS amenity_property_id
         FROM room_type_amenities
         INNER JOIN room_types ON room_types.id = room_type_amenities.room_type_id
         INNER JOIN amenities ON amenities.id = room_type_amenities.amenity_id
         ORDER BY room_types.property_id`,
      )
      .all() as Array<Record<string, unknown>>;
    expect(roomTypeAmenityRows).toEqual([
      { property_id: 1, amenity_property_id: 1 },
      { property_id: 2, amenity_property_id: 2 },
    ]);

    const categoryRows = db
      .query(
        `SELECT expenses.property_id, expense_categories.property_id AS category_property_id
         FROM expenses
         INNER JOIN expense_categories ON expense_categories.id = expenses.category_id
         ORDER BY expenses.property_id`,
      )
      .all() as Array<Record<string, unknown>>;
    expect(categoryRows).toEqual([
      { property_id: 1, category_property_id: 1 },
      { property_id: 2, category_property_id: 2 },
    ]);
  });

  it("assigns historical booking audit records to the correct property", () => {
    const row = db
      .query(`SELECT property_id FROM audit_logs WHERE entity = 'booking'`)
      .get() as { property_id: number | null };
    expect(row.property_id).toBe(1);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("backfills existing image ownership for property and room-type images", () => {
    const rows = db
      .query(
        `SELECT property_id, filename
         FROM property_uploads
         WHERE filename = 'legacy-shared.png'
         ORDER BY property_id`,
      )
      .all() as Array<Record<string, unknown>>;
    expect(rows).toEqual([
      { property_id: 1, filename: "legacy-shared.png" },
      { property_id: 2, filename: "legacy-shared.png" },
    ]);
  });
});
