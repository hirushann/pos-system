/*
 * Server side of the offline till: till registration, the local-copy snapshot, recording
 * bills that were made with no internet (sync), and the owner's "check these" flags.
 * Not a 'use server' file: callers pass the acting user.
 */
import Decimal from 'decimal.js';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/src/db';
import { user as userTable } from '@/src/db/auth-schema';
import {
  brands,
  cashUps,
  customers,
  offlineRejectedBills,
  offlineSaleFlags,
  productBarcodes,
  productFitments,
  productPartNumbers,
  products,
  saleItems,
  sales,
  settings,
  stockMovements,
  tills,
  vehicleMakes,
  vehicleModels,
  type OfflineFlagKind,
} from '@/src/db/schema';
import { balanceSql, getCustomerBalance } from '@/src/lib/customer-ops';
import { getDbErrorKind, mapDatabaseError } from '@/src/lib/db-errors';
import { parseInvoiceTemplate } from '@/src/lib/invoice-template';
import { DEFAULT_SHOP } from '@/src/lib/shop-defaults';
import { priceForLevel, type PriceLevel } from '@/src/lib/price-levels';
import { OFFLINE_RECEIPT_PATTERN } from '@/src/lib/offline/sale-math';
import { getColomboDateString } from '@/src/lib/dates';
import { defaultDueDate, dueDateProblem } from '@/src/lib/credit-due';
import type { OfflineSnapshot, SnapshotProduct, SyncResult } from '@/src/lib/offline/types';
import { logActivity, rs } from '@/src/lib/activity-log';

type Actor = { id: string; name?: string | null; role?: string | null };

// ---------------------------------------------------------------------------
// Tills
// ---------------------------------------------------------------------------

/** Gives a browser its own till code (T1, T2, ...). Codes are never reused. */
async function registerTillUnlogged(actor: Actor): Promise<{ id: number; code: string; name: string; lastOfflineSeq: number }> {
  return db.transaction(async (tx) => {
    const [{ id }] = await tx
      .insert(tills)
      .values({ code: `NEW-${crypto.randomUUID().slice(0, 8)}`, name: 'New till', createdBy: actor.id, lastSeenAt: new Date() })
      .$returningId();
    const code = `T${id}`;
    const name = `Till ${id}`;
    await tx.update(tills).set({ code, name }).where(eq(tills.id, id));
    return { id, code, name, lastOfflineSeq: 0 };
  });
}

export async function listTills() {
  return db
    .select({
      id: tills.id,
      code: tills.code,
      name: tills.name,
      lastOfflineSeq: tills.lastOfflineSeq,
      lastSeenAt: tills.lastSeenAt,
      createdAt: tills.createdAt,
    })
    .from(tills)
    .orderBy(asc(tills.id));
}

const tillNameSchema = z.string().trim().min(1, 'Enter a name').max(100, 'Name cannot exceed 100 characters');

async function renameTillUnlogged(tillId: number, rawName: unknown, actor: Actor): Promise<{ success: boolean; error?: string }> {
  if (actor.role !== 'owner') return { success: false, error: 'Only the owner can rename tills.' };
  const parsed = tillNameSchema.safeParse(rawName);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid name' };
  const [res] = await db.update(tills).set({ name: parsed.data }).where(eq(tills.id, tillId));
  if (!res.affectedRows) return { success: false, error: 'Till not found.' };
  return { success: true };
}

// ---------------------------------------------------------------------------
// Snapshot (the till's local copy)
// ---------------------------------------------------------------------------

