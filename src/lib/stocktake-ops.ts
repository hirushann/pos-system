import { db } from '@/src/db';
import { brands, categories, products, stockMovements, stockTakeItems, stockTakes, user as userTable } from '@/src/db/schema';
import { and, asc, count, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import Decimal from 'decimal.js';
import { mapDatabaseError } from '@/src/lib/db-errors';
import { logActivity, rs } from '@/src/lib/activity-log';

/*
 * Stock-take: staff count the shelves (any order, over several days if needed), then the owner
 * applies the counts. Products not counted are left alone.
 *
 * Each count remembers the system stock at the moment it was saved. The difference found then
 * (counted minus system) is what applying adds to or takes off stock, so sales, deliveries and
 * returns made between counting a shelf and applying are kept, not undone. Counters do not see
 * the system figure (blind count); only the owner does.
 */

type Actor = { id: string; role?: string | null };
export type Result<T = unknown> = { success: true; data?: T } | { success: false; error: string };

const ownerOnly = (actor: Actor): { success: false; error: string } | null =>
  actor.role === 'owner' ? null : { success: false, error: 'Only the owner can do this.' };

async function startStockTakeOpUnlogged(actor: Actor, note?: string | null): Promise<Result<{ id: number }>> {
  const denied = ownerOnly(actor);
  if (denied) return denied;
  const [open] = await db
    .select({ id: stockTakes.id })
    .from(stockTakes)
    .where(eq(stockTakes.status, 'open'))
    .limit(1);
  if (open) return { success: false, error: 'A stock-take is already open. Finish or cancel it first.' };
  const [{ id }] = await db
    .insert(stockTakes)
    .values({ note: note?.trim().slice(0, 255) || null, createdBy: actor.id })
    .$returningId();
  return { success: true, data: { id } };
}

async function openTake(takeId: number) {
  const [take] = await db
    .select({ id: stockTakes.id, status: stockTakes.status })
    .from(stockTakes)
    .where(eq(stockTakes.id, takeId));
  return take?.status === 'open' ? take : null;
}

/** Saves (or with null, clears) the counted quantity of one product. Any staff member may count. */
export async function saveCountOp(
  actor: Actor,
  takeId: number,
  productId: number,
  countedQty: number | null,
): Promise<Result> {
  if (countedQty !== null && (!Number.isInteger(countedQty) || countedQty < 0 || countedQty > 1_000_000)) {
    return { success: false, error: 'Enter a whole number of 0 or more.' };
  }
  if (!(await openTake(takeId))) return { success: false, error: 'This stock-take is closed.' };
  const [prod] = await db
    .select({ id: products.id, stockQty: products.stockQty })
    .from(products)
    .where(eq(products.id, productId));
  if (!prod) return { success: false, error: 'Product not found.' };

  if (countedQty === null) {
    await db
      .delete(stockTakeItems)
      .where(and(eq(stockTakeItems.stockTakeId, takeId), eq(stockTakeItems.productId, productId)));
  } else {
    // The system stock right now is what this count is compared with when the owner applies.
    await db
      .insert(stockTakeItems)
      .values({ stockTakeId: takeId, productId, countedQty, expectedQty: prod.stockQty })
      .onDuplicateKeyUpdate({ set: { countedQty, expectedQty: prod.stockQty } });
  }
  return { success: true };
}

async function cancelStockTakeOpUnlogged(actor: Actor, takeId: number): Promise<Result> {
  const denied = ownerOnly(actor);
  if (denied) return denied;
  const [res] = await db
    .update(stockTakes)
    .set({ status: 'cancelled', completedBy: actor.id, completedAt: new Date() })
    .where(and(eq(stockTakes.id, takeId), eq(stockTakes.status, 'open')));
  return res.affectedRows ? { success: true } : { success: false, error: 'This stock-take is not open.' };
}

/** Applies the counts to stock. */
async function completeStockTakeOpUnlogged(
  actor: Actor,
  takeId: number,
): Promise<Result<{ adjusted: number; missingValue: string; extraValue: string }>> {
  const denied = ownerOnly(actor);
  if (denied) return denied;
  try {
    return await db.transaction(async (tx) => {
      const [take] = await tx
        .select({ status: stockTakes.status })
        .from(stockTakes)
        .where(eq(stockTakes.id, takeId))
        .for('update');
      if (take?.status !== 'open') return { success: false as const, error: 'This stock-take is not open.' };

      const items = await tx
        .select({
          id: stockTakeItems.id,
          productId: stockTakeItems.productId,
          countedQty: stockTakeItems.countedQty,
          expectedQty: stockTakeItems.expectedQty,
        })
        .from(stockTakeItems)
        .where(eq(stockTakeItems.stockTakeId, takeId));
      if (items.length === 0) return { success: false as const, error: 'Nothing has been counted yet.' };

      // Lock in id order, like sales do, so a sale at the till can't deadlock with this.
      const locked = await tx
        .select({ id: products.id, stockQty: products.stockQty, costPrice: products.costPrice })
        .from(products)
        .where(inArray(products.id, items.map((i) => i.productId)))
        .orderBy(asc(products.id))
        .for('update');
      const byId = new Map(locked.map((p) => [p.id, p]));

      let adjusted = 0;
      let missing = new Decimal(0);
      let extra = new Decimal(0);
      for (const item of items) {
        const prod = byId.get(item.productId);
        if (!prod) continue;
        // Found when the shelf was counted; what happened to stock since then is kept.
        const expected = item.expectedQty ?? prod.stockQty;
        const diff = item.countedQty - expected;
        const qtyAfter = prod.stockQty + diff;
        await tx
          .update(stockTakeItems)
          .set({ expectedQty: expected, unitCost: prod.costPrice })
          .where(eq(stockTakeItems.id, item.id));
        if (diff === 0) continue;
        adjusted++;
        const value = new Decimal(prod.costPrice).times(Math.abs(diff));
        if (diff < 0) missing = missing.plus(value);
        else extra = extra.plus(value);
        await tx
          .update(products)
          .set({ stockQty: qtyAfter })
          .where(eq(products.id, prod.id));
        await tx.insert(stockMovements).values({
          productId: prod.id,
          changeQty: diff,
          qtyAfter,
          reason: 'stocktake',
          note: `Stock-take #${takeId}`,
          createdBy: actor.id,
        });
      }

      await tx
        .update(stockTakes)
        .set({ status: 'completed', completedBy: actor.id, completedAt: new Date() })
        .where(eq(stockTakes.id, takeId));
      return {
        success: true as const,
        data: { adjusted, missingValue: missing.toFixed(2), extraValue: extra.toFixed(2) },
      };
    });
  } catch (err) {
    return { success: false, error: mapDatabaseError(err, 'Could not apply the stock-take.') };
  }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listStockTakes() {
  return db
    .select({
      id: stockTakes.id,
      status: stockTakes.status,
      note: stockTakes.note,
      createdAt: stockTakes.createdAt,
      completedAt: stockTakes.completedAt,
      createdByName: userTable.name,
      itemCount: sql<number>`(SELECT COUNT(*) FROM ${stockTakeItems} i WHERE i.stock_take_id = ${stockTakes.id})`,
    })
    .from(stockTakes)
    .leftJoin(userTable, eq(userTable.id, stockTakes.createdBy))
    .orderBy(desc(stockTakes.createdAt))
    .limit(100);
}

export interface CountRow {
  productId: number;
  partNumber: string;
  name: string;
  brandName: string | null;
  categoryName: string | null;
  binLocation: string | null;
  unit: string;
  /** Null on a blind count (anyone but the owner): counters must not see what the system expects. */
  systemQty: number | null;
  countedQty: number | null;
}

/** Products to count on an open stock-take, filtered by text (part no, name, bin) and optionally only uncounted. */
export async function getCountSheet(
  takeId: number,
  opts: {
    search?: string | null;
    show?: 'all' | 'uncounted' | 'counted';
    page?: number;
    pageSize?: number;
    blind?: boolean;
  } = {},
): Promise<{ rows: CountRow[]; total: number; countedTotal: number; activeTotal: number }> {
  const pageSize = Math.min(opts.pageSize ?? 50, 200);
  const page = Math.max(1, opts.page ?? 1);
  const term = opts.search?.trim();
  const counted = sql`EXISTS (SELECT 1 FROM ${stockTakeItems} i WHERE i.stock_take_id = ${takeId} AND i.product_id = ${products.id})`;
  const where = and(
    eq(products.isActive, true),
    term
      ? or(
          like(products.partNumber, `%${term}%`),
          like(products.name, `%${term}%`),
          like(products.binLocation, `%${term}%`),
          like(products.sku, `%${term}%`),
        )
      : undefined,
    opts.show === 'uncounted' ? sql`NOT ${counted}` : opts.show === 'counted' ? counted : undefined,
  );

  const [rows, [{ n }], [{ c }], [{ a }]] = await Promise.all([
    db
      .select({
        productId: products.id,
        partNumber: products.partNumber,
        name: products.name,
        brandName: brands.name,
        categoryName: categories.name,
        binLocation: products.binLocation,
        unit: products.unit,
        systemQty: products.stockQty,
        countedQty: stockTakeItems.countedQty,
      })
      .from(products)
      .leftJoin(brands, eq(brands.id, products.brandId))
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .leftJoin(stockTakeItems, and(eq(stockTakeItems.stockTakeId, takeId), eq(stockTakeItems.productId, products.id)))
      .where(where)
      // Bin order is shelf order, which is how people walk the shop.
      .orderBy(sql`${products.binLocation} IS NULL`, asc(products.binLocation), asc(products.partNumber))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ n: count() }).from(products).where(where),
    db.select({ c: count() }).from(stockTakeItems).where(eq(stockTakeItems.stockTakeId, takeId)),
    db.select({ a: count() }).from(products).where(eq(products.isActive, true)),
  ]);
  return {
    rows: opts.blind ? rows.map((r) => ({ ...r, systemQty: null })) : rows,
    total: Number(n),
    countedTotal: Number(c),
    activeTotal: Number(a),
  };
}

