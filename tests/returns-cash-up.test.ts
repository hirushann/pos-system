import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/src/db';
import { products, saleItems, stockMovements } from '@/src/db/schema';
import { executeCompleteSale, executeVoidSale } from '@/src/lib/sales-ops';
import { executeCreateReturn } from '@/src/lib/returns-ops';
import { executeCloseCashUp, getDayCashFigures } from '@/src/lib/cash-up-ops';
import { getColomboDateString } from '@/src/lib/dates';
import { getDailySalesReport, getSalesByCashier } from '@/src/data/reports';
import { resetTestDatabase, TEST_CASHIER, TEST_OWNER, type TestSeedData } from './test-helper';

describe('Customer returns and end-of-day cash-up (pos_test)', () => {
  let seed: TestSeedData;

  beforeEach(async () => {
    seed = await resetTestDatabase();
  });

  async function sell(items: { productId: number; quantity: number }[], discount = '0', who = TEST_CASHIER) {
    const res = await executeCompleteSale(
      {
        items,
        paymentMethod: 'cash',
        amountTendered: '100000.00',
        discountType: discount === '0' ? 'none' : 'amount',
        discountValue: discount,
      },
      who,
    );
    expect(res.success).toBe(true);
    const lines = await db.select().from(saleItems).where(eq(saleItems.saleId, res.data!.saleId));
    const lineFor = (productId: number) => lines.find((l) => l.productId === productId)!.id;
    return { saleId: res.data!.saleId, lineFor };
  }

  const stockOf = async (id: number) =>
    (await db.select({ q: products.stockQty }).from(products).where(eq(products.id, id)))[0].q;

  it('partial return refunds the line, restocks it and writes a return movement', async () => {
    const { saleId, lineFor } = await sell([{ productId: seed.product1Id, quantity: 3 }]);
    expect(await stockOf(seed.product1Id)).toBe(7);

    const res = await executeCreateReturn(
      { saleId, items: [{ saleItemId: lineFor(seed.product1Id), quantity: 1, restock: true }], refundMethod: 'cash', reason: 'Wrong part' },
      TEST_CASHIER,
    );
    expect(res.success).toBe(true);
    expect(res.data?.refundAmount).toBe('5000.00');
    expect(await stockOf(seed.product1Id)).toBe(8);

    const moves = await db.select().from(stockMovements).where(eq(stockMovements.reason, 'return'));
    expect(moves).toHaveLength(1);
    expect(moves[0].changeQty).toBe(1);
    expect(moves[0].qtyAfter).toBe(8);
  });

  it('refuses returning more than is left, and a damaged return does not restock', async () => {
    const { saleId, lineFor } = await sell([{ productId: seed.product1Id, quantity: 2 }]);
    const line = lineFor(seed.product1Id);

    const damaged = await executeCreateReturn(
      { saleId, items: [{ saleItemId: line, quantity: 1, restock: false }], refundMethod: 'cash', reason: 'Broken in box' },
      TEST_OWNER,
    );
    expect(damaged.success).toBe(true);
    expect(await stockOf(seed.product1Id)).toBe(8);

    const tooMany = await executeCreateReturn(
      { saleId, items: [{ saleItemId: line, quantity: 2, restock: true }], refundMethod: 'cash', reason: 'Second try' },
      TEST_OWNER,
    );
    expect(tooMany.success).toBe(false);
    expect(tooMany.error).toMatch(/Only 1/);
  });

  it("a cashier cannot return another person's sale, and a returned sale cannot be voided", async () => {
    const { saleId, lineFor } = await sell([{ productId: seed.product1Id, quantity: 1 }], '0', TEST_OWNER);
    const item = { saleItemId: lineFor(seed.product1Id), quantity: 1, restock: true };

    const forbidden = await executeCreateReturn({ saleId, items: [item], refundMethod: 'cash', reason: 'Not mine' }, TEST_CASHIER);
    expect(forbidden.success).toBe(false);
    expect(forbidden.error).toMatch(/Forbidden/);

    expect((await executeCreateReturn({ saleId, items: [item], refundMethod: 'cash', reason: 'Changed mind' }, TEST_OWNER)).success).toBe(true);

    const voided = await executeVoidSale({ saleId, reason: 'Trying to void after a return' }, TEST_OWNER);
    expect(voided.success).toBe(false);
  });

  it('shares the discount across lines and a full return refunds exactly the sale total', async () => {
    // 2 x 5000 + 1 x 7000 = 17000, less 800 (cashier cap is 5%) = 16200
    const { saleId, lineFor } = await sell(
      [
        { productId: seed.product1Id, quantity: 2 },
        { productId: seed.product2Id, quantity: 1 },
      ],
      '800',
    );

    const first = await executeCreateReturn(
      { saleId, items: [{ saleItemId: lineFor(seed.product1Id), quantity: 1, restock: true }], refundMethod: 'cash', reason: 'One too many' },
      TEST_CASHIER,
    );
    expect(first.data?.refundAmount).toBe('4764.71'); // 5000 x 16200/17000

    const rest = await executeCreateReturn(
      {
        saleId,
        items: [
          { saleItemId: lineFor(seed.product1Id), quantity: 1, restock: true },
          { saleItemId: lineFor(seed.product2Id), quantity: 1, restock: true },
        ],
        refundMethod: 'card',
        reason: 'Returning the rest',
      },
      TEST_CASHIER,
    );
    expect(rest.data?.refundAmount).toBe('11435.29'); // 16200 - 4764.71
  });

  it('cash-up: expected = float + cash sales - cash refunds; only the owner can recount', async () => {
    const { saleId, lineFor } = await sell([{ productId: seed.product1Id, quantity: 2 }]); // 10000 cash
    await executeCreateReturn(
      { saleId, items: [{ saleItemId: lineFor(seed.product1Id), quantity: 1, restock: true }], refundMethod: 'cash', reason: 'Wrong size' },
      TEST_CASHIER,
    );

    const today = getColomboDateString();
    const figures = await getDayCashFigures(today);
    expect(figures.cashSales).toBe('10000.00');
    expect(figures.cashRefunds).toBe('5000.00');

    const closed = await executeCloseCashUp({ openingFloat: '2000', countedCash: '6900' }, TEST_CASHIER, today);
    expect(closed.success).toBe(true);
    expect(closed.data?.expectedCash).toBe('7000.00');
    expect(closed.data?.difference).toBe('-100.00');

    const again = await executeCloseCashUp({ openingFloat: '2000', countedCash: '7000' }, TEST_CASHIER, today);
    expect(again.success).toBe(false);

    const recount = await executeCloseCashUp({ openingFloat: '2000', countedCash: '7000' }, TEST_OWNER, today);
    expect(recount.success).toBe(true);
    expect(recount.data?.difference).toBe('0.00');
  });

  it('reports are net of refunds on the day of the return', async () => {
    const { saleId, lineFor } = await sell([{ productId: seed.product1Id, quantity: 2 }]); // 10000, cost 6000
    await executeCreateReturn(
      { saleId, items: [{ saleItemId: lineFor(seed.product1Id), quantity: 1, restock: true }], refundMethod: 'cash', reason: 'Not needed' },
      TEST_OWNER,
    );

    const [day] = await getDailySalesReport();
    expect(day.revenue).toBe('5000.00');
    expect(day.refunds).toBe('5000.00');
    expect(day.cash).toBe('5000.00');
    expect(day.profit).toBe('2000.00'); // 4000 margin - (5000 refund - 3000 cost back on the shelf)

    // Refund comes off the cashier who made the sale, not the owner who processed it
    const cashiers = await getSalesByCashier();
    expect(cashiers).toHaveLength(1);
    expect(cashiers[0].cashierId).toBe(TEST_CASHIER.id);
    expect(cashiers[0].totalRevenue).toBe('5000.00');
  });
});
