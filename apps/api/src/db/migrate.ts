// src/db/migrate.ts
// Applies the pending migrations before the server accepts a request.
// A fresh install therefore has its schema, without a separate step.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Database } from "bun:sqlite";
import type { Db } from "./index";

/**
 * Where the migration folders live.
 * `import.meta.dir` is `src/db`, so the default is `<app>/drizzle`.
 * It can be overridden for unusual layouts.
 */
export function migrationsFolder(): string {
  const fromEnv = process.env.MIGRATIONS_FOLDER;
  if (fromEnv) return resolve(fromEnv);
  const beside = join(dirname(import.meta.dir), "..", "drizzle");
  if (existsSync(beside)) return beside;
  const fromCwd = join(process.cwd(), "drizzle");
  if (existsSync(fromCwd)) return fromCwd;
  return beside;
}

/**
 * Bring the database up to date. Safe to call on every start: migrations
 * that have already run are skipped.
 */
export function runMigrations(
  db: Db | Database,
  folder = migrationsFolder(),
): void {
  if (!existsSync(folder)) {
    throw new Error(
      `The migrations folder is missing (looked in ${folder}). The API cannot start without its schema.`,
    );
  }
  const client =
    "$client" in db ? (db as Db).$client : (db as unknown as Database);
  client.run("PRAGMA foreign_keys = OFF");
  try {
    client.run(`CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
      id INTEGER PRIMARY KEY,
      hash text NOT NULL,
      created_at numeric,
      name text,
      applied_at TEXT
    )`);
    const applied = new Set(
      (
        client
          .query("SELECT name FROM __drizzle_migrations WHERE name IS NOT NULL")
          .all() as Array<{ name: string }>
      ).map((row) => row.name),
    );
    const folders = readdirSync(folder)
      .filter((name) => existsSync(join(folder, name, "migration.sql")))
      .sort();
    client.run("BEGIN");
    try {
      for (const name of folders) {
        if (applied.has(name)) continue;
        const file = join(folder, name, "migration.sql");
        const sql = readFileSync(file, "utf8");
        for (const statement of sql.split("--> statement-breakpoint")) {
          const trimmed = statement.trim();
          if (trimmed) client.run(trimmed);
        }
        client
          .query(
            "INSERT INTO __drizzle_migrations (hash, created_at, name, applied_at) VALUES (?, ?, ?, ?)",
          )
          .run(
            `${name}:${sql.length}`,
            Number(name.slice(0, 14)) || null,
            name,
            new Date().toISOString(),
          );
      }
      client.run("COMMIT");
    } catch (error) {
      client.run("ROLLBACK");
      throw error;
    }
  } finally {
    client.run("PRAGMA foreign_keys = ON");
  }
  const violations = client.query("PRAGMA foreign_key_check").all();
  if (violations.length > 0) {
    throw new Error(
      `Database migrations left ${violations.length} foreign-key violation(s).`,
    );
  }
}