export async function getStockTake(takeId: number) {
  const [take] = await db
    .select()
    .from(stockTakes)
    .where(eq(stockTakes.id, takeId));
  return take ?? null;
}

/** Result of a completed stock-take: every counted product whose count differed. */
export async function getVarianceReport(takeId: number) {
  const rows = await db
    .select({
      productId: products.id,
      partNumber: products.partNumber,
      name: products.name,
      binLocation: products.binLocation,
      expectedQty: stockTakeItems.expectedQty,
      countedQty: stockTakeItems.countedQty,
      unitCost: stockTakeItems.unitCost,
    })
    .from(stockTakeItems)
    .innerJoin(products, eq(products.id, stockTakeItems.productId))
    .where(eq(stockTakeItems.stockTakeId, takeId))
    .orderBy(asc(products.partNumber));

  let missing = new Decimal(0);
  let extra = new Decimal(0);
  const differences = rows
    .map((r) => {
      const diff = r.countedQty - (r.expectedQty ?? r.countedQty);
      const value = new Decimal(r.unitCost ?? 0).times(diff);
      if (diff < 0) missing = missing.plus(value.abs());
      if (diff > 0) extra = extra.plus(value);
      return { ...r, diff, value: value.toFixed(2) };
    })
    .filter((r) => r.diff !== 0)
    .sort((a, b) => Number(a.value) - Number(b.value)); // biggest losses first

  return {
    countedCount: rows.length,
    differences,
    missingValue: missing.toFixed(2),
    extraValue: extra.toFixed(2),
  };
}

