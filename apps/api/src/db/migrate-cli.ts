import { createDb } from "./index";
import { env } from "../env";
import { migrationsFolder, runMigrations } from "./migrate";

const db = createDb(env.DB_FILE_NAME);
try {
  runMigrations(db, migrationsFolder());
  console.log(`Migrations applied to ${env.DB_FILE_NAME}`);
} finally {
  db.$client.close();
}
