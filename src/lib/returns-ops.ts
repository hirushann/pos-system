import { asc, eq, inArray, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import Decimal from 'decimal.js';
import { z } from 'zod';
import { db } from '@/src/db';
import { products, saleItems, saleReturnItems, saleReturns, sales, stockMovements } from '@/src/db/schema';
import { user } from '@/src/db/auth-schema';
import { requireUser } from '@/src/lib/auth-guards';
import type { ServerActionResult } from '@/src/lib/sales-ops';
import { getColomboDateString } from '@/src/lib/dates';
import { allowedRefundMethods } from '@/src/lib/refund-rules';
import { logActivity, rs, saleLabel } from '@/src/lib/activity-log';

/*
 * Customer returns. A return gives back some (or all) of a sale's items and refunds the
 * money on the day of the return; the sale itself stays as it was. Each returned line is
 * refunded at its price less its share of the sale's discount. Items can go back on the
 * shelf (restocked) or be written off as damaged.
 *
 * A credit sale's return is never paid out: it comes off what the customer owes
 * (refund method 'credit'), which src/lib/customer-ops.ts subtracts from the balance.
 * The refund goes back the way the money came in (src/lib/refund-rules.ts).
 *
 * A cashier may return only their own sales, made today, and only back to stock: writing
 * items off as damaged (not back to stock) is the owner's call.
 */

const returnInputSchema = z.object({
  saleId: z.number().int().positive('Please specify a valid sale'),
  items: z
    .array(
      z.object({
        saleItemId: z.number().int().positive(),
        quantity: z.number().int().min(1, 'Return quantity must be at least 1'),
        restock: z.boolean(),
      }),
    )
    .min(1, 'Choose at least one item to return'),
  refundMethod: z.enum(['cash', 'card', 'credit']),
  reason: z
    .string()
    .trim()
    .min(3, 'Give a reason for the return (at least 3 characters)')
    .max(500, 'The reason cannot exceed 500 characters'),
});

export type CreateReturnInput = z.infer<typeof returnInputSchema>;

export interface CreateReturnResult {
  returnId: number;
  refundAmount: string;
}

export async function createReturn(rawInput: CreateReturnInput): Promise<ServerActionResult<CreateReturnResult>> {
  const { user: currentUser } = await requireUser();
  return executeCreateReturn(rawInput, currentUser);
}

async function executeCreateReturnUnlogged(
  rawInput: CreateReturnInput,
  currentUser: { id: string; role?: string | null },
): Promise<ServerActionResult<CreateReturnResult>> {
  const parsed = returnInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || 'Invalid return' };
  }
  const input = parsed.data;

  if (new Set(input.items.map((i) => i.saleItemId)).size !== input.items.length) {
    return { success: false, error: 'Each item can only be listed once in a return.' };
  }

  try {
    const result = await db.transaction(async (tx) => {
      // 1. Lock the sale: two returns on the same sale run one after the other
      const [sale] = await tx.select().from(sales).where(eq(sales.id, input.saleId)).for('update');
      if (!sale) throw new Error('Sale not found.');
      const isOwner = currentUser.role === 'owner';
      if (!isOwner && sale.cashierId !== currentUser.id) {
        throw new Error('Forbidden: cashiers can only return items from their own sales. Ask the owner.');
      }
      if (!isOwner && getColomboDateString(sale.createdAt) !== getColomboDateString()) {
        throw new Error('This sale was made on an earlier day. Only the owner can take back items from it.');
      }
      if (!isOwner && input.items.some((i) => !i.restock)) {
        throw new Error('Only the owner can write items off as damaged. Put them back to stock, or ask the owner.');
      }
      if (sale.status === 'voided') {
        throw new Error('This sale was voided, so there is nothing left to return.');
      }

      const allowed = allowedRefundMethods(sale.paymentMethod, sale.chequeStatus, {
        isOwner,
        hasCustomer: sale.customerId !== null,
      });
      if (!allowed.methods.includes(input.refundMethod)) {
        throw new Error(
          allowed.reason ??
            (sale.paymentMethod === 'credit' || allowed.methods[0] === 'credit'
              ? 'This return comes off what the customer owes. No money is paid out.'
              : `This sale was paid by ${sale.paymentMethod}, so the refund must be by ${allowed.methods[0]}.`),
        );
      }

      const lines = await tx.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
      const lineById = new Map(lines.map((l) => [l.id, l]));

      // 2. What has already been returned from this sale, per line and in money
      const returnedRows = await tx
        .select({ saleItemId: saleReturnItems.saleItemId, qty: sql<string>`SUM(${saleReturnItems.quantity})` })
        .from(saleReturnItems)
        .innerJoin(saleReturns, eq(saleReturns.id, saleReturnItems.returnId))
        .where(eq(saleReturns.saleId, sale.id))
        .groupBy(saleReturnItems.saleItemId);
      const returnedQty = new Map(returnedRows.map((r) => [r.saleItemId, Number(r.qty)]));

      const [refundedRow] = await tx
        .select({ total: sql<string>`COALESCE(SUM(${saleReturns.refundAmount}), 0)` })
        .from(saleReturns)
        .where(eq(saleReturns.saleId, sale.id));
      const alreadyRefunded = new Decimal(refundedRow?.total ?? 0);

      // 3. Check each requested line and work out its refund
      const subtotal = new Decimal(sale.subtotal);
      const total = new Decimal(sale.total);
      const share = subtotal.isZero() ? new Decimal(0) : total.dividedBy(subtotal);

      const planned = input.items.map((req) => {
        const line = lineById.get(req.saleItemId);
        if (!line) throw new Error('One of the items is not part of this sale.');
        const left = line.quantity - (returnedQty.get(line.id) ?? 0);
        if (req.quantity > left) {
          throw new Error(
            left <= 0
              ? `"${line.partNumber}" has already been returned in full.`
              : `Only ${left} of "${line.partNumber}" can still be returned.`,
          );
        }
        const refund = new Decimal(line.unitPrice)
          .times(req.quantity)
          .times(share)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        return { line, req, refund };
      });

      let refundTotal = planned.reduce((sum, p) => sum.plus(p.refund), new Decimal(0));

      // Everything now returned: refund exactly what is left of the sale total (no stray cents)
      const allReturned = lines.every((l) => {
        const thisTime = planned.find((p) => p.line.id === l.id)?.req.quantity ?? 0;
        return (returnedQty.get(l.id) ?? 0) + thisTime >= l.quantity;
      });
      const remaining = total.minus(alreadyRefunded);
      if (allReturned || refundTotal.greaterThan(remaining)) {
        const delta = remaining.minus(refundTotal);
        planned[0].refund = Decimal.max(0, planned[0].refund.plus(delta));
        refundTotal = remaining;
      }

      // 4. Record the return
      const [created] = await tx
        .insert(saleReturns)
        .values({
          saleId: sale.id,
          refundMethod: input.refundMethod,
          refundAmount: refundTotal.toFixed(2),
          reason: input.reason,
          createdBy: currentUser.id,
        })
        .$returningId();

      for (const p of planned) {
        await tx.insert(saleReturnItems).values({
          returnId: created.id,
          saleItemId: p.line.id,
          productId: p.line.productId,
          quantity: p.req.quantity,
          refundAmount: p.refund.toFixed(2),
          unitCost: p.line.unitCost,
          restocked: p.req.restock,
        });
      }

      // 5. Restocked items go back on the shelf (products locked in id order)
      const restock = planned.filter((p) => p.req.restock);
      if (restock.length > 0) {
        const ids = [...new Set(restock.map((p) => p.line.productId))].sort((a, b) => a - b);
        const locked = await tx
          .select({ id: products.id, stockQty: products.stockQty })
          .from(products)
          .where(inArray(products.id, ids))
          .orderBy(asc(products.id))
          .for('update');
        const stock = new Map(locked.map((p) => [p.id, p.stockQty]));

        for (const p of restock) {
          const after = (stock.get(p.line.productId) ?? 0) + p.req.quantity;
          stock.set(p.line.productId, after);
          await tx.update(products).set({ stockQty: after }).where(eq(products.id, p.line.productId));
          await tx.insert(stockMovements).values({
            productId: p.line.productId,
            changeQty: p.req.quantity,
            qtyAfter: after,
            reason: 'return',
            saleId: sale.id,
            note: `Return #${created.id} on ${sale.receiptNumber}: ${input.reason}`,
            createdBy: currentUser.id,
          });
        }
      }

      return { returnId: created.id, refundAmount: refundTotal.toFixed(2) };
    });

    try {
      revalidatePath('/sales');
      revalidatePath(`/sales/${input.saleId}`);
      revalidatePath('/inventory');
      revalidatePath('/products');
      revalidatePath('/checkout');
      revalidatePath('/dashboard');
      revalidatePath('/reports');
      revalidatePath('/cash-up');
      revalidatePath('/customers');
    } catch {
      // Ignored outside Next.js request scope
    }

    return { success: true, data: result };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to record the return.' };
  }
}