export async function buildOfflineSnapshot(actor: Actor & { name: string }, tillId: number | null): Promise<OfflineSnapshot> {
  const [shopRow] = await db
    .select({
      shopName: settings.shopName,
      address: settings.address,
      phone: settings.phone,
      receiptFooter: settings.receiptFooter,
      invoiceTemplate: settings.invoiceTemplate,
      cashierMaxDiscountPct: settings.cashierMaxDiscountPct,
      garageDiscountPct: settings.garageDiscountPct,
      wholesaleDiscountPct: settings.wholesaleDiscountPct,
    })
    .from(settings)
    .where(eq(settings.id, 1));

  const productRows = await db
    .select({
      id: products.id,
      sku: products.sku,
      name: products.name,
      partNumber: products.partNumber,
      brandName: brands.name,
      binLocation: products.binLocation,
      unit: products.unit,
      price: products.price,
      garagePrice: products.garagePrice,
      wholesalePrice: products.wholesalePrice,
      stockQty: products.stockQty,
      isGenuine: products.isGenuine,
    })
    .from(products)
    .leftJoin(brands, eq(products.brandId, brands.id))
    .where(eq(products.isActive, true))
    .orderBy(asc(products.id));

  const byId = new Map<number, SnapshotProduct>(
    productRows.map((p) => [p.id, { ...p, alternateNumbers: [], barcodes: [], fitments: [] }]),
  );
  const [alts, codes, fits] = await Promise.all([
    db.select({ productId: productPartNumbers.productId, partNumber: productPartNumbers.partNumber }).from(productPartNumbers),
    db.select({ productId: productBarcodes.productId, code: productBarcodes.code }).from(productBarcodes),
    db
      .select({
        productId: productFitments.productId,
        modelId: productFitments.vehicleModelId,
        yearFrom: productFitments.yearFrom,
        yearTo: productFitments.yearTo,
      })
      .from(productFitments),
  ]);
  for (const a of alts) byId.get(a.productId)?.alternateNumbers.push(a.partNumber);
  for (const c of codes) byId.get(c.productId)?.barcodes.push(c.code);
  for (const f of fits) byId.get(f.productId)?.fitments.push({ modelId: f.modelId, yearFrom: f.yearFrom, yearTo: f.yearTo });

  const [makes, models] = await Promise.all([
    db.select({ id: vehicleMakes.id, name: vehicleMakes.name }).from(vehicleMakes).orderBy(asc(vehicleMakes.name)),
    db
      .select({ id: vehicleModels.id, makeId: vehicleModels.makeId, name: vehicleModels.name })
      .from(vehicleModels)
      .orderBy(asc(vehicleModels.name)),
  ]);

  const customerRows = await db
    .select({
      id: customers.id,
      name: customers.name,
      phone: customers.phone,
      priceLevel: customers.priceLevel,
      creditLimit: customers.creditLimit,
      creditDays: customers.creditDays,
      balance: balanceSql,
    })
    .from(customers)
    .where(eq(customers.isActive, true))
    .orderBy(asc(customers.name));

  let till: OfflineSnapshot['till'] = null;
  if (tillId) {
    const [t] = await db.select().from(tills).where(eq(tills.id, tillId));
    if (t) {
      await db.update(tills).set({ lastSeenAt: new Date() }).where(eq(tills.id, t.id));
      till = { id: t.id, code: t.code, name: t.name, lastOfflineSeq: t.lastOfflineSeq };
    }
  }

  return {
    version: 1,
    takenAt: new Date().toISOString(),
    shop: {
      shopName: shopRow?.shopName ?? DEFAULT_SHOP.shopName,
      address: shopRow?.address ?? DEFAULT_SHOP.address,
      phone: shopRow?.phone ?? DEFAULT_SHOP.phone,
      receiptFooter: shopRow?.receiptFooter ?? DEFAULT_SHOP.receiptFooter,
    },
    template: parseInvoiceTemplate(shopRow?.invoiceTemplate),
    settings: {
      cashierMaxDiscountPct: shopRow?.cashierMaxDiscountPct ?? DEFAULT_SHOP.cashierMaxDiscountPct,
      garageDiscountPct: shopRow?.garageDiscountPct ?? '0.00',
      wholesaleDiscountPct: shopRow?.wholesaleDiscountPct ?? '0.00',
    },
    user: { id: actor.id, name: actor.name, role: actor.role === 'owner' ? 'owner' : 'cashier' },
    till,
    vehicleMakes: makes.map((m) => ({
      id: m.id,
      name: m.name,
      models: models.filter((x) => x.makeId === m.id).map((x) => ({ id: x.id, name: x.name })),
    })),
    products: [...byId.values()],
    customers: customerRows.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      priceLevel: c.priceLevel as PriceLevel,
      creditLimit: c.creditLimit,
      creditDays: c.creditDays,
      balance: new Decimal(c.balance ?? 0).toFixed(2),
    })),
  };
}

// ---------------------------------------------------------------------------
// Sync: record a bill made offline, exactly as it was billed
// ---------------------------------------------------------------------------

const money = z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'Invalid amount');

