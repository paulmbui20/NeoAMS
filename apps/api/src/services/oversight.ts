// src/services/oversight.ts
// The audit trail. Read-only, filtered, paginated.
import { and, desc, eq, gte, like, lte, or, sql } from "drizzle-orm";
import type { Db } from "../db";
import { auditLogs, user } from "../db/schema";

export const createOversightService = ({ db }: { db: Db }) => {
  const list = (filter: {
    propertyId?: number;
    entity?: string;
    entityId?: string;
    userId?: string;
    actor?: string;
    from?: Date;
    to?: Date;
    limit: number;
    offset: number;
  }) => {
    const filters = [];
    if (filter.propertyId !== undefined)
      filters.push(eq(auditLogs.propertyId, filter.propertyId));
    if (filter.entity) filters.push(eq(auditLogs.entity, filter.entity));
    if (filter.entityId) filters.push(eq(auditLogs.entityId, filter.entityId));
    if (filter.userId) filters.push(eq(auditLogs.userId, filter.userId));
    const actor = filter.actor?.replace(/[%_\\]/g, "").trim();
    if (actor) {
      const actorFilter = or(
        like(user.name, `%${actor}%`),
        like(user.email, `%${actor}%`),
        like(auditLogs.userId, `%${actor}%`),
      );
      if (actorFilter) filters.push(actorFilter);
    }
    if (filter.from) filters.push(gte(auditLogs.createdAt, filter.from));
    if (filter.to) filters.push(lte(auditLogs.createdAt, filter.to));
    const where = filters.length ? and(...filters) : undefined;

    const rows = db
      .select({
        id: auditLogs.id,
        userId: auditLogs.userId,
        actorName: user.name,
        actorEmail: user.email,
        action: auditLogs.action,
        entity: auditLogs.entity,
        entityId: auditLogs.entityId,
        oldValues: auditLogs.oldValues,
        newValues: auditLogs.newValues,
        ipAddress: auditLogs.ipAddress,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(user, eq(user.id, auditLogs.userId))
      .where(where)
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(filter.limit)
      .offset(filter.offset)
      .all()
      .map((r) => ({
        ...r,
        oldValues: r.oldValues ? safeJson(r.oldValues) : null,
        newValues: r.newValues ? safeJson(r.newValues) : null,
      }));

    const total =
      db
        .select({ c: sql<number>`count(*)` })
        .from(auditLogs)
        .leftJoin(user, eq(user.id, auditLogs.userId))
        .where(where)
        .get()?.c ?? 0;

    return {
      data: rows,
      meta: { total, limit: filter.limit, offset: filter.offset },
    };
  };

  const safeJson = (raw: string): unknown => {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  };

  return { list };
};

export type OversightService = ReturnType<typeof createOversightService>;
