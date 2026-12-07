import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { timestamps } from "./helpers";

// Global reference data shared across property countries by design; each
// property keeps its own `country` value.
export const counties = sqliteTable("counties", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  image: text("image"),
  description: text("description"),
  ...timestamps(),
});

export const towns = sqliteTable(
  "towns",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    countyId: integer("county_id")
      .notNull()
      .references(() => counties.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    image: text("image"),
    description: text("description"),
    ...timestamps(),
  },
  (t) => [index("towns_county_idx").on(t.countyId)],
);