export const offlineSaleSchema = z.object({
  clientSaleId: z.string().uuid(),
  tillId: z.number().int().positive(),
  offlineSeq: z.number().int().positive(),
  receiptNumber: z.string().regex(OFFLINE_RECEIPT_PATTERN, 'Invalid offline bill number'),
  createdAt: z.string().datetime({ offset: true }),
  cashierId: z.string().min(1).max(255),
  cashierName: z.string().max(255).optional(),
  priceLevel: z.enum(['retail', 'garage', 'wholesale']),
  customerId: z.number().int().positive().nullable(),
  customerName: z.string().trim().max(100).nullable(),
  customerPhone: z.string().trim().max(30).nullable(),
  vehicleNo: z.string().trim().max(30).nullable(),
  paymentMethod: z.enum(['cash', 'card', 'cheque', 'credit']),
  amountTendered: money.nullable(),
  changeGiven: money.nullable(),
  chequeNumber: z.string().trim().max(64).nullable(),
  chequeBank: z.string().trim().max(255).nullable(),
  chequeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().or(z.literal('').transform(() => null)),
  discountType: z.enum(['none', 'amount', 'percent']),
  discountValue: z.string().trim(),
  subtotal: money,
  discount: money,
  total: money,
  customerBalanceAfter: z.string().nullable().optional(),
  dueDate: z.string().trim().nullable().optional(),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        productName: z.string().max(255),
        partNumber: z.string().max(255),
        unit: z.string().max(255).optional(),
        quantity: z.number().int().min(1),
        unitPrice: money,
        lineTotal: money,
      }),
    )
    .min(1),
});

/** Arithmetic the till must have got right; a bill that fails this is corrupt, not just stale. */
function checkArithmetic(s: z.infer<typeof offlineSaleSchema>): string | null {
  let sub = new Decimal(0);
  for (const it of s.items) {
    if (!new Decimal(it.unitPrice).times(it.quantity).equals(it.lineTotal)) {
      return `Line ${it.partNumber}: ${it.quantity} × ${it.unitPrice} is not ${it.lineTotal}.`;
    }
    sub = sub.plus(it.lineTotal);
  }
  if (!sub.equals(s.subtotal)) return `Subtotal ${s.subtotal} does not add up (${sub.toFixed(2)}).`;
  if (new Decimal(s.discount).greaterThan(s.subtotal)) return 'Discount is more than the subtotal.';
  if (!new Decimal(s.subtotal).minus(s.discount).equals(s.total)) return 'Total is not subtotal less discount.';
  if (s.paymentMethod === 'cash') {
    if (s.amountTendered === null || s.changeGiven === null) return 'Cash bill without cash tendered.';
    if (!new Decimal(s.amountTendered).minus(s.total).equals(s.changeGiven)) return 'Change does not add up.';
  }
  if (s.paymentMethod === 'credit' && s.customerId === null) return 'Credit bill without a customer.';
  if (s.paymentMethod === 'cheque' && !s.chequeNumber) return 'Cheque bill without a cheque number.';
  return null;
}

/**
 * Records one offline bill. A bill that can never be recorded (bad data, a part deleted since,
 * a number already used) is kept for the owner on "Offline sales to check" and the till is told
 * it may drop it (`kept`), so it can't sit on the PC forever or hold up the bills behind it.
 */
async function syncOfflineSaleUnlogged(raw: unknown, syncedBy: Actor): Promise<SyncResult> {
  const result = await recordOfflineSale(raw, syncedBy);
  if (result.ok || !result.permanent) return result;
  try {
    await keepRejectedBill(raw, result.error ?? 'Could not be recorded.', syncedBy);
    return { ...result, kept: true };
  } catch {
    // Couldn't keep it: the till holds on to it and shows the error, as before.
    return result;
  }
}

/** Days a bill may be older than when it was sent before its time is questioned. */
const OLD_BILL_DAYS = 3;

