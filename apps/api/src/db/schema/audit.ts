import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { createdAt } from "./helpers";
import { properties } from "./properties";

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    propertyId: integer("property_id").references(() => properties.id, {
      onDelete: "set null",
    }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"), // text: some ids (user) are strings
    oldValues: text("old_values"), // JSON
    newValues: text("new_values"), // JSON
    ipAddress: text("ip_address"),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_logs_property_idx").on(t.propertyId),
    index("audit_logs_user_idx").on(t.userId),
    index("audit_logs_entity_idx").on(t.entity, t.entityId),
  ],
);
