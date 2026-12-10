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

  const foreignKeysEnabled =
    Number(
      (
        client.query("PRAGMA foreign_keys").get() as
          { foreign_keys?: number } | undefined
      )?.foreign_keys ?? 0,
    ) === 1;
  client.run("PRAGMA busy_timeout = 5000");

  // `drizzle-kit push` can apply a schema change without adding its migration
  // to this runner's ledger. On the next startup, an equivalent generated
  // `ALTER TABLE ... ADD` is already satisfied. Skip only that exact case;
  // all other SQL errors must still fail the migration.
  const runStatement = (statement: string) => {
    const uncommented = stripLeadingSqlComments(statement);
    const addColumn = uncommented.match(
      /^ALTER\s+TABLE\s+(?:"((?:[^"]|"")+)"|`((?:[^`]|``)+)`|\[([^\]]+)\]|([\w]+))\s+ADD(?:\s+COLUMN)?\s+(?:"((?:[^"]|"")+)"|`((?:[^`]|``)+)`|\[([^\]]+)\]|([\w]+))\s+(.+)$/i,
    );
    if (addColumn) {
      const tableName = (
        addColumn[1] ??
        addColumn[2] ??
        addColumn[3] ??
        addColumn[4] ??
        ""
      )
        .replace(/""/g, '"')
        .replace(/``/g, "`");
      const columnName = (
        addColumn[5] ??
        addColumn[6] ??
        addColumn[7] ??
        addColumn[8] ??
        ""
      )
        .replace(/""/g, '"')
        .replace(/``/g, "`");
      const definition = addColumn[9]?.trim() ?? "";
      const quotedTable = tableName.replace(/"/g, '""');
      const columns = client
        .query(`PRAGMA table_info("${quotedTable}")`)
        .all() as Array<{
        name: string;
        type: string;
        notnull: number;
        dflt_value: string | null;
      }>;
      const existing = columns.find(
        (column) => column.name.toLowerCase() === columnName.toLowerCase(),
      );
      if (existing) {
        const rawExpectedType = definition.split(/[\s(]/, 1)[0] ?? "";
        const expectedType = rawExpectedType
          ? sqliteAffinity(rawExpectedType)
          : null;
        const actualType = existing.type ? sqliteAffinity(existing.type) : null;
        if (expectedType && actualType && actualType !== expectedType) {
          throw new Error(
            `Cannot skip migration: ${tableName}.${columnName} exists with ${actualType} affinity, expected ${expectedType}.`,
          );
        }
        console.warn(
          `[migrations] Skipping already-present column ${tableName}.${columnName}; verify schema drift manually.`,
        );
        return;
      }
    }
    client.run(statement);
  };
  client.run("PRAGMA foreign_keys = OFF");
  try {
    client.run(`CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
      id INTEGER PRIMARY KEY,
      hash text NOT NULL,
      created_at numeric,
      name text,
      applied_at TEXT
    )`);
    const migrationColumns = new Set(
      (
        client.query("PRAGMA table_info(__drizzle_migrations)").all() as Array<{
          name: string;
        }>
      ).map((column) => column.name),
    );
    if (!migrationColumns.has("name")) {
      client.run('ALTER TABLE "__drizzle_migrations" ADD COLUMN "name" text');
    }
    if (!migrationColumns.has("applied_at")) {
      client.run(
        'ALTER TABLE "__drizzle_migrations" ADD COLUMN "applied_at" text',
      );
    }
    const folders = readdirSync(folder)
      .filter((name) => existsSync(join(folder, name, "migration.sql")))
      .sort((a, b) => {
        const aTime = migrationTimestamp(a);
        const bTime = migrationTimestamp(b);
        if (aTime !== null && bTime !== null)
          return aTime - bTime || a.localeCompare(b);
        if (aTime !== null) return -1;
        if (bTime !== null) return 1;
        return a.localeCompare(b);
      });
    const folderMillis = new Map<number, string>();
    for (const name of folders) {
      const timestamp = migrationTimestamp(name);
      if (timestamp !== null) folderMillis.set(timestamp, name);
    }
    const legacyRows = client
      .query(
        "SELECT id, created_at FROM __drizzle_migrations WHERE name IS NULL",
      )
      .all() as Array<{ id: number; created_at: number | null }>;
    for (const row of legacyRows) {
      if (row.created_at === null) continue;
      const raw = Number(row.created_at);
      const name = folderMillis.get(raw) ?? folderMillis.get(raw * 1000);
      if (!name) continue;
      client
        .query("UPDATE __drizzle_migrations SET name = ? WHERE id = ?")
        .run(name, row.id);
    }
    const applied = new Set(
      (
        client
          .query("SELECT name FROM __drizzle_migrations WHERE name IS NOT NULL")
          .all() as Array<{ name: string }>
      ).map((row) => row.name),
    );
    client.run("BEGIN IMMEDIATE");
    try {
      for (const name of folders) {
        if (applied.has(name)) continue;
        const file = join(folder, name, "migration.sql");
        const sql = readFileSync(file, "utf8");
        for (const statement of sql.split("--> statement-breakpoint")) {
          const trimmed = statement.trim();
          if (trimmed) runStatement(trimmed);
        }
        client
          .query(
            "INSERT INTO __drizzle_migrations (hash, created_at, name, applied_at) VALUES (?, ?, ?, ?)",
          )
          .run(
            `${name}:${sql.length}`,
            migrationTimestamp(name),
            name,
            new Date().toISOString(),
          );
      }
      const violations = client.query("PRAGMA foreign_key_check").all();
      if (violations.length > 0) {
        throw new Error(
          `Database migrations would leave ${violations.length} foreign-key violation(s).`,
        );
      }
      client.run("COMMIT");
    } catch (error) {
      try {
        client.run("ROLLBACK");
      } catch {
        // BEGIN IMMEDIATE may have failed before a transaction was opened.
      }
      throw error;
    }
  } finally {
    client.run(`PRAGMA foreign_keys = ${foreignKeysEnabled ? "ON" : "OFF"}`);
  }
  const violations = client.query("PRAGMA foreign_key_check").all();
  if (violations.length > 0) {
    throw new Error(
      `Database migrations left ${violations.length} foreign-key violation(s).`,
    );
  }
}

function migrationTimestamp(name: string): number | null {
  const match = name.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const millis = Date.UTC(
    +year!,
    +month! - 1,
    +day!,
    +hour!,
    +minute!,
    +second!,
  );
  return Number.isFinite(millis) ? millis : null;
}

function stripLeadingSqlComments(sql: string): string {
  let rest = sql.trimStart();
  while (rest.startsWith("--") || rest.startsWith("/*")) {
    if (rest.startsWith("--")) {
      const newline = rest.indexOf("\n");
      if (newline < 0) return "";
      rest = rest.slice(newline + 1).trimStart();
      continue;
    }
    const close = rest.indexOf("*/", 2);
    if (close < 0) return "";
    rest = rest.slice(close + 2).trimStart();
  }
  return rest;
}

function sqliteAffinity(declaredType: string): string {
  const type = declaredType.toUpperCase();
  if (type.includes("INT")) return "INTEGER";
  if (["CHAR", "CLOB", "TEXT"].some((part) => type.includes(part)))
    return "TEXT";
  if (!type || type.includes("BLOB")) return "BLOB";
  if (["REAL", "FLOA", "DOUB"].some((part) => type.includes(part)))
    return "REAL";
  return "NUMERIC";
}