async function recordOfflineSale(raw: unknown, syncedBy: Actor): Promise<SyncResult> {
  const parsed = offlineSaleSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, permanent: true, error: parsed.error.issues[0]?.message ?? 'Invalid offline bill' };
  }
  const s = parsed.data;
  const bad = checkArithmetic(s);
  if (bad) return { ok: false, permanent: true, error: bad };

  // Sent before (the answer was lost, or it was billed online and then queued): never twice
  const existing = await findByClientId(s.clientSaleId);
  if (existing) {
    if (existing.receiptNumber !== s.receiptNumber) {
      await flagOnce(existing.id, 'printed_number_differs', `The customer's bill was printed offline as ${s.receiptNumber}; it is recorded as ${existing.receiptNumber}.`);
    }
    return { ok: true, duplicate: true, saleId: existing.id, receiptNumber: existing.receiptNumber };
  }

  const [till] = await db.select().from(tills).where(eq(tills.id, s.tillId));
  if (!till) return { ok: false, permanent: true, error: `Till #${s.tillId} is not registered.` };
  const m = OFFLINE_RECEIPT_PATTERN.exec(s.receiptNumber)!;
  if (m[1] !== till.code || Number(m[2]) !== s.offlineSeq) {
    return { ok: false, permanent: true, error: `Bill number ${s.receiptNumber} does not belong to till ${till.code}.` };
  }

  const [taken] = await db.select({ id: sales.id }).from(sales).where(eq(sales.receiptNumber, s.receiptNumber));
  if (taken) {
    return { ok: false, permanent: true, error: `Bill number ${s.receiptNumber} is already used by another sale.` };
  }

  // Flags worked out before the bill is written; added to the rest below.
  const earlyFlags: Array<{ kind: OfflineFlagKind; detail: string }> = [];

  // The cashier who billed it; fall back to whoever is syncing if that login is gone. The till
  // says who billed it, so it is only believed up to the sender's own rights: a cashier's login
  // can't file bills as the owner (which would also skip the discount limit).
  const [cashier] = await db
    .select({ id: userTable.id, name: userTable.name, role: userTable.role })
    .from(userTable)
    .where(eq(userTable.id, s.cashierId));
  let cashierId = cashier ? cashier.id : syncedBy.id;
  if (cashier && cashier.id !== syncedBy.id && cashier.role === 'owner' && syncedBy.role !== 'owner') {
    cashierId = syncedBy.id;
    const [sender] = await db.select({ name: userTable.name }).from(userTable).where(eq(userTable.id, syncedBy.id));
    earlyFlags.push({
      kind: 'cashier_changed',
      detail: `Sent from ${sender?.name ?? 'a cashier'}'s login as billed by ${cashier.name} (owner). Recorded under ${sender?.name ?? 'the sender'}.`,
    });
  }

  // Keep the real bill time, but never in the future
  const billedAt = new Date(s.createdAt);
  const createdAt = billedAt.getTime() > Date.now() + 5 * 60_000 ? new Date() : billedAt;

  // A bill dated on a day already closed at cash-up (or long ago) is missing from that day's count:
  // a wrong PC clock, or a bill backdated to hide cash.
  const billDay = getColomboDateString(createdAt);
  const [closed] = await db.select({ id: cashUps.id }).from(cashUps).where(eq(cashUps.businessDate, billDay));
  const daysOld = Math.floor((Date.now() - createdAt.getTime()) / 86_400_000);
  if (closed) {
    earlyFlags.push({
      kind: 'bill_time',
      detail: `Dated ${billDay}, a day already closed at cash-up, so that day's cash count did not include it. Check the till's clock.`,
    });
  } else if (daysOld > OLD_BILL_DAYS) {
    earlyFlags.push({
      kind: 'bill_time',
      detail: `Dated ${billDay}, ${daysOld} days before it was sent. If the internet was not out that long, check the till's clock.`,
    });
  }

  try {
    const result = await db.transaction(async (tx) => {
      const ids = [...new Set(s.items.map((i) => i.productId))].sort((a, b) => a - b);
      const locked = await tx.select().from(products).where(inArray(products.id, ids)).orderBy(asc(products.id)).for('update');
      const byId = new Map(locked.map((p) => [p.id, p]));
      for (const it of s.items) {
        if (!byId.has(it.productId)) throw new PermanentError(`Part #${it.productId} (${it.partNumber}) no longer exists.`);
      }

      const [customer] = s.customerId
        ? await tx.select().from(customers).where(eq(customers.id, s.customerId)).for('update')
        : [];
      if (s.customerId && !customer) throw new PermanentError(`Customer #${s.customerId} no longer exists.`);

      const [shop] = await tx
        .select({
          cashierMaxDiscountPct: settings.cashierMaxDiscountPct,
          garageDiscountPct: settings.garageDiscountPct,
          wholesaleDiscountPct: settings.wholesaleDiscountPct,
        })
        .from(settings)
        .where(eq(settings.id, 1));
      const defaults = { garageDiscountPct: shop?.garageDiscountPct ?? '0', wholesaleDiscountPct: shop?.wholesaleDiscountPct ?? '0' };

      const owedBefore = s.paymentMethod === 'credit' && customer ? await getCustomerBalance(customer.id, tx) : null;

      // Credit: the due date the till printed, or (a bill queued before due dates, or one
      // that makes no sense) the customer's days to pay from the bill date
      let dueDate: string | null = null;
      if (s.paymentMethod === 'credit' && customer) {
        dueDate =
          s.dueDate && !dueDateProblem(s.dueDate, billDay) ? s.dueDate : defaultDueDate(billDay, customer.creditDays);
      }

      const [inserted] = await tx
        .insert(sales)
        .values({
          receiptNumber: s.receiptNumber,
          clientSaleId: s.clientSaleId,
          cashierId,
          status: 'completed',
          subtotal: s.subtotal,
          discount: s.discount,
          total: s.total,
          amountTendered: s.paymentMethod === 'cash' ? s.amountTendered : null,
          changeGiven: s.paymentMethod === 'cash' ? s.changeGiven : null,
          paymentMethod: s.paymentMethod,
          chequeNumber: s.paymentMethod === 'cheque' ? s.chequeNumber : null,
          chequeBank: s.paymentMethod === 'cheque' ? s.chequeBank : null,
          chequeDate: s.paymentMethod === 'cheque' ? s.chequeDate : null,
          chequeStatus: s.paymentMethod === 'cheque' ? 'pending' : null,
          dueDate,
          customerName: s.customerName || customer?.name || null,
          customerPhone: s.customerPhone || customer?.phone || null,
          vehicleNo: s.vehicleNo || null,
          customerId: customer?.id ?? null,
          priceLevel: s.priceLevel,
          offline: true,
          tillId: till.id,
          syncedAt: new Date(),
          syncedBy: syncedBy.id,
          createdAt,
        })
        .$returningId();

      const flags: Array<{ kind: OfflineFlagKind; detail: string }> = [...earlyFlags];
      const stockAfter = new Map<number, number>();

      // The price level the bill should have used: the customer's own, or retail for a walk-in
      // (only the owner may give a walk-in garage or wholesale prices).
      const [biller] = await tx.select({ role: userTable.role }).from(userTable).where(eq(userTable.id, cashierId));
      const allowedLevel: PriceLevel = customer
        ? (customer.priceLevel as PriceLevel)
        : biller?.role === 'owner'
          ? (s.priceLevel as PriceLevel)
          : 'retail';
      if (allowedLevel !== s.priceLevel) {
        flags.push({
          kind: 'price_level',
          detail: customer
            ? `Billed at ${s.priceLevel} prices; ${customer.name}'s price level is ${allowedLevel}.`
            : `A walk-in customer was billed at ${s.priceLevel} prices by a cashier; walk-ins pay retail.`,
        });
      }

      for (const it of s.items) {
        const prod = byId.get(it.productId)!;
        await tx.insert(saleItems).values({
          saleId: inserted.id,
          productId: it.productId,
          productName: it.productName,
          partNumber: it.partNumber,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          unitCost: prod.costPrice,
          lineTotal: it.lineTotal,
          createdAt,
        });

        const before = stockAfter.get(prod.id) ?? prod.stockQty;
        const after = before - it.quantity;
        stockAfter.set(prod.id, after);
        await tx.update(products).set({ stockQty: after }).where(eq(products.id, prod.id));
        await tx.insert(stockMovements).values({
          productId: prod.id,
          changeQty: -it.quantity,
          qtyAfter: after,
          reason: 'sale',
          saleId: inserted.id,
          createdBy: cashierId,
          note: `Offline bill ${s.receiptNumber}`,
          createdAt,
        });

        if (!prod.isActive) {
          flags.push({ kind: 'product_inactive', detail: `${prod.partNumber} (${prod.name}) was sold offline but is deactivated.` });
        }
        const current = priceForLevel(prod, allowedLevel, defaults);
        if (!new Decimal(current).equals(it.unitPrice)) {
          flags.push({
            kind: 'price_differs',
            detail: `${prod.partNumber} was billed at Rs. ${new Decimal(it.unitPrice).toFixed(2)}; the ${allowedLevel} price is now Rs. ${current}.`,
          });
        }
      }

      for (const [productId, after] of stockAfter) {
        if (after < 0) {
          const prod = byId.get(productId)!;
          flags.push({ kind: 'stock_negative', detail: `${prod.partNumber} (${prod.name}) stock is now ${after}. Count it and adjust.` });
        }
      }

      if (s.paymentMethod === 'credit' && customer && owedBefore) {
        const owedAfter = owedBefore.plus(s.total);
        if (customer.creditLimit !== null && owedAfter.greaterThan(customer.creditLimit)) {
          flags.push({
            kind: 'over_credit_limit',
            detail: `${customer.name} now owes Rs. ${owedAfter.toFixed(2)}, over their limit of Rs. ${new Decimal(customer.creditLimit).toFixed(2)}.`,
          });
        }
      }

      // Judged on the discount given, whatever kind the till says it was
      if (!new Decimal(s.discount).isZero() && !new Decimal(s.subtotal).isZero()) {
        const cap = new Decimal(shop?.cashierMaxDiscountPct ?? '5');
        const pct = new Decimal(s.discount).dividedBy(s.subtotal).times(100);
        if (biller?.role !== 'owner' && pct.greaterThan(cap.plus('0.01'))) {
          flags.push({
            kind: 'discount_over_limit',
            detail: `Discount of Rs. ${s.discount} (${pct.toFixed(1)}%) is over the cashier limit of ${cap.toString()}%.`,
          });
        }
      }

      for (const f of flags) await tx.insert(offlineSaleFlags).values({ saleId: inserted.id, kind: f.kind, detail: f.detail });

      await tx
        .update(tills)
        .set({ lastOfflineSeq: sql`GREATEST(${tills.lastOfflineSeq}, ${s.offlineSeq})`, lastSeenAt: new Date() })
        .where(eq(tills.id, till.id));

      return { saleId: inserted.id };
    });
    return { ok: true, saleId: result.saleId, receiptNumber: s.receiptNumber };
  } catch (err) {
    if (err instanceof PermanentError) return { ok: false, permanent: true, error: err.message };
    if (getDbErrorKind(err) === 'data') {
      return { ok: false, permanent: true, error: mapDatabaseError(err, 'A value on this bill is too large to save.') };
    }
    if (getDbErrorKind(err) === 'unique') {
      // Raced with another send of the same bill, or the number was taken meanwhile
      const again = await findByClientId(s.clientSaleId);
      if (again) return { ok: true, duplicate: true, saleId: again.id, receiptNumber: again.receiptNumber };
      return { ok: false, permanent: true, error: `Bill number ${s.receiptNumber} is already used by another sale.` };
    }
    return { ok: false, error: mapDatabaseError(err, 'Could not record the offline bill.') };
  }
}

