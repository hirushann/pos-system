import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/src/db';
import { products, stockMovements } from '@/src/db/schema';
import { executeCompleteSale } from '@/src/lib/sales-ops';
import { deleteOrDeactivateProduct } from '@/src/lib/products-ops';
import {
  cancelStockTakeOp,
  completeStockTakeOp,
  getCountSheet,
  getVarianceReport,
  saveCountOp,
  startStockTakeOp,
} from '@/src/lib/stocktake-ops';
import { resetTestDatabase, TEST_CASHIER, TEST_OWNER, type TestSeedData } from './test-helper';

// deleteOrDeactivateProduct is an action: sign in as the owner and skip Next's page cache
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/src/lib/auth-guards', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/src/lib/auth-guards')>()),
  requireUser: async () => ({ user: { ...TEST_OWNER, banned: false, mustChangePassword: false }, session: {} }),
}));

const cashSale = (productId: number, qty: number) => ({
  items: [{ productId, quantity: qty }],
  paymentMethod: 'cash' as const,
  amountTendered: '50000',
  discountType: 'none' as const,
  discountValue: '0',
});

describe('stock-take (pos_test)', () => {
  let seed: TestSeedData;
  beforeEach(async () => {
    seed = await resetTestDatabase();
  });

  it('applies counts, records movements and reports missing stock at cost', async () => {
    expect((await startStockTakeOp(TEST_CASHIER, 'x')).success).toBe(false); // owner starts it
    const start = await startStockTakeOp(TEST_OWNER, 'Month end');
    expect(start.success).toBe(true);
    const id = start.success ? start.data!.id : 0;
    expect((await startStockTakeOp(TEST_OWNER)).success).toBe(false); // one open at a time

    // Cashiers can count; product1 has 10 on the system, product2 has 1.
    expect((await saveCountOp(TEST_CASHIER, id, seed.product1Id, 7)).success).toBe(true);
    expect((await saveCountOp(TEST_CASHIER, id, seed.product2Id, 2)).success).toBe(true);
    expect((await saveCountOp(TEST_CASHIER, id, seed.product3Id, -1)).success).toBe(false);
    expect((await saveCountOp(TEST_CASHIER, id, seed.product3Id, 1.5)).success).toBe(false);

    const sheet = await getCountSheet(id, { show: 'uncounted' });
    expect(sheet.rows.map((r) => r.productId)).toEqual([seed.product3Id]);
    expect(sheet.rows[0].systemQty).toBe(0);
    expect(sheet.countedTotal).toBe(2);
    expect(sheet.activeTotal).toBe(3);
    // Staff count blind: the system figure is not sent to them
    const blind = await getCountSheet(id, { blind: true });
    expect(blind.rows.every((r) => r.systemQty === null)).toBe(true);

    // A sale after the shelf was counted (3 short then): applying must not undo it.
    const sale = await executeCompleteSale(cashSale(seed.product1Id, 1), TEST_CASHIER); // 10 -> 9
    expect(sale.success).toBe(true);

    expect((await completeStockTakeOp(TEST_CASHIER, id)).success).toBe(false); // owner only
    const done = await completeStockTakeOp(TEST_OWNER, id);
    expect(done.success).toBe(true);
    if (!done.success) return;
    expect(done.data!.adjusted).toBe(2);
    expect(done.data!.missingValue).toBe('9000.00'); // 3 short x 3000 cost
    expect(done.data!.extraValue).toBe('4000.00'); // 1 extra x 4000 cost

    const [p1] = await db.select({ q: products.stockQty }).from(products).where(eq(products.id, seed.product1Id));
    expect(p1.q).toBe(6); // 9 after the sale, less the 3 found missing
    const [p2] = await db.select({ q: products.stockQty }).from(products).where(eq(products.id, seed.product2Id));
    expect(p2.q).toBe(2);
    const moves = await db.select().from(stockMovements).where(eq(stockMovements.reason, 'stocktake'));
    expect(moves.map((m) => m.changeQty).sort()).toEqual([-3, 1]);
    expect(moves.find((m) => m.changeQty === -3)?.qtyAfter).toBe(6);

    const report = await getVarianceReport(id);
    expect(report.differences[0].diff).toBe(-3);
    expect(report.differences[0].expectedQty).toBe(10);
    expect(report.missingValue).toBe('9000.00');
    expect((await saveCountOp(TEST_CASHIER, id, seed.product1Id, 1)).success).toBe(false); // closed
  });

  it('fixes stock that went below zero (e.g. after offline sales)', async () => {
    await db.update(products).set({ stockQty: -2 }).where(eq(products.id, seed.product3Id));
    const start = await startStockTakeOp(TEST_OWNER);
    const id = start.success ? start.data!.id : 0;
    await saveCountOp(TEST_CASHIER, id, seed.product3Id, 0);
    const done = await completeStockTakeOp(TEST_OWNER, id);
    expect(done.success && done.data!.adjusted).toBe(1);
    const [p3] = await db.select({ q: products.stockQty }).from(products).where(eq(products.id, seed.product3Id));
    expect(p3.q).toBe(0);
  });

  it('cancelling leaves stock alone, and a counted product can still be deleted', async () => {
    const start = await startStockTakeOp(TEST_OWNER);
    const id = start.success ? start.data!.id : 0;
    expect((await completeStockTakeOp(TEST_OWNER, id)).success).toBe(false); // nothing counted
    await saveCountOp(TEST_CASHIER, id, seed.product3Id, 4);
    expect((await cancelStockTakeOp(TEST_CASHIER, id)).success).toBe(false);
    expect((await cancelStockTakeOp(TEST_OWNER, id)).success).toBe(true);
    const [p3] = await db.select({ q: products.stockQty }).from(products).where(eq(products.id, seed.product3Id));
    expect(p3.q).toBe(0);

    const del = await deleteOrDeactivateProduct(seed.product3Id);
    expect(del.success).toBe(true);
    expect(del.success && del.data?.actionTaken).toBe('deleted');
  });
});
