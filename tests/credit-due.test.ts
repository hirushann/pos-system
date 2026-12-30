import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/src/db';
import { customers, sales } from '@/src/db/schema';
import { executeCompleteSale, executeGetSaleReceiptData } from '@/src/lib/sales-ops';
import {
  createCustomerOp,
  getCreditDueSummary,
  getCustomerDetail,
  getSaleCreditStatus,
  recordCustomerPaymentOp,
  updateCustomerOp,
} from '@/src/lib/customer-ops';
import {
  defaultDueDate,
  dueDateProblem,
  openBills,
  summarizeCreditDue,
  type CreditBill,
} from '@/src/lib/credit-due';
import { addDays } from '@/src/lib/supplier-payables';
import { getColomboDateString } from '@/src/lib/dates';
import { getDayCashFigures } from '@/src/lib/cash-up-ops';
import { getPaginatedSales } from '@/src/data/sales';
import { resetTestDatabase, TEST_CASHIER, TEST_OWNER, type TestSeedData } from './test-helper';

const bill = (saleId: number, billDate: string, dueDate: string | null, total: string, returned = '0'): CreditBill => ({
  saleId,
  receiptNumber: `INV-${saleId}`,
  billDate,
  dueDate,
  total,
  returnedToCredit: returned,
});

describe('due dates on customer credit', () => {
  it('takes the due date from the days to pay, and checks a typed one', () => {
    expect(defaultDueDate('2026-12-21', 30)).toBe('2027-01-20');
    expect(defaultDueDate('2026-12-21', 0)).toBe('2026-12-21');
    expect(defaultDueDate('2026-12-21', undefined)).toBe('2027-01-20');
    expect(dueDateProblem('2026-12-28', '2026-12-21')).toBeNull();
    expect(dueDateProblem('2026-12-21', '2026-12-21')).toBeNull();
    expect(dueDateProblem('2026-12-20', '2026-12-21')).toMatch(/before the bill date/);
    expect(dueDateProblem('2028-01-01', '2026-12-21')).toMatch(/at most 365 days/);
    expect(dueDateProblem('21/12/2026', '2026-12-21')).toMatch(/as a date/);
  });

  it('payments clear the oldest bills first; a return comes off its own bill', () => {
    const today = '2026-12-21';
    const bills = [
      bill(2, '2026-11-25', '2026-12-10', '3000.00'),
      bill(1, '2026-11-01', '2026-12-01', '5000.00'),
      bill(3, '2026-12-20', '2027-01-19', '4000.00', '1000.00'),
    ];
    // 6000 paid: bill 1 (5000) is cleared, 1000 off bill 2
    const open = openBills(bills, '6000', today);
    expect(open.map((b) => [b.saleId, b.unpaid, b.overdue, b.daysLate])).toEqual([
      [2, '2000.00', true, 11],
      [3, '3000.00', false, 0],
    ]);
    // Paid in full (or in advance): nothing open
    expect(openBills(bills, '20000', today)).toEqual([]);
    // Due today is not overdue yet
    expect(openBills([bill(9, '2026-12-14', today, '100.00')], '0', today)[0]).toMatchObject({ overdue: false, daysLate: 0 });
    // A bounced cheque (no due date) was due the day it was given
    expect(openBills([bill(8, '2026-12-11', null, '700.00')], '0', today)[0]).toMatchObject({ dueDate: '2026-12-11', daysLate: 10 });
  });

  it('a payment taken against a bill clears that bill first; anything over goes to the oldest', () => {
    const today = '2026-12-21';
    const bills = [
      bill(1, '2026-11-01', '2026-12-01', '5000.00'),
      { ...bill(2, '2026-12-20', '2027-01-19', '3000.00'), paidToBill: '3000.00' },
    ];
    // 3000 paid against bill 2 clears it, though bill 1 is older
    expect(openBills(bills, '3000', today).map((b) => [b.saleId, b.unpaid])).toEqual([[1, '5000.00']]);
    // Plus 1000 paid on the customer's page: that goes to the oldest
    expect(openBills(bills, '4000', today).map((b) => [b.saleId, b.unpaid])).toEqual([[1, '4000.00']]);
    // Bill 2 was later returned down to 1000: the 2000 over it goes to the oldest
    const returned = [bills[0], { ...bills[1], returnedToCredit: '2000.00' }];
    expect(openBills(returned, '3000', today).map((b) => [b.saleId, b.unpaid])).toEqual([[1, '3000.00']]);
  });

  it('rolls customers up: overdue, due within 7 days, everyone who owes with their next due date', () => {
    const today = '2026-12-21';
    const summary = summarizeCreditDue(
      [
        { customerId: 1, name: 'A Garage', phone: null, bills: openBills([bill(1, '2026-11-01', '2026-12-01', '5000.00')], '0', today) },
        { customerId: 2, name: 'B Motors', phone: '0771234567', bills: openBills([bill(2, '2026-12-20', '2026-12-25', '1500.00')], '0', today) },
        { customerId: 3, name: 'C Auto', phone: null, bills: openBills([bill(3, '2026-12-20', '2027-01-19', '800.00')], '0', today) },
        {
          customerId: 4,
          name: 'D Lanka',
          phone: null,
          bills: openBills([bill(4, '2026-12-01', '2026-12-18', '900.00'), bill(5, '2026-12-19', '2026-12-22', '100.00')], '0', today),
        },
      ],
      today,
    );
    expect(summary).toMatchObject({
      owed: '8300.00',
      customersOwing: 4,
      overdue: '5900.00',
      overdueCustomers: 2,
      dueSoon: '1600.00',
      dueSoonCustomers: 2,
    });
    // Everyone who owes is listed; C Auto, not due for a month, comes last
    expect(summary.customers.map((c) => [c.name, c.daysLate, c.owed, c.overdue, c.dueSoon, c.nextDueDate])).toEqual([
      ['A Garage', 20, '5000.00', '5000.00', '0.00', '2026-12-01'],
      ['D Lanka', 3, '1000.00', '900.00', '100.00', '2026-12-18'],
      ['B Motors', 0, '1500.00', '0.00', '1500.00', '2026-12-25'],
      ['C Auto', 0, '800.00', '0.00', '0.00', '2027-01-19'],
    ]);
  });
});