class PermanentError extends Error {}

/** Keeps a bill the server can't record, once (by its id), for the owner to deal with. */
async function keepRejectedBill(raw: unknown, error: string, sentBy: Actor) {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const clientSaleId = str(r.clientSaleId, 64) ?? crypto.randomUUID();
  const receipt = str(r.receiptNumber, 32);
  const when = typeof r.createdAt === 'string' && !Number.isNaN(Date.parse(r.createdAt)) ? new Date(r.createdAt) : null;
  const values = {
    clientSaleId,
    receiptNumber: receipt,
    tillCode: receipt ? (OFFLINE_RECEIPT_PATTERN.exec(receipt)?.[1] ?? null) : null,
    billedAt: when,
    total: str(r.total, 32),
    paymentMethod: str(r.paymentMethod, 16),
    customerName: str(r.customerName, 255),
    cashierName: str(r.cashierName, 255),
    error: error.slice(0, 2000),
    payload: r,
    sentBy: sentBy.id,
  };
  await db
    .insert(offlineRejectedBills)
    .values(values)
    .onDuplicateKeyUpdate({ set: { error: values.error } });
}

export interface RejectedBillRow {
  id: number;
  receiptNumber: string | null;
  tillCode: string | null;
  billedAt: Date | null;
  total: string | null;
  paymentMethod: string | null;
  customerName: string | null;
  cashierName: string | null;
  error: string;
  items: Array<{ partNumber: string; productName: string; quantity: number; unitPrice: string; lineTotal: string }>;
  createdAt: Date;
  resolvedAt: Date | null;
}

