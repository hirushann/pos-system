import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/src/db';
import { brands, products, sales, saleItems, settings } from '@/src/db/schema';
import { executeCompleteSale, executeVoidSale, executeGetSaleReceiptData } from '@/src/lib/sales-ops';
import { executeCreateReturn } from '@/src/lib/returns-ops';
import { executeCloseCashUp, getDayCashFigures } from '@/src/lib/cash-up-ops';
import {
  createCustomerOp,
  updateCustomerOp,
  recordCustomerPaymentOp,
  deleteCustomerPaymentOp,
  deleteCustomerOp,
  getCustomerBalance,
  listCustomers,
  getCustomerDetail,
} from '@/src/lib/customer-ops';
import { priceForLevel } from '@/src/lib/price-levels';
import { searchCheckoutParts } from '@/src/data/checkout';
import { getPaginatedProducts } from '@/src/data/products';
import { getDailySalesReport, getSalesByCashier } from '@/src/data/reports';
import { getColomboDateString } from '@/src/lib/dates';
import { searchLocalCustomers } from '@/src/lib/offline/search';
import { setSaleChequeStatusOp } from '@/src/lib/sale-cheque';
import { resetTestDatabase, TEST_OWNER, TEST_CASHIER, type TestSeedData } from './test-helper';

const cashSale = (productId: number, qty: number, extra: Record<string, unknown> = {}) => ({
  items: [{ productId, quantity: qty }],
  paymentMethod: 'cash' as const,
  amountTendered: '50000',
  discountType: 'none' as const,
  discountValue: '0',
  ...extra,
});

const creditSale = (productId: number, qty: number, customerId: number) => ({
  ...cashSale(productId, qty, { customerId }),
  paymentMethod: 'credit' as const,
  amountTendered: null,
});

async function garage(limit: string | null = '20000') {
  const res = await createCustomerOp(
    { name: 'Saman Garage', phone: '0771234567', priceLevel: 'garage', creditLimit: limit },
    TEST_OWNER,
  );
  expect(res.success).toBe(true);
  return res.data!.id;
}

const balance = async (customerId: number) => (await getCustomerBalance(customerId)).toFixed(2);

describe('price levels', () => {
  it("uses the product's own level price, else retail less the shop default %", () => {
    const d = { garageDiscountPct: '10', wholesaleDiscountPct: '15' };
    const plain = { price: '5000', garagePrice: null, wholesalePrice: null };
    expect(priceForLevel(plain, 'retail', d)).toBe('5000.00');
    expect(priceForLevel(plain, 'garage', d)).toBe('4500.00');
    expect(priceForLevel(plain, 'wholesale', d)).toBe('4250.00');
    expect(priceForLevel({ ...plain, garagePrice: '4200' }, 'garage', d)).toBe('4200.00');
    // An own wholesale price does not change the garage price
    expect(priceForLevel({ ...plain, wholesalePrice: '3900' }, 'garage', d)).toBe('4500.00');
    // Rounded half-up to cents
    expect(priceForLevel({ price: '333.33', garagePrice: null, wholesalePrice: null }, 'wholesale', d)).toBe('283.33');
  });
});