// Activity log: start, cancel and finish are recorded (each count is kept on the stock-take itself)
export async function startStockTakeOp(...args: Parameters<typeof startStockTakeOpUnlogged>): ReturnType<typeof startStockTakeOpUnlogged> {
  const res = await startStockTakeOpUnlogged(...args);
  if (res.success && res.data) {
    await logActivity(args[0], { action: 'stocktake.start', area: 'stock', entityId: res.data.id, summary: `Started stock-take #${res.data.id}${args[1] ? `: "${args[1]}"` : ''}` });
  }
  return res;
}

export async function cancelStockTakeOp(...args: Parameters<typeof cancelStockTakeOpUnlogged>): ReturnType<typeof cancelStockTakeOpUnlogged> {
  const res = await cancelStockTakeOpUnlogged(...args);
  if (res.success) {
    await logActivity(args[0], { action: 'stocktake.cancel', area: 'stock', entityId: args[1], summary: `Cancelled stock-take #${args[1]}` });
  }
  return res;
}

export async function completeStockTakeOp(...args: Parameters<typeof completeStockTakeOpUnlogged>): ReturnType<typeof completeStockTakeOpUnlogged> {
  const res = await completeStockTakeOpUnlogged(...args);
  if (res.success && res.data) {
    await logActivity(args[0], {
      action: 'stocktake.complete',
      area: 'stock',
      entityId: args[1],
      summary: `Finished stock-take #${args[1]}: ${res.data.adjusted} part${res.data.adjusted === 1 ? '' : 's'} corrected, missing ${rs(res.data.missingValue)}, extra ${rs(res.data.extraValue)}`,
    });
  }
  return res;
}
