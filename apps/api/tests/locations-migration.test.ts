import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { runMigrations } from "../src/db/migrate";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "drizzle");

function applyMigrationsBeforeLocations(sqlite: Database) {
  const dirs = readdirSync(MIGRATIONS_DIR)
    .filter(
      (d) => !d.endsWith(".json") && !d.includes("add_counties_and_towns"),
    )
    .sort();
  sqlite.run("PRAGMA foreign_keys = OFF");
  sqlite.run(`CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
    id INTEGER PRIMARY KEY,
    hash text NOT NULL,
    created_at numeric,
    name text,
    applied_at TEXT
  )`);
  for (const dir of dirs) {
    const sql = readFileSync(
      join(MIGRATIONS_DIR, dir, "migration.sql"),
      "utf8",
    );
    for (const statement of sql.split("--> statement-breakpoint")) {
      const trimmed = statement.trim();
      if (trimmed) sqlite.run(trimmed);
    }
    sqlite
      .query(
        "INSERT INTO __drizzle_migrations (hash, created_at, name, applied_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        `${dir}:${sql.length}`,
        Number(dir.slice(0, 14)) || null,
        dir,
        new Date().toISOString(),
      );
  }
  sqlite.run("PRAGMA foreign_keys = ON");
}

describe("locations migration", () => {
  it("smoothly transitions existing properties with county and town text to foreign keys", () => {
    const sqlite = new Database(":memory:");
    applyMigrationsBeforeLocations(sqlite);

    sqlite.run(
      `INSERT INTO properties (name, slug, county, town, check_in_time, check_out_time)
       VALUES
         ('Safari Haven', 'safari-haven', 'Nairobi', 'Karen', '14:00', '10:00'),
         ('Westlands Suites', 'westlands-suites', 'Nairobi', 'Westlands', '14:00', '10:00'),
         ('Coast Villa', 'coast-villa', 'Mombasa', 'Nyali', '14:00', '10:00')`,
    );

    runMigrations(sqlite, MIGRATIONS_DIR);

    const counties = sqlite
      .query("SELECT id, name, slug FROM counties ORDER BY name")
      .all() as Array<{ id: number; name: string; slug: string }>;
    expect(counties.map((c) => c.slug)).toEqual(["mombasa", "nairobi"]);

    const towns = sqlite
      .query("SELECT id, county_id, name, slug FROM towns ORDER BY name")
      .all() as Array<{
      id: number;
      county_id: number;
      name: string;
      slug: string;
    }>;
    expect(towns.map((t) => t.slug)).toEqual(["karen", "nyali", "westlands"]);

    const props = sqlite
      .query(
        `SELECT p.slug, c.name AS county, t.name AS town
         FROM properties p
         JOIN counties c ON c.id = p.county_id
         JOIN towns t ON t.id = p.town_id
         ORDER BY p.slug`,
      )
      .all() as Array<{ slug: string; county: string; town: string }>;
    expect(props).toEqual([
      { slug: "coast-villa", county: "Mombasa", town: "Nyali" },
      { slug: "safari-haven", county: "Nairobi", town: "Karen" },
      { slug: "westlands-suites", county: "Nairobi", town: "Westlands" },
    ]);

    sqlite.close();
  });
});