export async function listRejectedBills(opts: { includeResolved?: boolean } = {}): Promise<RejectedBillRow[]> {
  const rows = await db
    .select()
    .from(offlineRejectedBills)
    .where(opts.includeResolved ? undefined : isNull(offlineRejectedBills.resolvedAt))
    .orderBy(desc(offlineRejectedBills.createdAt))
    .limit(200);
  return rows.map((r) => {
    const payload = (r.payload ?? {}) as { items?: unknown };
    const items = Array.isArray(payload.items)
      ? payload.items.map((it) => {
          const i = (it ?? {}) as Record<string, unknown>;
          return {
            partNumber: String(i.partNumber ?? ''),
            productName: String(i.productName ?? ''),
            quantity: Number(i.quantity ?? 0),
            unitPrice: String(i.unitPrice ?? ''),
            lineTotal: String(i.lineTotal ?? ''),
          };
        })
      : [];
    return {
      id: r.id,
      receiptNumber: r.receiptNumber,
      tillCode: r.tillCode,
      billedAt: r.billedAt,
      total: r.total,
      paymentMethod: r.paymentMethod,
      customerName: r.customerName,
      cashierName: r.cashierName,
      error: r.error,
      items,
      createdAt: r.createdAt,
      resolvedAt: r.resolvedAt,
    };
  });
}