describe('customers, price levels and credit sales (pos_test)', () => {
  let seed: TestSeedData;
  beforeEach(async () => {
    seed = await resetTestDatabase();
    await db.update(settings).set({ garageDiscountPct: '10.00', wholesaleDiscountPct: '15.00' }).where(eq(settings.id, 1));
  });

  it('a garage customer is charged their own garage price, computed on the server', async () => {
    const customerId = await garage();
    await db.update(products).set({ garagePrice: '4300.00' }).where(eq(products.id, seed.product1Id));
    const res = await executeCompleteSale(cashSale(seed.product1Id, 2, { customerId }), TEST_CASHIER);
    expect(res.success).toBe(true);
    expect(res.data!.total).toBe('8600.00');
    expect(res.data!.priceLevel).toBe('garage');
    const [sale] = await db.select().from(sales).where(eq(sales.id, res.data!.saleId));
    expect(sale.customerId).toBe(customerId);
    expect(sale.priceLevel).toBe('garage');
    expect(sale.customerName).toBe('Saman Garage');
    const [item] = await db.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
    expect(item.unitPrice).toBe('4300.00');
  });

  it('falls back to the shop default % when the product has no garage price', async () => {
    const customerId = await garage();
    const res = await executeCompleteSale(cashSale(seed.product1Id, 1, { customerId }), TEST_CASHIER);
    expect(res.data!.total).toBe('4500.00');
  });

  it('ignores a price sent from the till and charges the level price', async () => {
    const customerId = await garage();
    const tampered = {
      ...cashSale(seed.product1Id, 1, { customerId }),
      items: [{ productId: seed.product1Id, quantity: 1, unitPrice: '1.00', price: '1.00' }],
      subtotal: '1.00',
      total: '1.00',
    };
    const res = await executeCompleteSale(tampered as never, TEST_CASHIER);
    expect(res.success).toBe(true);
    expect(res.data!.total).toBe('4500.00');
    const [item] = await db.select().from(saleItems).where(eq(saleItems.saleId, res.data!.saleId));
    expect(item.unitPrice).toBe('4500.00');
  });

  it("the cashier's max discount still applies on top of the level price", async () => {
    const customerId = await garage();
    const over = await executeCompleteSale(
      cashSale(seed.product1Id, 1, { customerId, discountType: 'percent', discountValue: '10' }),
      TEST_CASHIER,
    );
    expect(over.success).toBe(false);
    const within = await executeCompleteSale(
      cashSale(seed.product1Id, 1, { customerId, discountType: 'percent', discountValue: '5' }),
      TEST_CASHIER,
    );
    expect(within.success).toBe(true);
    expect(within.data!.total).toBe('4275.00'); // 4500 less 5%
  });

  it('without a customer the sale is retail; only the owner can switch a walk-in to garage', async () => {
    const plain = await executeCompleteSale(cashSale(seed.product1Id, 1), TEST_CASHIER);
    expect(plain.data!.total).toBe('5000.00');
    expect(plain.data!.priceLevel).toBe('retail');

    const owner = await executeCompleteSale(cashSale(seed.product1Id, 1, { priceLevel: 'garage' }), TEST_OWNER);
    expect(owner.success).toBe(true);
    expect(owner.data!.total).toBe('4500.00');
    const cashier = await executeCompleteSale(cashSale(seed.product1Id, 1, { priceLevel: 'wholesale' }), TEST_CASHIER);
    expect(cashier.success).toBe(false);
    expect(cashier.error).toMatch(/Only the owner/);
  });

  it("a picked customer's own level wins over the walk-in switch", async () => {
    const customerId = await garage();
    const res = await executeCompleteSale(cashSale(seed.product1Id, 1, { customerId, priceLevel: 'wholesale' }), TEST_OWNER);
    expect(res.data!.priceLevel).toBe('garage');
    expect(res.data!.total).toBe('4500.00');
  });

  it('a credit sale within the limit adds to the balance; over the limit is refused; a void takes it off', async () => {
    const customerId = await garage('10000');
    const first = await executeCompleteSale(creditSale(seed.product1Id, 2, customerId), TEST_CASHIER);
    expect(first.success).toBe(true);
    expect(first.data!.paymentMethod).toBe('credit');
    expect(first.data!.customerBalance).toBe('9000.00');
    expect(await balance(customerId)).toBe('9000.00');

    // The bill shows the customer's record and what they owe after the sale
    const receipt = await executeGetSaleReceiptData(first.data!.saleId);
    expect(receipt!.sale.customerName).toBe('Saman Garage');
    expect(receipt!.sale.customerPhone).toBe('0771234567');
    expect(receipt!.sale.customerBalanceAfter).toBe('9000.00');
    expect(receipt!.sale.priceLevel).toBe('garage');

    const over = await executeCompleteSale(creditSale(seed.product1Id, 1, customerId), TEST_CASHIER);
    expect(over.success).toBe(false);
    expect(over.error).toMatch(/credit limit/i);
    const [p] = await db.select({ q: products.stockQty }).from(products).where(eq(products.id, seed.product1Id));
    expect(p.q).toBe(8); // the refused sale did not touch stock

    const voided = await executeVoidSale({ saleId: first.data!.saleId, reason: 'Wrong customer' }, TEST_OWNER);
    expect(voided.success).toBe(true);
    expect(await balance(customerId)).toBe('0.00');
  });

  it('credit needs a customer; a cashier-made customer gets retail and no credit', async () => {
    const noCustomer = await executeCompleteSale(
      { ...cashSale(seed.product1Id, 1), paymentMethod: 'credit', amountTendered: null },
      TEST_CASHIER,
    );
    expect(noCustomer.success).toBe(false);
    expect(await db.select().from(sales)).toHaveLength(0);

    const c = await createCustomerOp({ name: 'Walk-in Kamal', priceLevel: 'wholesale', creditLimit: '' }, TEST_CASHIER);
    expect(c.success).toBe(true);
    const [row] = await listCustomers({ search: 'Kamal' });
    expect(row.priceLevel).toBe('retail');
    expect(row.creditLimit).toBe('0.00');
    const res = await executeCompleteSale(creditSale(seed.product1Id, 1, c.data!.id), TEST_CASHIER);
    expect(res.success).toBe(false);
    expect((await updateCustomerOp(c.data!.id, { name: 'x' }, TEST_CASHIER)).success).toBe(false);
  });

  it('a payment lowers the balance and cannot be more than is owed', async () => {
    const customerId = await garage(null); // no limit
    await executeCompleteSale(creditSale(seed.product1Id, 2, customerId), TEST_CASHIER);
    const pay = await recordCustomerPaymentOp({ customerId, amount: '5000', method: 'cash' }, TEST_CASHIER);
    expect(pay.success).toBe(true);
    expect(pay.data!.balance).toBe('4000.00');
    expect(await balance(customerId)).toBe('4000.00');
    const tooMuch = await recordCustomerPaymentOp({ customerId, amount: '4000.01', method: 'cash' }, TEST_CASHIER);
    expect(tooMuch.success).toBe(false);

    const [listed] = await listCustomers({ owingOnly: true });
    expect(listed.balance).toBe('4000.00');
    const detail = await getCustomerDetail(customerId);
    expect(detail!.ledger.map((l) => l.kind).sort()).toEqual(['payment', 'sale']);

    // Only the owner deletes a payment; the balance goes back up
    const paymentId = detail!.ledger.find((l) => l.kind === 'payment')!.id;
    expect((await deleteCustomerPaymentOp(paymentId, TEST_CASHIER)).success).toBe(false);
    expect((await deleteCustomerPaymentOp(paymentId, TEST_OWNER)).success).toBe(true);
    expect(await balance(customerId)).toBe('9000.00');
  });

  it('a return on a credit sale comes off the balance and must use the credit refund', async () => {
    const customerId = await garage(null);
    const sale = await executeCompleteSale(creditSale(seed.product1Id, 2, customerId), TEST_CASHIER);
    const [line] = await db.select().from(saleItems).where(eq(saleItems.saleId, sale.data!.saleId));

    const asCash = await executeCreateReturn(
      { saleId: sale.data!.saleId, items: [{ saleItemId: line.id, quantity: 1, restock: true }], refundMethod: 'cash', reason: 'x' },
      TEST_CASHIER,
    );
    expect(asCash.success).toBe(false);

    const ret = await executeCreateReturn(
      { saleId: sale.data!.saleId, items: [{ saleItemId: line.id, quantity: 1, restock: true }], refundMethod: 'credit', reason: 'Wrong part' },
      TEST_CASHIER,
    );
    expect(ret.success).toBe(true);
    expect(ret.data!.refundAmount).toBe('4500.00');
    expect(await balance(customerId)).toBe('4500.00');

    // Not a cash refund: the drawer is untouched
    const figures = await getDayCashFigures(getColomboDateString());
    expect(figures.cashRefunds).toBe('0.00');

    // Reports show credit net of credit refunds
    const [day] = await getDailySalesReport();
    expect(day.credit).toBe('4500.00');
    expect(day.cash).toBe('0.00');
    const [cashier] = await getSalesByCashier();
    expect(cashier.creditRevenue).toBe('4500.00');

    // A credit refund on a cash sale is refused
    const cash = await executeCompleteSale(cashSale(seed.product1Id, 1), TEST_CASHIER);
    const [cashLine] = await db.select().from(saleItems).where(eq(saleItems.saleId, cash.data!.saleId));
    const wrong = await executeCreateReturn(
      { saleId: cash.data!.saleId, items: [{ saleItemId: cashLine.id, quantity: 1, restock: true }], refundMethod: 'credit', reason: 'x' },
      TEST_CASHIER,
    );
    expect(wrong.success).toBe(false);
  });

  it('cash-up counts cash received from credit customers, but not credit sales', async () => {
    const customerId = await garage(null);
    await executeCompleteSale(creditSale(seed.product1Id, 2, customerId), TEST_CASHIER); // 9000 on account
    await executeCompleteSale(cashSale(seed.product2Id, 1), TEST_CASHIER); // 7000 cash
    await recordCustomerPaymentOp({ customerId, amount: '3000', method: 'cash' }, TEST_CASHIER);
    await recordCustomerPaymentOp({ customerId, amount: '1000', method: 'card' }, TEST_CASHIER); // not in the drawer

    const today = getColomboDateString();
    const figures = await getDayCashFigures(today);
    expect(figures.cashSales).toBe('7000.00');
    expect(figures.cashReceived).toBe('3000.00');

    // expected = float 2000 + cash sales 7000 + cash received 3000 - refunds 0
    const closed = await executeCloseCashUp({ openingFloat: '2000', countedCash: '12000' }, TEST_OWNER, today);
    expect(closed.success).toBe(true);
    expect(closed.data!.cashReceived).toBe('3000.00');
    expect(closed.data!.expectedCash).toBe('12000.00');
    expect(closed.data!.difference).toBe('0.00');
  });

  it('a credit bill paid the next day: no cash on the bill day, the payment is cash on the day it comes in', async () => {
    const customerId = await garage(null);
    const sale = await executeCompleteSale(creditSale(seed.product1Id, 1, customerId), TEST_CASHIER); // 4500 on account
    expect(sale.success).toBe(true);
    // The bill was made yesterday
    await db
      .update(sales)
      .set({ createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000) })
      .where(eq(sales.id, sale.data!.saleId));
    const today = getColomboDateString();
    const yesterday = getColomboDateString(new Date(Date.now() - 24 * 60 * 60 * 1000));

    const billDay = await getDayCashFigures(yesterday);
    expect(billDay.cashSales).toBe('0.00');
    expect(billDay.cashReceived).toBe('0.00');
    const closedBillDay = await executeCloseCashUp({ openingFloat: '2000', countedCash: '2000' }, TEST_OWNER, yesterday);
    expect(closedBillDay.data!.expectedCash).toBe('2000.00');

    // The customer pays it in cash today
    await recordCustomerPaymentOp({ customerId, amount: '4500', method: 'cash' }, TEST_CASHIER);
    expect(await balance(customerId)).toBe('0.00');
    const payDay = await getDayCashFigures(today);
    expect(payDay.cashSales).toBe('0.00');
    expect(payDay.cashReceived).toBe('4500.00');
    const closedPayDay = await executeCloseCashUp({ openingFloat: '2000', countedCash: '6500' }, TEST_OWNER, today);
    expect(closedPayDay.data!.expectedCash).toBe('6500.00');
    expect(closedPayDay.data!.difference).toBe('0.00');

    // Yesterday's closed cash-up is not changed by today's payment
    expect((await getDayCashFigures(yesterday)).cashReceived).toBe('0.00');
  });
});