// ---------------------------------------------------------------------------
// Reading a sale's returns (sale detail page)
// ---------------------------------------------------------------------------

export interface SaleReturnRecord {
  id: number;
  createdAt: Date;
  refundMethod: 'cash' | 'card' | 'credit';
  refundAmount: string;
  reason: string;
  createdByName: string;
  items: { saleItemId: number; productName: string; partNumber: string; quantity: number; refundAmount: string; restocked: boolean }[];
}

/** Every return on a sale, newest first. Callers must already have checked access to the sale. */
export async function getSaleReturns(saleId: number): Promise<SaleReturnRecord[]> {
  const heads = await db
    .select({
      id: saleReturns.id,
      createdAt: saleReturns.createdAt,
      refundMethod: saleReturns.refundMethod,
      refundAmount: saleReturns.refundAmount,
      reason: saleReturns.reason,
      createdByName: user.name,
    })
    .from(saleReturns)
    .leftJoin(user, eq(user.id, saleReturns.createdBy))
    .where(eq(saleReturns.saleId, saleId))
    .orderBy(sql`${saleReturns.createdAt} DESC, ${saleReturns.id} DESC`);
  if (heads.length === 0) return [];

  const items = await db
    .select({
      returnId: saleReturnItems.returnId,
      saleItemId: saleReturnItems.saleItemId,
      productName: saleItems.productName,
      partNumber: saleItems.partNumber,
      quantity: saleReturnItems.quantity,
      refundAmount: saleReturnItems.refundAmount,
      restocked: saleReturnItems.restocked,
    })
    .from(saleReturnItems)
    .innerJoin(saleItems, eq(saleItems.id, saleReturnItems.saleItemId))
    .where(
      inArray(
        saleReturnItems.returnId,
        heads.map((h) => h.id),
      ),
    );

  return heads.map((h) => ({
    ...h,
    refundMethod: h.refundMethod as SaleReturnRecord['refundMethod'],
    createdByName: h.createdByName ?? 'Unknown',
    items: items
      .filter((i) => i.returnId === h.id)
      .map((i) => ({
        saleItemId: i.saleItemId,
        productName: i.productName,
        partNumber: i.partNumber,
        quantity: i.quantity,
        refundAmount: i.refundAmount,
        restocked: i.restocked,
      })),
  }));
}

// Activity log: recorded once the return is saved
export async function executeCreateReturn(
  ...args: Parameters<typeof executeCreateReturnUnlogged>
): ReturnType<typeof executeCreateReturnUnlogged> {
  const res = await executeCreateReturnUnlogged(...args);
  if (res.success && res.data) {
    const input = args[0] as { saleId: number; refundMethod: string; reason?: string; items: Array<{ quantity: number; restock: boolean }> };
    const qty = input.items.reduce((n, i) => n + i.quantity, 0);
    const bill = await saleLabel(input.saleId);
    await logActivity(args[1], {
      action: 'return.create',
      area: 'returns',
      entityId: bill,
      summary: `Return on ${bill}: ${qty} item${qty === 1 ? '' : 's'}, refund ${rs(res.data.refundAmount)} by ${input.refundMethod}${input.reason ? `: "${input.reason.trim()}"` : ''}`,
    });
  }
  return res;
}