async function resolveRejectedBillUnlogged(id: number, actor: Actor): Promise<{ success: boolean; error?: string }> {
  if (actor.role !== 'owner') return { success: false, error: 'Only the owner can mark these as dealt with.' };
  const [res] = await db
    .update(offlineRejectedBills)
    .set({ resolvedAt: new Date(), resolvedBy: actor.id })
    .where(and(eq(offlineRejectedBills.id, id), isNull(offlineRejectedBills.resolvedAt)));
  if (!res.affectedRows) return { success: false, error: 'Already dealt with, or not found.' };
  return { success: true };
}

async function findByClientId(clientSaleId: string) {
  const [row] = await db
    .select({ id: sales.id, receiptNumber: sales.receiptNumber })
    .from(sales)
    .where(eq(sales.clientSaleId, clientSaleId));
  return row ?? null;
}

async function flagOnce(saleId: number, kind: OfflineFlagKind, detail: string) {
  const [exists] = await db
    .select({ id: offlineSaleFlags.id })
    .from(offlineSaleFlags)
    .where(and(eq(offlineSaleFlags.saleId, saleId), eq(offlineSaleFlags.kind, kind)));
  if (!exists) await db.insert(offlineSaleFlags).values({ saleId, kind, detail });
}

// ---------------------------------------------------------------------------
// Owner's "check these" list
// ---------------------------------------------------------------------------

/** Open flags plus refused bills not yet dealt with: what the owner still has to look at. */
export async function countOpenOfflineFlags(): Promise<number> {
  const [[row], [rejected]] = await Promise.all([
    db.select({ n: sql<number>`COUNT(*)` }).from(offlineSaleFlags).where(isNull(offlineSaleFlags.resolvedAt)),
    db.select({ n: sql<number>`COUNT(*)` }).from(offlineRejectedBills).where(isNull(offlineRejectedBills.resolvedAt)),
  ]);
  return Number(row?.n ?? 0) + Number(rejected?.n ?? 0);
}

export interface OfflineFlagRow {
  id: number;
  kind: OfflineFlagKind;
  detail: string;
  createdAt: Date;
  resolvedAt: Date | null;
  resolvedByName: string | null;
  saleId: number;
  receiptNumber: string;
  saleCreatedAt: Date;
  total: string;
  tillCode: string | null;
  cashierName: string | null;
}

export async function listOfflineFlags(opts: { includeResolved?: boolean } = {}): Promise<OfflineFlagRow[]> {
  const resolver = sql`(SELECT u.name FROM \`user\` u WHERE u.id = ${offlineSaleFlags.resolvedBy})`;
  const rows = await db
    .select({
      id: offlineSaleFlags.id,
      kind: offlineSaleFlags.kind,
      detail: offlineSaleFlags.detail,
      createdAt: offlineSaleFlags.createdAt,
      resolvedAt: offlineSaleFlags.resolvedAt,
      resolvedByName: sql<string | null>`${resolver}`,
      saleId: sales.id,
      receiptNumber: sales.receiptNumber,
      saleCreatedAt: sales.createdAt,
      total: sales.total,
      tillCode: tills.code,
      cashierName: userTable.name,
    })
    .from(offlineSaleFlags)
    .innerJoin(sales, eq(sales.id, offlineSaleFlags.saleId))
    .leftJoin(tills, eq(tills.id, sales.tillId))
    .leftJoin(userTable, eq(userTable.id, sales.cashierId))
    .where(opts.includeResolved ? undefined : isNull(offlineSaleFlags.resolvedAt))
    .orderBy(desc(offlineSaleFlags.createdAt), desc(offlineSaleFlags.id))
    .limit(500);
  return rows.map((r) => ({ ...r, kind: r.kind as OfflineFlagKind }));
}

