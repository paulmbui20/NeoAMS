// src/services/finance.ts
// Expenses, expense categories and the reports the dashboard shows.
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { ConflictError, NotFoundError, ValidationError } from "../core/errors";
import type { Db } from "../db";
import {
  bookings,
  expenseCategories,
  expenses,
  payments,
  rooms,
} from "../db/schema";

export const createFinanceService = ({ db }: { db: Db }) => {
  /* ------------------------------------------------------ expense categories */

  const listCategories = (propertyId: number) =>
    db
      .select()
      .from(expenseCategories)
      .where(eq(expenseCategories.propertyId, propertyId))
      .orderBy(expenseCategories.name)
      .all();

  const createCategory = (
    propertyId: number,
    input: { name: string; description?: string },
  ) => {
    const existing = db
      .select()
      .from(expenseCategories)
      .where(
        and(
          eq(expenseCategories.propertyId, propertyId),
          eq(expenseCategories.name, input.name),
        ),
      )
      .get();
    if (existing) {
      throw new ConflictError(
        "CATEGORY_EXISTS",
        "That expense category already exists",
      );
    }
    return db
      .insert(expenseCategories)
      .values({ ...input, propertyId })
      .returning()
      .get();
  };

  const getCategory = (propertyId: number, id: number) => {
    const row = db
      .select()
      .from(expenseCategories)
      .where(
        and(
          eq(expenseCategories.id, id),
          eq(expenseCategories.propertyId, propertyId),
        ),
      )
      .get();
    if (!row) throw new NotFoundError("Expense category");
    return row;
  };

  const updateCategory = (
    propertyId: number,
    id: number,
    patch: { name?: string; description?: string | null },
  ) => {
    if (Object.keys(patch).length === 0)
      throw new ValidationError("Nothing to update");
    getCategory(propertyId, id);
    if (patch.name) {
      const duplicate = db
        .select({ id: expenseCategories.id })
        .from(expenseCategories)
        .where(
          and(
            eq(expenseCategories.propertyId, propertyId),
            eq(expenseCategories.name, patch.name),
            sql`${expenseCategories.id} <> ${id}`,
          ),
        )
        .get();
      if (duplicate) {
        throw new ConflictError(
          "CATEGORY_EXISTS",
          "That expense category already exists",
        );
      }
    }
    db.update(expenseCategories)
      .set(patch)
      .where(
        and(
          eq(expenseCategories.id, id),
          eq(expenseCategories.propertyId, propertyId),
        ),
      )
      .run();
    return getCategory(propertyId, id);
  };

  const deleteCategory = (propertyId: number, id: number) => {
    const category = getCategory(propertyId, id);
    const used = db
      .select({
        count: sql<number>`count(*)`,
      })
      .from(expenses)
      .where(
        and(eq(expenses.categoryId, id), eq(expenses.propertyId, propertyId)),
      )
      .get()!.count;
    if (used > 0) {
      throw new ConflictError(
        "CATEGORY_IN_USE",
        "This category is used by existing expenses and cannot be deleted",
      );
    }
    db.delete(expenseCategories)
      .where(
        and(
          eq(expenseCategories.id, id),
          eq(expenseCategories.propertyId, propertyId),
        ),
      )
      .run();
    return { deleted: true, category };
  };

  /* --------------------------------------------------------------- expenses */

  const listExpenses = (
    propertyId: number,
    filter: {
      from?: string;
      to?: string;
      categoryId?: number;
      limit: number;
      offset: number;
    },
  ) => {
    const filters = [eq(expenses.propertyId, propertyId)];
    if (filter.from) filters.push(gte(expenses.expenseDate, filter.from));
    if (filter.to) filters.push(lte(expenses.expenseDate, filter.to));
    if (filter.categoryId)
      filters.push(eq(expenses.categoryId, filter.categoryId));
    const where = and(...filters);

    const rows = db
      .select({
        id: expenses.id,
        categoryId: expenses.categoryId,
        categoryName: expenseCategories.name,
        description: expenses.description,
        amountCents: expenses.amountCents,
        paymentMethod: expenses.paymentMethod,
        reference: expenses.reference,
        expenseDate: expenses.expenseDate,
        notes: expenses.notes,
        recordedBy: expenses.recordedBy,
        createdAt: expenses.createdAt,
      })
      .from(expenses)
      .innerJoin(
        expenseCategories,
        and(
          eq(expenseCategories.id, expenses.categoryId),
          eq(expenseCategories.propertyId, expenses.propertyId),
        ),
      )
      .where(where)
      .orderBy(desc(expenses.expenseDate), desc(expenses.id))
      .limit(filter.limit)
      .offset(filter.offset)
      .all();

    const total =
      db
        .select({ c: sql<number>`count(*)` })
        .from(expenses)
        .where(where)
        .get()?.c ?? 0;

    return {
      data: rows,
      meta: { total, limit: filter.limit, offset: filter.offset },
    };
  };

  const getExpense = (propertyId: number, id: number) => {
    const row = db
      .select()
      .from(expenses)
      .where(and(eq(expenses.id, id), eq(expenses.propertyId, propertyId)))
      .get();
    if (!row) throw new NotFoundError("Expense");
    return row;
  };

  const createExpense = (
    propertyId: number,
    input: {
      categoryId: number;
      description: string;
      amountCents: number;
      paymentMethod?: string;
      reference?: string;
      expenseDate: string;
      notes?: string;
    },
    recordedBy: string | null,
  ) => {
    getCategory(propertyId, input.categoryId);
    return db
      .insert(expenses)
      .values({
        propertyId,
        categoryId: input.categoryId,
        description: input.description,
        amountCents: input.amountCents,
        paymentMethod: (input.paymentMethod ?? null) as never,
        reference: input.reference ?? null,
        expenseDate: input.expenseDate,
        notes: input.notes ?? null,
        recordedBy,
      })
      .returning()
      .get();
  };

  const updateExpense = (
    propertyId: number,
    id: number,
    patch: Partial<Record<string, unknown>>,
  ) => {
    getExpense(propertyId, id);
    if (patch.categoryId !== undefined) {
      getCategory(propertyId, patch.categoryId as number);
    }
    db.update(expenses)
      .set(patch)
      .where(and(eq(expenses.id, id), eq(expenses.propertyId, propertyId)))
      .run();
    return getExpense(propertyId, id);
  };

  /* ---------------------------------------------------------------- reports */

  /** Room ids of a property. Bookings belong to a property through their room. */
  const roomIdsFor = (propertyId: number) =>
    db
      .select({ id: rooms.id })
      .from(rooms)
      .where(eq(rooms.propertyId, propertyId))
      .all()
      .map((r) => r.id);

  /** The calendar day a stay ended, in the property's timezone. */
  const checkoutDay = sql`date(${bookings.checkOutDate} / 1000, 'unixepoch', '+3 hours')`;

  /** Financial totals for a date window. */
  const summary = (propertyId: number, from?: string, to?: string) => {
    const roomIds = roomIdsFor(propertyId);
    const scoped = roomIds.length
      ? inArray(bookings.roomId, roomIds)
      : sql`1 = 0`;

    const bookingFilters = [scoped, eq(bookings.status, "checked_out")];
    if (from) bookingFilters.push(gte(checkoutDay, from) as never);
    if (to) bookingFilters.push(lte(checkoutDay, to) as never);

    const roomRevenue =
      db
        .select({
          total: sql<number>`coalesce(sum(${bookings.totalCostCents}), 0)`,
        })
        .from(bookings)
        .where(and(...bookingFilters))
        .get()?.total ?? 0;

    const expenseFilters = [eq(expenses.propertyId, propertyId)];
    if (from) expenseFilters.push(gte(expenses.expenseDate, from));
    if (to) expenseFilters.push(lte(expenses.expenseDate, to));

    const totalExpenses =
      db
        .select({
          total: sql<number>`coalesce(sum(${expenses.amountCents}), 0)`,
        })
        .from(expenses)
        .where(and(...expenseFilters))
        .get()?.total ?? 0;

    const paymentDay = sql`date(${payments.paymentDate} / 1000, 'unixepoch', '+3 hours')`;
    const paymentFilters = [scoped, eq(payments.status, "succeeded")];
    if (from) paymentFilters.push(gte(paymentDay, from) as never);
    if (to) paymentFilters.push(lte(paymentDay, to) as never);

    const collected =
      db
        .select({
          total: sql<number>`coalesce(sum(case
            when ${payments.type} in ('deposit', 'payment') then ${payments.amountCents}
            when ${payments.type} = 'refund' then -${payments.amountCents}
            else 0
          end), 0)`,
        })
        .from(payments)
        .innerJoin(bookings, eq(bookings.id, payments.bookingId))
        .where(and(...paymentFilters))
        .get()?.total ?? 0;

    const completedBookings =
      db
        .select({ c: sql<number>`count(*)` })
        .from(bookings)
        .where(and(...bookingFilters))
        .get()?.c ?? 0;

    return {
      roomRevenueCents: roomRevenue,
      collectedCents: collected,
      expenseCents: totalExpenses,
      netCents: collected - totalExpenses,
      bookings: completedBookings,
    };
  };

  /** Revenue grouped by day or month, bucketed on the day a stay ended. */
  const revenue = (
    propertyId: number,
    from: string | undefined,
    to: string | undefined,
    groupBy: "day" | "month",
  ) => {
    const roomIds = roomIdsFor(propertyId);
    const scoped = roomIds.length
      ? inArray(bookings.roomId, roomIds)
      : sql`1 = 0`;
    const bucket = groupBy === "month" ? "%Y-%m" : "%Y-%m-%d";
    // The format string is a fixed internal constant, never user input, so it
    // is inlined rather than bound as a query parameter.
    const bookingBucket = sql`strftime(${sql.raw(`'${bucket}'`)}, ${bookings.checkOutDate} / 1000, 'unixepoch', '+3 hours')`;

    const filters = [scoped, eq(bookings.status, "checked_out")];
    if (from) filters.push(gte(checkoutDay, from) as never);
    if (to) filters.push(lte(checkoutDay, to) as never);

    const roomRows = db
      .select({
        period: sql<string>`${bookingBucket}`,
        totalCents: sql<number>`coalesce(sum(${bookings.totalCostCents}), 0)`,
        bookings: sql<number>`count(*)`,
      })
      .from(bookings)
      .where(and(...filters))
      .groupBy(bookingBucket)
      .orderBy(bookingBucket)
      .all();

    const paymentDay = sql`date(${payments.paymentDate} / 1000, 'unixepoch', '+3 hours')`;
    const paymentBucket = sql`strftime(${sql.raw(`'${bucket}'`)}, ${payments.paymentDate} / 1000, 'unixepoch', '+3 hours')`;
    const paymentFilters = [scoped, eq(payments.status, "succeeded")];
    if (from) paymentFilters.push(gte(paymentDay, from) as never);
    if (to) paymentFilters.push(lte(paymentDay, to) as never);

    const paymentRows = db
      .select({
        period: sql<string>`${paymentBucket}`,
        collectedCents: sql<number>`coalesce(sum(case
          when ${payments.type} in ('deposit', 'payment') then ${payments.amountCents}
          when ${payments.type} = 'refund' then -${payments.amountCents}
          else 0
        end), 0)`,
      })
      .from(payments)
      .innerJoin(bookings, eq(bookings.id, payments.bookingId))
      .innerJoin(rooms, eq(rooms.id, bookings.roomId))
      .where(and(...paymentFilters))
      .groupBy(paymentBucket)
      .orderBy(paymentBucket)
      .all();

    const expenseBucket = sql`strftime(${sql.raw(`'${bucket}'`)}, ${expenses.expenseDate})`;
    const expenseFilters = [eq(expenses.propertyId, propertyId)];
    if (from) expenseFilters.push(gte(expenses.expenseDate, from));
    if (to) expenseFilters.push(lte(expenses.expenseDate, to));
    const expenseRows = db
      .select({
        period: sql<string>`${expenseBucket}`,
        expenseCents: sql<number>`coalesce(sum(${expenses.amountCents}), 0)`,
      })
      .from(expenses)
      .where(and(...expenseFilters))
      .groupBy(expenseBucket)
      .orderBy(expenseBucket)
      .all();

    type TrendRow = {
      period: string;
      totalCents: number;
      collectedCents: number;
      expenseCents: number;
      bookings: number;
    };
    const byPeriod = new Map<string, TrendRow>();
    const rowFor = (period: string) => {
      let row = byPeriod.get(period);
      if (!row) {
        row = {
          period,
          totalCents: 0,
          collectedCents: 0,
          expenseCents: 0,
          bookings: 0,
        };
        byPeriod.set(period, row);
      }
      return row;
    };

    for (const row of roomRows) {
      Object.assign(rowFor(row.period), {
        totalCents: row.totalCents,
        bookings: row.bookings,
      });
    }
    for (const row of paymentRows) {
      rowFor(row.period).collectedCents = row.collectedCents;
    }
    for (const row of expenseRows) {
      rowFor(row.period).expenseCents = row.expenseCents;
    }

    return {
      groupBy,
      data: [...byPeriod.values()].sort((a, b) =>
        a.period.localeCompare(b.period),
      ),
    };
  };

  return {
    listCategories,
    createCategory,
    getCategory,
    updateCategory,
    deleteCategory,
    listExpenses,
    getExpense,
    createExpense,
    updateExpense,
    summary,
    revenue,
  };
};

export type FinanceService = ReturnType<typeof createFinanceService>;