describe('customer payments, phone numbers and bounced cheques (pos_test)', () => {
  let seed: TestSeedData;
  beforeEach(async () => {
    seed = await resetTestDatabase();
  });

  it('deleting a customer: an unused one is deleted, one with history is made inactive, cashiers cannot', async () => {
    const unused = await garage(null);
    expect((await deleteCustomerOp(unused, TEST_CASHIER)).success).toBe(false);
    const gone = await deleteCustomerOp(unused, TEST_OWNER);
    expect(gone).toMatchObject({ success: true, data: { actionTaken: 'deleted' } });
    expect((await getCustomerDetail(unused))).toBeNull();

    const used = (await createCustomerOp({ name: 'Nimal Wholesale', phone: '0715551234', priceLevel: 'wholesale', creditLimit: null }, TEST_OWNER)).data!.id;
    await executeCompleteSale(creditSale(seed.product1Id, 1, used), TEST_CASHIER);
    const kept = await deleteCustomerOp(used, TEST_OWNER);
    expect(kept).toMatchObject({ success: true, data: { actionTaken: 'deactivated' } });
    const detail = await getCustomerDetail(used);
    expect(detail!.customer.isActive).toBe(false);
    expect(await balance(used)).not.toBe('0.00'); // what they owe is kept
    expect((await deleteCustomerOp(999999, TEST_OWNER)).success).toBe(false);
  });

  it('a cashier records cash payments only; cheque and transfer need a reference; the history shows who', async () => {
    const id = await garage();
    expect((await executeCompleteSale(creditSale(seed.product1Id, 2, id), TEST_OWNER)).success).toBe(true);

    const fake = await recordCustomerPaymentOp({ customerId: id, amount: '5000', method: 'bank_transfer', reference: 'slip 1' }, TEST_CASHIER);
    expect(fake.success).toBe(false);
    expect(fake.error).toMatch(/cash payments only/);
    expect(await balance(id)).not.toBe('0.00');

    const noRef = await recordCustomerPaymentOp({ customerId: id, amount: '1000', method: 'cheque' }, TEST_OWNER);
    expect(noRef.fieldErrors?.reference).toBeDefined();

    expect((await recordCustomerPaymentOp({ customerId: id, amount: '1000', method: 'cash' }, TEST_CASHIER)).success).toBe(true);
    expect((await recordCustomerPaymentOp({ customerId: id, amount: '2000', method: 'bank_transfer', reference: 'TT-77' }, TEST_OWNER)).success).toBe(true);

    const detail = await getCustomerDetail(id);
    const payments = detail!.ledger.filter((l) => l.kind === 'payment').map((l) => l.by).sort();
    expect(payments).toEqual([TEST_CASHIER.name, TEST_OWNER.name].sort());
  });

  it('matches phone numbers however they are typed, and refuses the same number twice', async () => {
    const res = await createCustomerOp({ name: 'Dash Dinesh', phone: '077-123 4567' }, TEST_CASHIER);
    expect(res.success).toBe(true);

    for (const typed of ['0771234567', '+94 77 123 4567', '77 1234567']) {
      expect((await listCustomers({ search: typed })).map((c) => c.name)).toEqual(['Dash Dinesh']);
    }
    const local = [{ name: 'Dash Dinesh', phone: '077-123 4567' }, { name: 'Other', phone: '0711111111' }];
    expect(searchLocalCustomers(local, '0771234567').map((c) => c.name)).toEqual(['Dash Dinesh']);

    const twin = await createCustomerOp({ name: 'Dinesh again', phone: '+94771234567' }, TEST_CASHIER);
    expect(twin.success).toBe(false);
    expect(twin.fieldErrors?.phone).toMatch(/Dash Dinesh/);

    const other = await createCustomerOp({ name: 'Nuwan', phone: '0719999999' }, TEST_OWNER);
    const clash = await updateCustomerOp(other.data!.id, { name: 'Nuwan', phone: '0771234567' }, TEST_OWNER);
    expect(clash.success).toBe(false);
    // Saving a customer with their own number is fine
    expect((await updateCustomerOp(res.data!.id, { name: 'Dash Dinesh', phone: '0771234567' }, TEST_OWNER)).success).toBe(true);
  });

  it('a bounced cheque sale is owed again and shows as bounced in the history', async () => {
    const id = await garage();
    const sale = await executeCompleteSale(
      {
        ...cashSale(seed.product1Id, 1, { customerId: id }),
        paymentMethod: 'cheque',
        amountTendered: null,
        chequeNumber: '000777',
        chequeBank: 'HNB',
        chequeDate: getColomboDateString(),
      },
      TEST_CASHIER,
    );
    expect(sale.success).toBe(true);
    expect(await balance(id)).toBe('0.00');

    await setSaleChequeStatusOp(sale.data!.saleId, 'bounced', TEST_OWNER);
    const owed = await balance(id);
    expect(Number(owed)).toBeGreaterThan(0);
    const detail = await getCustomerDetail(id);
    expect(detail!.ledger.find((l) => l.kind === 'sale')?.bounced).toBe(true);
    expect(detail!.balance).toBe(owed);
  });
});

