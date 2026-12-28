import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/src/db';
import { products, saleItems, stockMovements } from '@/src/db/schema';
import { executeCompleteSale, executeVoidSale } from '@/src/lib/sales-ops';
import { sales } from '@/src/db/schema';
import { setSaleChequeStatusOp } from '@/src/lib/sale-cheque';
import { createCustomerOp, getCustomerBalance } from '@/src/lib/customer-ops';
import { executeCreateReturn } from '@/src/lib/returns-ops';
import { executeCloseCashUp, executeOpenDay, getCashUpSummary, getDayCashFigures, getDayOpening } from '@/src/lib/cash-up-ops';
import { activityLog } from '@/src/db/schema';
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
        amountTendered: '50000.00',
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
        refundMethod: 'cash',
        reason: 'Returning the rest',
      },
      TEST_CASHIER,
    );
    expect(rest.data?.refundAmount).toBe('11435.29'); // 16200 - 4764.71
  });

  it('refunds go back the way the money came in', async () => {
    const card = await executeCompleteSale(
      { items: [{ productId: seed.product1Id, quantity: 2 }], paymentMethod: 'card', discountType: 'none', discountValue: '0' },
      TEST_CASHIER,
    );
    const [line] = await db.select().from(saleItems).where(eq(saleItems.saleId, card.data!.saleId));
    const ret = (refundMethod: 'cash' | 'card' | 'credit', who = TEST_CASHIER) =>
      executeCreateReturn(
        { saleId: card.data!.saleId, items: [{ saleItemId: line.id, quantity: 1, restock: true }], refundMethod, reason: 'Not needed' },
        who,
      );
    const asCash = await ret('cash', TEST_OWNER);
    expect(asCash.success).toBe(false);
    expect(asCash.error).toMatch(/paid by card/);
    expect((await ret('card')).success).toBe(true);

    const { saleId, lineFor } = await sell([{ productId: seed.product1Id, quantity: 1 }]);
    const cashAsCard = await executeCreateReturn(
      { saleId, items: [{ saleItemId: lineFor(seed.product1Id), quantity: 1, restock: true }], refundMethod: 'card', reason: 'x x x' },
      TEST_CASHIER,
    );
    expect(cashAsCard.success).toBe(false);
  });

  it('cheque sales: only the owner refunds them; a bounced cheque comes off what the customer owes', async () => {
    const c = await createCustomerOp({ name: 'Cheque Chaminda', priceLevel: 'retail' }, TEST_OWNER);
    const customerId = c.data!.id;
    const chq = await executeCompleteSale(
      {
        items: [{ productId: seed.product1Id, quantity: 2 }],
        paymentMethod: 'cheque',
        chequeNumber: '004455',
        chequeBank: 'BOC',
        chequeDate: getColomboDateString(),
        customerId,
        discountType: 'none',
        discountValue: '0',
      },
      TEST_CASHIER,
    );
    expect(chq.success).toBe(true);
    const saleId = chq.data!.saleId;
    const [line] = await db.select().from(saleItems).where(eq(saleItems.saleId, saleId));
    const ret = (refundMethod: 'cash' | 'card' | 'credit', who: typeof TEST_OWNER) =>
      executeCreateReturn({ saleId, items: [{ saleItemId: line.id, quantity: 1, restock: true }], refundMethod, reason: 'Not needed' }, who);

    const byCashier = await ret('cash', TEST_CASHIER);
    expect(byCashier.error).toMatch(/Only the owner/);

    // Bounced: the bill is owed again, and a return comes off that, not out of the drawer
    expect((await setSaleChequeStatusOp(saleId, 'bounced', TEST_OWNER)).success).toBe(true);
    expect((await getCustomerBalance(customerId)).toFixed(2)).toBe('10000.00');
    expect((await ret('cash', TEST_OWNER)).success).toBe(false);
    expect((await ret('credit', TEST_OWNER)).success).toBe(true);
    expect((await getCustomerBalance(customerId)).toFixed(2)).toBe('5000.00');

    // Cleared again: back to paid
    await setSaleChequeStatusOp(saleId, 'cleared', TEST_OWNER);
    expect((await ret('cash', TEST_OWNER)).success).toBe(true);
  });

  it("a cashier returns only today's own sales, and only back to stock", async () => {
    const { saleId, lineFor } = await sell([{ productId: seed.product1Id, quantity: 3 }]);
    const item = (restock: boolean) => [{ saleItemId: lineFor(seed.product1Id), quantity: 1, restock }];

    const damaged = await executeCreateReturn({ saleId, items: item(false), refundMethod: 'cash', reason: 'Broken' }, TEST_CASHIER);
    expect(damaged.error).toMatch(/Only the owner can write items off/);
    expect((await executeCreateReturn({ saleId, items: item(false), refundMethod: 'cash', reason: 'Broken' }, TEST_OWNER)).success).toBe(true);

    await db.update(sales).set({ createdAt: new Date(Date.now() - 2 * 86_400_000) }).where(eq(sales.id, saleId));
    const old = await executeCreateReturn({ saleId, items: item(true), refundMethod: 'cash', reason: 'Late' }, TEST_CASHIER);
    expect(old.error).toMatch(/earlier day/);
    expect((await executeCreateReturn({ saleId, items: item(true), refundMethod: 'cash', reason: 'Late' }, TEST_OWNER)).success).toBe(true);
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

    // A cashier can't set the float: theirs is ignored and the owner's last float (none yet: 0) is used
    const closed = await executeCloseCashUp({ openingFloat: '2000', countedCash: '4900' }, TEST_CASHIER, today);
    expect(closed.success).toBe(true);
    expect(closed.data?.openingFloat).toBe('0.00');
    expect(closed.data?.expectedCash).toBe('5000.00');
    expect(closed.data?.difference).toBe('-100.00');

    const again = await executeCloseCashUp({ countedCash: '5000' }, TEST_CASHIER, today);
    expect(again.success).toBe(false);

    // The owner sets the float when recounting; commas are fine
    const recount = await executeCloseCashUp({ openingFloat: '2,000', countedCash: 'Rs. 7,000.00' }, TEST_OWNER, today);
    expect(recount.success).toBe(true);
    expect(recount.data?.openingFloat).toBe('2000.00');
    expect(recount.data?.difference).toBe('0.00');

    // The cashier's view of the day is blind
    const blind = await getCashUpSummary(today, { blind: true });
    expect(blind.figures).toBeNull();
    expect(blind.closed?.countedCash).toBe('7000.00');
    expect(blind.closed?.expectedCash).toBe('0.00');
    expect(blind.closed?.difference).toBe('0.00');
    expect(blind.suggestedFloat).toBe('0.00');
  });

  it('start of day: the opening balance is set once, then the cash-up counts from it', async () => {
    const today = getColomboDateString();

    expect((await executeOpenDay({ openingFloat: 'abc' }, TEST_CASHIER, today)).success).toBe(false);

    const opened = await executeOpenDay({ openingFloat: '3,000' }, TEST_CASHIER, today);
    expect(opened.success).toBe(true);
    expect(opened.data?.openingFloat).toBe('3000.00');

    // Only the owner can change it once it is set
    const cashierAgain = await executeOpenDay({ openingFloat: '1000' }, TEST_CASHIER, today);
    expect(cashierAgain.success).toBe(false);
    expect(cashierAgain.error).toMatch(/already set/);

    await sell([{ productId: seed.product1Id, quantity: 2 }]); // 10000 cash
    const summary = await getCashUpSummary(today);
    expect(summary.opening?.openingFloat).toBe('3000.00');

    // The cashier's close uses the morning's balance
    const closed = await executeCloseCashUp({ countedCash: '13000' }, TEST_CASHIER, today);
    expect(closed.success).toBe(true);
    expect(closed.data?.openingFloat).toBe('3000.00');
    expect(closed.data?.expectedCash).toBe('13000.00');
    expect(closed.data?.difference).toBe('0.00');

    // Once closed it can't be changed from the start-of-day card; the owner's recount sets it
    const late = await executeOpenDay({ openingFloat: '2000' }, TEST_OWNER, today);
    expect(late.success).toBe(false);
    expect(late.error).toMatch(/already closed/);

    const recount = await executeCloseCashUp({ openingFloat: '2500', countedCash: '12500' }, TEST_OWNER, today);
    expect(recount.data?.expectedCash).toBe('12500.00');
    expect((await getDayOpening(today))?.openingFloat).toBe('2500.00');
  });

  it('start of day: the owner can change the balance, it is logged, and the next day suggests it', async () => {
    const day = '2026-01-05';
    expect((await executeOpenDay({ openingFloat: '1000' }, TEST_CASHIER, day)).success).toBe(true);
    const changed = await executeOpenDay({ openingFloat: '1500' }, TEST_OWNER, day);
    expect(changed.success).toBe(true);
    expect(changed.data?.openingFloat).toBe('1500.00');

    const log = await db.select().from(activityLog).where(eq(activityLog.entityId, day));
    expect(log.map((e) => e.action)).toEqual(['cashup.open', 'cashup.open_change']);
    expect(log[1].summary).toContain('to Rs. 1,500.00');

    const nextDay = await getCashUpSummary('2026-01-06');
    expect(nextDay.opening).toBeNull();
    expect(nextDay.suggestedFloat).toBe('1500.00');

    // A day nobody opened closes with the last balance used
    const closed = await executeCloseCashUp({ countedCash: '1500' }, TEST_CASHIER, '2026-01-06');
    expect(closed.data?.openingFloat).toBe('1500.00');
    expect(closed.data?.difference).toBe('0.00');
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