describe('due dates on credit sales (pos_test)', () => {
  let seed: TestSeedData;
  let customerId: number;
  const today = getColomboDateString(new Date());
  const creditSale = (extra: Record<string, unknown> = {}) => ({
    items: [{ productId: seed.product1Id, quantity: 1 }],
    paymentMethod: 'credit' as const,
    customerId,
    discountType: 'none' as const,
    discountValue: '0',
    ...extra,
  });

  beforeEach(async () => {
    seed = await resetTestDatabase();
    const res = await createCustomerOp(
      { name: 'Saman Garage', phone: '0771234567', priceLevel: 'retail', creditLimit: null, creditDays: '14' },
      TEST_OWNER,
    );
    expect(res.success).toBe(true);
    customerId = res.data!.id;
  });

  it("a credit bill is due after the customer's days to pay, or on the date the cashier picks", async () => {
    const usual = await executeCompleteSale(creditSale(), TEST_CASHIER);
    expect(usual.success).toBe(true);
    expect(usual.data!.dueDate).toBe(addDays(today, 14));

    const picked = await executeCompleteSale(creditSale({ dueDate: addDays(today, 3) }), TEST_CASHIER);
    expect(picked.data!.dueDate).toBe(addDays(today, 3));
    const receipt = await executeGetSaleReceiptData(picked.data!.saleId);
    expect(receipt!.sale.dueDate).toBe(addDays(today, 3));

    const past = await executeCompleteSale(creditSale({ dueDate: addDays(today, -1) }), TEST_CASHIER);
    expect(past.success).toBe(false);
    expect(past.error).toMatch(/before the bill date/);

    // Cash sales have no due date, even if one is sent
    const cash = await executeCompleteSale(
      { ...creditSale({ dueDate: addDays(today, 3) }), paymentMethod: 'cash', amountTendered: '50000' },
      TEST_CASHIER,
    );
    expect(cash.data!.dueDate).toBeNull();
    const [row] = await db.select({ dueDate: sales.dueDate }).from(sales).where(eq(sales.id, cash.data!.saleId));
    expect(row.dueDate).toBeNull();
  });

  it('only the owner sets days to pay; a cashier-made customer gets 30', async () => {
    const byCashier = await createCustomerOp({ name: 'Walk In', phone: null, creditDays: '90' }, TEST_CASHIER);
    const [c] = await db.select({ creditDays: customers.creditDays }).from(customers).where(eq(customers.id, byCashier.data!.id));
    expect(c.creditDays).toBe(30);

    const bad = await updateCustomerOp(customerId, { name: 'Saman Garage', creditDays: '400' }, TEST_OWNER);
    expect(bad.success).toBe(false);
    expect(bad.fieldErrors?.creditDays).toMatch(/at most 365/);
  });

  it('the dashboard shows overdue bills less what has been paid', async () => {
    const first = await executeCompleteSale(creditSale(), TEST_CASHIER);
    const second = await executeCompleteSale(creditSale(), TEST_CASHIER);
    const total = Number(first.data!.total);
    // The first bill was due 5 days ago
    await db.update(sales).set({ dueDate: addDays(today, -5) }).where(eq(sales.id, first.data!.saleId));

    let summary = await getCreditDueSummary(today);
    expect(summary.overdue).toBe(total.toFixed(2));
    expect(summary.customers[0]).toMatchObject({ customerId, daysLate: 5, overdueBills: 1 });

    // Part payment comes off the overdue (oldest) bill
    const paid = await recordCustomerPaymentOp({ customerId, amount: String(total / 2), method: 'cash' }, TEST_CASHIER);
    expect(paid.success).toBe(true);
    summary = await getCreditDueSummary(today);
    expect(summary.overdue).toBe((total / 2).toFixed(2));
    expect(summary.owed).toBe((total * 1.5).toFixed(2));

    const detail = await getCustomerDetail(customerId);
    expect(detail!.openBills.map((b) => [b.saleId, b.overdue])).toEqual([
      [first.data!.saleId, true],
      [second.data!.saleId, false],
    ]);

    // Paying the rest of the first bill clears the overdue
    await recordCustomerPaymentOp({ customerId, amount: String(total / 2), method: 'cash' }, TEST_CASHIER);
    summary = await getCreditDueSummary(today);
    expect(summary.overdue).toBe('0.00');
    expect(summary.overdueCustomers).toBe(0);
  });
});