describe('search by brand and by rack/bin (pos_test)', () => {
  let seed: TestSeedData;
  beforeEach(async () => {
    seed = await resetTestDatabase();
    const [{ id: brandId }] = await db.insert(brands).values({ name: 'Bosch' }).$returningId();
    await db.update(products).set({ brandId }).where(eq(products.id, seed.product1Id));
    await db.update(products).set({ binLocation: 'R3-B12' }).where(eq(products.id, seed.product2Id));
  });

  it('checkout finds parts by brand and by bin, with stock, price and bin in the result', async () => {
    const byBrand = await searchCheckoutParts({ query: 'bosch' });
    expect(byBrand.map((r) => r.id)).toEqual([seed.product1Id]);
    expect(byBrand[0].brandName).toBe('Bosch');
    expect(byBrand[0].stockQty).toBe(10);
    expect(byBrand[0].price).toBe('5000.00');

    const byBin = await searchCheckoutParts({ query: 'r3-b12' });
    expect(byBin.map((r) => r.id)).toEqual([seed.product2Id]);
    expect(byBin[0].binLocation).toBe('R3-B12');
  });

  it('an exact part number still ranks first', async () => {
    const rows = await searchCheckoutParts({ query: '04465-TEST2' });
    expect(rows[0].id).toBe(seed.product2Id);
  });

  it('the Products page search matches brand and bin too', async () => {
    const byBrand = await getPaginatedProducts({ search: 'Bosch' }, true);
    expect(byBrand.items.map((p) => p.id)).toEqual([seed.product1Id]);
    expect(byBrand.totalCount).toBe(1);
    const byBin = await getPaginatedProducts({ search: 'R3-B12' }, true);
    expect(byBin.items.map((p) => p.id)).toEqual([seed.product2Id]);
  });
});