async function resolveOfflineFlagUnlogged(flagId: number, actor: Actor): Promise<{ success: boolean; error?: string }> {
  if (actor.role !== 'owner') return { success: false, error: 'Only the owner can mark these as checked.' };
  const [res] = await db
    .update(offlineSaleFlags)
    .set({ resolvedAt: new Date(), resolvedBy: actor.id })
    .where(and(eq(offlineSaleFlags.id, flagId), isNull(offlineSaleFlags.resolvedAt)));
  if (!res.affectedRows) return { success: false, error: 'Already checked, or not found.' };
  return { success: true };
}

// ---------------------------------------------------------------------------
// Activity log: each change is recorded once it has been saved
// ---------------------------------------------------------------------------

export async function registerTill(...args: Parameters<typeof registerTillUnlogged>): ReturnType<typeof registerTillUnlogged> {
  const till = await registerTillUnlogged(...args);
  await logActivity(args[0], { action: 'offline.till_register', area: 'offline', entityId: till.code, summary: `Set up a new till ${till.code} on this PC` });
  return till;
}

export async function renameTill(...args: Parameters<typeof renameTillUnlogged>): ReturnType<typeof renameTillUnlogged> {
  const [before] = await db.select({ name: tills.name, code: tills.code }).from(tills).where(eq(tills.id, args[0]));
  const res = await renameTillUnlogged(...args);
  if (res.success) {
    const [after] = await db.select({ name: tills.name }).from(tills).where(eq(tills.id, args[0]));
    await logActivity(args[2], {
      action: 'offline.till_rename',
      area: 'offline',
      entityId: before?.code ?? args[0],
      summary: `Renamed till ${before?.code ?? `#${args[0]}`}`,
      changes: [{ field: 'Name', from: before?.name ?? '', to: after?.name ?? '' }],
    });
  }
  return res;
}

export async function syncOfflineSale(...args: Parameters<typeof syncOfflineSaleUnlogged>): ReturnType<typeof syncOfflineSaleUnlogged> {
  const res = await syncOfflineSaleUnlogged(...args);
  const billNo = String((args[0] as { receiptNumber?: unknown } | null)?.receiptNumber ?? '').slice(0, 32);
  if (res.ok && !res.duplicate && res.saleId) {
    const [sale] = await db.select({ total: sales.total, method: sales.paymentMethod }).from(sales).where(eq(sales.id, res.saleId));
    await logActivity(args[1], {
      action: 'offline.sale_sync',
      area: 'offline',
      entityId: res.receiptNumber ?? billNo,
      summary: `Offline bill ${res.receiptNumber ?? billNo} sent from the till: ${rs(sale?.total)} by ${sale?.method ?? '?'}`,
    });
  } else if (!res.ok && res.kept) {
    await logActivity(args[1], {
      action: 'offline.sale_rejected',
      area: 'offline',
      entityId: billNo || null,
      summary: `Offline bill ${billNo || '(no number)'} could not be recorded (${res.error ?? 'unknown'}); kept for the owner`,
    });
  }
  return res;
}

export async function resolveRejectedBill(...args: Parameters<typeof resolveRejectedBillUnlogged>): ReturnType<typeof resolveRejectedBillUnlogged> {
  const [bill] = await db.select({ no: offlineRejectedBills.receiptNumber }).from(offlineRejectedBills).where(eq(offlineRejectedBills.id, args[0]));
  const res = await resolveRejectedBillUnlogged(...args);
  if (res.success) {
    await logActivity(args[1], { action: 'offline.rejected_resolve', area: 'offline', entityId: bill?.no ?? args[0], summary: `Marked refused offline bill ${bill?.no ?? `#${args[0]}`} as dealt with` });
  }
  return res;
}

export async function resolveOfflineFlag(...args: Parameters<typeof resolveOfflineFlagUnlogged>): ReturnType<typeof resolveOfflineFlagUnlogged> {
  const [flag] = await db
    .select({ kind: offlineSaleFlags.kind, no: sales.receiptNumber })
    .from(offlineSaleFlags)
    .leftJoin(sales, eq(sales.id, offlineSaleFlags.saleId))
    .where(eq(offlineSaleFlags.id, args[0]));
  const res = await resolveOfflineFlagUnlogged(...args);
  if (res.success) {
    await logActivity(args[1], {
      action: 'offline.flag_resolve',
      area: 'offline',
      entityId: flag?.no ?? args[0],
      summary: `Marked "${(flag?.kind ?? 'check').replace(/_/g, ' ')}" on offline bill ${flag?.no ?? ''} as checked`.replace('  ', ' '),
    });
  }
  return res;
}