describe('paying a credit bill from its sale (pos_test)', () => {
  let seed: TestSeedData;
  let customerId: number;
  const today = getColomboDateString(new Date());
  const creditSale = () =>
    executeCompleteSale(
      {
        items: [{ productId: seed.product1Id, quantity: 1 }],
        paymentMethod: 'credit' as const,
        customerId,
        discountType: 'none' as const,
        discountValue: '0',
      },
      TEST_CASHIER,
    );

  beforeEach(async () => {
    seed = await resetTestDatabase();
    const res = await createCustomerOp({ name: 'Dilshan', phone: '0711234567', creditLimit: null }, TEST_OWNER);
    customerId = res.data!.id;
  });

  it('clears that bill, shows on the sale and in the sales list, and its cash goes to the cash-up', async () => {
    const older = await creditSale();
    const newer = await creditSale();
    const total = Number(newer.data!.total);
    const newerId = newer.data!.saleId;

    // Credit sales show on the cash-up for reference; no cash came in yet
    let figures = await getDayCashFigures(today);
    expect(figures.creditSalesCount).toBe(2);
    expect(figures.creditSales).toBe((total * 2).toFixed(2));
    expect(figures.cashReceived).toBe('0.00');

    // Part payment on the newer bill
    const part = await recordCustomerPaymentOp(
      { customerId, saleId: newerId, amount: String(total / 2), method: 'cash' },
      TEST_CASHIER,
    );
    expect(part.success).toBe(true);
    let status = await getSaleCreditStatus(newerId);
    expect(status).toMatchObject({ unpaid: (total / 2).toFixed(2), customerOwes: (total * 1.5).toFixed(2) });
    expect(status!.payments.map((p) => p.amount)).toEqual([(total / 2).toFixed(2)]);
    // The older bill is untouched
    expect((await getSaleCreditStatus(older.data!.saleId))!.unpaid).toBe(total.toFixed(2));

    // More than is unpaid on the bill is refused
    const tooMuch = await recordCustomerPaymentOp(
      { customerId, saleId: newerId, amount: String(total), method: 'cash' },
      TEST_CASHIER,
    );
    expect(tooMuch.success).toBe(false);
    expect(tooMuch.error).toMatch(/unpaid on/);

    // The rest pays it in full
    await recordCustomerPaymentOp({ customerId, saleId: newerId, amount: String(total / 2), method: 'cash' }, TEST_CASHIER);
    status = await getSaleCreditStatus(newerId);
    expect(status!.unpaid).toBe('0.00');
    const again = await recordCustomerPaymentOp({ customerId, saleId: newerId, amount: '1', method: 'cash' }, TEST_CASHIER);
    expect(again.error).toMatch(/already paid/);

    // The sales list shows which credit bills are paid
    const list = await getPaginatedSales({ paymentMethod: 'credit' }, TEST_OWNER);
    const unpaid = new Map(list.items.map((i) => [i.id, i.creditUnpaid]));
    expect(unpaid.get(newerId)).toBe('0.00');
    expect(unpaid.get(older.data!.saleId)).toBe(total.toFixed(2));

    // The cash taken is in today's cash-up
    figures = await getDayCashFigures(today);
    expect(figures.cashReceived).toBe(total.toFixed(2));

    // The customer's history names the bill
    const detail = await getCustomerDetail(customerId);
    expect(detail!.ledger.filter((e) => e.kind === 'payment').every((e) => e.reference === `For ${newer.data!.receiptNumber}`)).toBe(true);
  });

  it("refuses a bill that is not this customer's credit bill, and a cashier taking card", async () => {
    const sale = await creditSale();
    const other = await createCustomerOp({ name: 'Someone Else', phone: null }, TEST_OWNER);
    const wrong = await recordCustomerPaymentOp(
      { customerId: other.data!.id, saleId: sale.data!.saleId, amount: '10', method: 'cash' },
      TEST_OWNER,
    );
    expect(wrong.success).toBe(false);
    expect(wrong.error).toMatch(/not an unpaid credit bill/);

    const cash = await executeCompleteSale(
      {
        items: [{ productId: seed.product1Id, quantity: 1 }],
        paymentMethod: 'cash',
        amountTendered: '50000',
        customerId,
        discountType: 'none',
        discountValue: '0',
      },
      TEST_CASHIER,
    );
    expect(await getSaleCreditStatus(cash.data!.saleId)).toBeNull();
    const onCash = await recordCustomerPaymentOp({ customerId, saleId: cash.data!.saleId, amount: '10', method: 'cash' }, TEST_OWNER);
    expect(onCash.success).toBe(false);

    const card = await recordCustomerPaymentOp(
      { customerId, saleId: sale.data!.saleId, amount: '10', method: 'card' },
      TEST_CASHIER,
    );
    expect(card.success).toBe(false);
    expect(card.error).toMatch(/cash payments only/);
  });
});
