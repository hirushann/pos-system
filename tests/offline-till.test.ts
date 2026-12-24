import { describe, it, expect, beforeEach } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db } from '@/src/db';
import {
  brands,
  offlineSaleFlags,
  productFitments,
  productPartNumbers,
  products,
  sales,
  saleItems,
  stockMovements,
  tills,
  vehicleMakes,
  vehicleModels,
} from '@/src/db/schema';
import { searchCheckoutParts } from '@/src/data/checkout';
import { createCustomerOp, getCustomerBalance } from '@/src/lib/customer-ops';
import { executeCompleteSale } from '@/src/lib/sales-ops';
import {
  buildOfflineSnapshot,
  countOpenOfflineFlags,
  listRejectedBills,
  registerTill,
  resolveOfflineFlag,
  resolveRejectedBill,
  syncOfflineSale,
} from '@/src/lib/offline-ops';
import { executeCloseCashUp } from '@/src/lib/cash-up-ops';
import { getColomboDateString } from '@/src/lib/dates';
import { defaultDueDate } from '@/src/lib/credit-due';
import { lookupLocalBarcode, searchLocalCustomers, searchLocalParts } from '@/src/lib/offline/search';
import { computeOfflineSale, formatOfflineReceipt, nextOfflineSeq } from '@/src/lib/offline/sale-math';
import { offlineReceiptData } from '@/src/lib/offline/receipt';
import type { OfflineSale } from '@/src/lib/offline/types';
import { resetTestDatabase, TEST_CASHIER, TEST_OWNER, type TestSeedData } from './test-helper';


/** A bill time an hour ago: recent enough not to be questioned. */
const RECENT = new Date(Math.floor((Date.now() - 3600_000) / 1000) * 1000).toISOString();

/** An offline bill as the till would send it: one line, cash, at the given unit price. */
function offlineSale(
  till: { id: number; code: string },
  seq: number,
  productId: number,
  quantity: number,
  unitPrice: string,
  extra: Partial<OfflineSale> = {},
): OfflineSale {
  const line = (Number(unitPrice) * quantity).toFixed(2);
  return {
    clientSaleId: crypto.randomUUID(),
    tillId: till.id,
    offlineSeq: seq,
    receiptNumber: formatOfflineReceipt(till.code, seq),
    createdAt: RECENT,
    cashierId: TEST_CASHIER.id,
    cashierName: TEST_CASHIER.name,
    priceLevel: 'retail',
    customerId: null,
    customerName: null,
    customerPhone: null,
    vehicleNo: null,
    paymentMethod: 'cash',
    amountTendered: line,
    changeGiven: '0.00',
    chequeNumber: null,
    chequeBank: null,
    chequeDate: null,
    discountType: 'none',
    discountValue: '0',
    subtotal: line,
    discount: '0.00',
    total: line,
    customerBalanceAfter: null,
    items: [
      { productId, productName: 'Part', partNumber: 'P', unit: 'set', quantity, unitPrice, lineTotal: line },
    ],
    ...extra,
  };
}

const flagsOf = async (saleId: number) =>
  (await db.select().from(offlineSaleFlags).where(eq(offlineSaleFlags.saleId, saleId))).map((f) => f.kind).sort();

describe('offline bill numbers', () => {
  it('formats <till>-<6 digits> and never goes below what the server already has', () => {
    expect(formatOfflineReceipt('T1', 123)).toBe('T1-000123');
    expect(formatOfflineReceipt('T12', 1)).toBe('T12-000001');
    expect(nextOfflineSeq(0, 0)).toBe(1);
    // Browser data cleared: the local counter is gone, the server's last number still counts
    expect(nextOfflineSeq(0, 41)).toBe(42);
    // Bills not synced yet: the local counter is ahead of the server
    expect(nextOfflineSeq(50, 41)).toBe(51);
  });
});

describe('offline sale maths on the till', () => {
  const part = { id: 1, name: 'Pad', partNumber: 'P1', unit: 'set', price: '5000.00', garagePrice: '4500.00', wholesalePrice: null };
  const base = {
    lines: [{ product: part, quantity: 2 }],
    priceLevel: 'retail' as const,
    levelDefaults: { garageDiscountPct: '0', wholesaleDiscountPct: '10' },
    discountType: 'none' as const,
    discountValue: '0',
    role: 'cashier' as const,
    cashierMaxDiscountPct: '5',
    payment: { method: 'cash' as const, amountTendered: '10000' },
    customer: null,
  };

  it('prices lines with the shared level prices and works out change', () => {
    const r = computeOfflineSale({ ...base, priceLevel: 'garage', payment: { method: 'cash', amountTendered: '9500' } });
    expect(r.ok && r.items[0].unitPrice).toBe('4500.00');
    expect(r.ok && r.total).toBe('9000.00');
    expect(r.ok && r.changeGiven).toBe('500.00');
    const w = computeOfflineSale({ ...base, priceLevel: 'wholesale' });
    expect(w.ok && w.items[0].unitPrice).toBe('4500.00');
  });

  it('enforces the cashier discount cap, but not for the owner', () => {
    expect(computeOfflineSale({ ...base, discountType: 'percent', discountValue: '10' })).toMatchObject({ ok: false });
    expect(computeOfflineSale({ ...base, discountType: 'amount', discountValue: '600' })).toMatchObject({ ok: false });
    const ok = computeOfflineSale({ ...base, discountType: 'amount', discountValue: '500' });
    expect(ok.ok && ok.total).toBe('9500.00');
    const owner = computeOfflineSale({ ...base, role: 'owner', discountType: 'percent', discountValue: '10' });
    expect(owner.ok && owner.total).toBe('9000.00');
  });

  it('refuses cash short of the total', () => {
    expect(computeOfflineSale({ ...base, payment: { method: 'cash', amountTendered: '9999' } })).toMatchObject({ ok: false });
  });

  it('allows credit only within the last-known balance (unsynced bills included) and limit', () => {
    const customer = { id: 7, name: 'Saman Garage', phone: null, priceLevel: 'retail' as const, creditLimit: '20000.00', balance: '9000.00' };
    const credit = { ...base, payment: { method: 'credit' as const } };
    const ok = computeOfflineSale({ ...credit, customer });
    expect(ok.ok && ok.customerBalanceAfter).toBe('19000.00');
    // 9000 owed + 2000 on an unsynced bill + 10000 now > 20000
    expect(computeOfflineSale({ ...credit, customer: { ...customer, balance: '11000.00' } })).toMatchObject({ ok: false });
    expect(computeOfflineSale({ ...credit, customer: { ...customer, creditLimit: '0.00' } })).toMatchObject({ ok: false });
    expect(computeOfflineSale({ ...credit, customer: { ...customer, creditLimit: null } })).toMatchObject({ ok: true });
    expect(computeOfflineSale({ ...credit, customer: null })).toMatchObject({ ok: false });
  });
});

describe('offline till (pos_test)', () => {
  let seed: TestSeedData;
  beforeEach(async () => {
    seed = await resetTestDatabase();
  });

  it('local search matches the server search: fields, vehicle filters and order', async () => {
    const [bosch] = await db.insert(brands).values({ name: 'Bosch' }).$returningId();
    const [toyota] = await db.insert(vehicleMakes).values({ name: 'Toyota' }).$returningId();
    const [honda] = await db.insert(vehicleMakes).values({ name: 'Honda' }).$returningId();
    const [axio] = await db.insert(vehicleModels).values({ makeId: toyota.id, name: 'Axio' }).$returningId();
    const [vitz] = await db.insert(vehicleModels).values({ makeId: toyota.id, name: 'Vitz' }).$returningId();
    const [fit] = await db.insert(vehicleModels).values({ makeId: honda.id, name: 'Fit' }).$returningId();
    const [{ categoryId }] = await db.select({ categoryId: products.categoryId }).from(products).limit(1);
    const extra = await db
      .insert(products)
      .values(
        [
        { sku: 'FLT-OIL-01', partNumber: '90915-YZZE1', name: 'Oil Filter', brandId: bosch.id, binLocation: 'A-12', stockQty: 4, costPrice: '500', price: '900', unit: 'pcs' },
        { sku: 'FLT-AIR-01', partNumber: '17801-21050', name: 'Air Filter', brandId: bosch.id, binLocation: 'A-13', stockQty: 9, costPrice: '800', price: '1500', unit: 'pcs' },
        { sku: 'PLG-01', partNumber: 'BKR6E', name: 'Spark Plug', binLocation: 'B-01', stockQty: 40, costPrice: '300', price: '650', unit: 'pcs' },
        { sku: '90915', partNumber: 'X-90915', name: 'Filter Wrench', binLocation: 'T-01', stockQty: 2, costPrice: '900', price: '1800', unit: 'pcs' },
        { sku: 'OLD-01', partNumber: '90915-OLD', name: 'Old Filter', stockQty: 50, costPrice: '1', price: '2', unit: 'pcs', isActive: false },
        ].map((p) => ({ ...p, categoryId })),
      )
      .$returningId();
    const [oil, air, plug] = extra.map((e) => e.id);
    await db.insert(productPartNumbers).values([
      { productId: oil, partNumber: 'OF-123', kind: 'oem' },
      { productId: plug, partNumber: 'NGK-7090', kind: 'alternate' },
    ]);
    await db.insert(productFitments).values([
      { productId: oil, vehicleModelId: axio.id, yearFrom: 2008, yearTo: 2012 },
      { productId: oil, vehicleModelId: vitz.id, yearFrom: null, yearTo: null },
      { productId: air, vehicleModelId: axio.id, yearFrom: 2013, yearTo: null },
      { productId: plug, vehicleModelId: fit.id, yearFrom: null, yearTo: 2010 },
    ]);

    const snap = await buildOfflineSnapshot({ ...TEST_CASHIER, role: 'cashier' }, null);
    expect(snap.products.some((p) => p.partNumber === '90915-OLD')).toBe(false);

    const cases = [
      {},
      { query: '90915' },
      { query: '90915-yzze1' },
      { query: 'filter' },
      { query: 'bosch' },
      { query: 'a-1' },
      { query: 'of-123' },
      { query: 'ngk' },
      { query: 'TEST' },
      { query: 'brake' },
      { query: 'zzz-nothing' },
      { makeId: toyota.id },
      { makeId: honda.id },
      { modelId: axio.id },
      { modelId: axio.id, year: 2010 },
      { modelId: axio.id, year: 2015 },
      { modelId: fit.id, year: 2011 },
      { query: 'filter', makeId: toyota.id },
      { query: 'filter', limit: 2 },
    ];
    for (const params of cases) {
      const server = (await searchCheckoutParts(params)).map((p) => p.partNumber);
      const local = searchLocalParts(snap.products, snap.vehicleMakes, params).map((p) => p.partNumber);
      expect(local, JSON.stringify(params)).toEqual(server);
    }

    // Exact part number first, then exact SKU, then prefix
    expect(searchLocalParts(snap.products, snap.vehicleMakes, { query: '90915' }).map((p) => p.sku)[0]).toBe('90915');
    // Barcodes are in the copy too
    const code = '20' + String(seed.product1Id).padStart(8, '0');
    expect(lookupLocalBarcode(snap.products, code)?.id).toBe(seed.product1Id);
    expect(lookupLocalBarcode(snap.products, 'nope')).toBeNull();
  });

  it('snapshot carries settings, the signed-in user, the till, and customers with balances', async () => {
    const till = await registerTill(TEST_OWNER);
    const c = await createCustomerOp({ name: 'Saman Garage', phone: '0771234567', priceLevel: 'garage', creditLimit: '20000' }, TEST_OWNER);
    await executeCompleteSale(
      {
        items: [{ productId: seed.product1Id, quantity: 1 }],
        paymentMethod: 'credit',
        customerId: c.data!.id,
        discountType: 'none',
        discountValue: '0',
      },
      TEST_OWNER as never,
    );
    const snap = await buildOfflineSnapshot({ ...TEST_CASHIER, role: 'cashier' }, till.id);
    expect(snap.user).toEqual({ id: TEST_CASHIER.id, name: TEST_CASHIER.name, role: 'cashier' });
    expect(snap.till).toMatchObject({ id: till.id, code: till.code, lastOfflineSeq: 0 });
    expect(snap.shop.shopName).toBe('Test Auto Spares');
    expect(snap.settings.cashierMaxDiscountPct).toBe('5.00');
    const saman = snap.customers.find((x) => x.id === c.data!.id)!;
    expect(saman).toMatchObject({ priceLevel: 'garage', creditLimit: '20000.00', balance: '5000.00' });
    expect(searchLocalCustomers(snap.customers, '0771')[0].id).toBe(c.data!.id);
    expect(snap.products.find((p) => p.id === seed.product1Id)?.stockQty).toBe(9);
  });

  it('gives each browser its own till code', async () => {
    const a = await registerTill(TEST_OWNER);
    const b = await registerTill(TEST_CASHIER);
    expect(a.code).toBe(`T${a.id}`);
    expect(b.code).toBe(`T${b.id}`);
    expect(a.code).not.toBe(b.code);
  });

  it('records a synced bill as billed, keeps its number and time, and is idempotent', async () => {
    const till = await registerTill(TEST_CASHIER);
    const bill = offlineSale(till, 7, seed.product1Id, 2, '5000.00', { amountTendered: '10500.00', changeGiven: '500.00' });

    const first = await syncOfflineSale(bill, TEST_OWNER);
    expect(first).toMatchObject({ ok: true, receiptNumber: `${till.code}-000007` });
    const [row] = await db.select().from(sales).where(eq(sales.id, first.saleId!));
    expect(row.receiptNumber).toBe(`${till.code}-000007`);
    expect(row.createdAt.toISOString()).toBe(RECENT);
    expect(row).toMatchObject({ offline: true, tillId: till.id, syncedBy: TEST_OWNER.id, cashierId: TEST_CASHIER.id, total: '10000.00', changeGiven: '500.00' });
    expect(row.syncedAt).toBeInstanceOf(Date);

    const [prod] = await db.select().from(products).where(eq(products.id, seed.product1Id));
    expect(prod.stockQty).toBe(8);
    const moves = await db.select().from(stockMovements).where(eq(stockMovements.saleId, row.id));
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ changeQty: -2, qtyAfter: 8, reason: 'sale' });

    const [t] = await db.select().from(tills).where(eq(tills.id, till.id));
    expect(t.lastOfflineSeq).toBe(7);

    // Sent again (the answer was lost): nothing is recorded twice
    const again = await syncOfflineSale(bill, TEST_OWNER);
    expect(again).toMatchObject({ ok: true, duplicate: true, saleId: first.saleId });
    const [prodAfter] = await db.select().from(products).where(eq(products.id, seed.product1Id));
    expect(prodAfter.stockQty).toBe(8);
    expect(await db.select().from(sales)).toHaveLength(1);
    expect(await flagsOf(row.id)).toEqual([]);

    // A lower number synced later never pulls the till's counter back
    await syncOfflineSale(offlineSale(till, 3, seed.product1Id, 1, '5000.00'), TEST_OWNER);
    const [t2] = await db.select().from(tills).where(eq(tills.id, till.id));
    expect(t2.lastOfflineSeq).toBe(7);
  });

  it('refuses a bill number already used by a different sale', async () => {
    const till = await registerTill(TEST_CASHIER);
    expect((await syncOfflineSale(offlineSale(till, 1, seed.product1Id, 1, '5000.00'), TEST_OWNER)).ok).toBe(true);
    const clash = await syncOfflineSale(offlineSale(till, 1, seed.product1Id, 1, '5000.00'), TEST_OWNER);
    expect(clash).toMatchObject({ ok: false, permanent: true });
    expect(clash.error).toMatch(/already used/);
    expect(await db.select().from(sales)).toHaveLength(1);
  });

  it("refuses a number that isn't this till's, and a bill that doesn't add up", async () => {
    const t1 = await registerTill(TEST_CASHIER);
    const t2 = await registerTill(TEST_CASHIER);
    const wrongTill = { ...offlineSale(t1, 1, seed.product1Id, 1, '5000.00'), tillId: t2.id };
    expect(await syncOfflineSale(wrongTill, TEST_OWNER)).toMatchObject({ ok: false, permanent: true });
    const bad = offlineSale(t1, 2, seed.product1Id, 1, '5000.00', { total: '4000.00' });
    expect(await syncOfflineSale(bad, TEST_OWNER)).toMatchObject({ ok: false, permanent: true });
    expect(await db.select().from(sales)).toHaveLength(0);
  });

  it('sells past stock (below zero) and flags it', async () => {
    const till = await registerTill(TEST_CASHIER);
    const res = await syncOfflineSale(offlineSale(till, 1, seed.product2Id, 3, '7000.00'), TEST_OWNER);
    expect(res.ok).toBe(true);
    const [prod] = await db.select().from(products).where(eq(products.id, seed.product2Id));
    expect(prod.stockQty).toBe(-2);
    const [move] = await db.select().from(stockMovements).where(eq(stockMovements.saleId, res.saleId!));
    expect(move.qtyAfter).toBe(-2);
    expect(await flagsOf(res.saleId!)).toEqual(['stock_negative']);
    expect(await countOpenOfflineFlags()).toBe(1);

    // Online sales still refuse to oversell
    const online = await executeCompleteSale(
      { items: [{ productId: seed.product2Id, quantity: 1 }], paymentMethod: 'cash', amountTendered: '7000', discountType: 'none', discountValue: '0' },
      TEST_CASHIER as never,
    );
    expect(online.success).toBe(false);
  });

  it('puts a synced credit bill on the customer balance and flags going over the limit', async () => {
    const till = await registerTill(TEST_CASHIER);
    const c = await createCustomerOp({ name: 'Nimal Motors', phone: null, priceLevel: 'retail', creditLimit: '8000' }, TEST_OWNER);
    const customerId = c.data!.id;
    const credit = (seq: number) =>
      offlineSale(till, seq, seed.product1Id, 1, '5000.00', {
        paymentMethod: 'credit',
        amountTendered: null,
        changeGiven: null,
        customerId,
        customerName: 'Nimal Motors',
        customerBalanceAfter: '5000.00',
      });

    const a = await syncOfflineSale(credit(1), TEST_OWNER);
    expect(a.ok).toBe(true);
    expect((await getCustomerBalance(customerId)).toFixed(2)).toBe('5000.00');
    expect(await flagsOf(a.saleId!)).toEqual([]);
    // A bill queued before due dates existed gets the customer's usual 30 days from the bill date
    const [savedA] = await db.select({ dueDate: sales.dueDate, createdAt: sales.createdAt }).from(sales).where(eq(sales.id, a.saleId!));
    expect(savedA.dueDate).toBe(defaultDueDate(getColomboDateString(savedA.createdAt), 30));

    // A second till also billed them on credit while offline: 10000 owed > 8000
    const b = await syncOfflineSale(credit(2), TEST_OWNER);
    expect(b.ok).toBe(true);
    expect((await getCustomerBalance(customerId)).toFixed(2)).toBe('10000.00');
    expect(await flagsOf(b.saleId!)).toEqual(['over_credit_limit']);

    // The due date the till printed is kept
    const printed = defaultDueDate(getColomboDateString(new Date()), 10);
    const c3 = await syncOfflineSale({ ...credit(3), dueDate: printed }, TEST_OWNER);
    expect(c3.ok).toBe(true);
    const [savedC] = await db.select({ dueDate: sales.dueDate }).from(sales).where(eq(sales.id, c3.saleId!));
    expect(savedC.dueDate).toBe(printed);
  });

  it('flags a billed price that differs from the current level price, and a switched-off part', async () => {
    const till = await registerTill(TEST_CASHIER);
    const res = await syncOfflineSale(offlineSale(till, 1, seed.product1Id, 1, '4500.00'), TEST_OWNER);
    expect(res.ok).toBe(true);
    const [item] = await db.select().from(saleItems).where(eq(saleItems.saleId, res.saleId!));
    expect(item.unitPrice).toBe('4500.00');
    expect(await flagsOf(res.saleId!)).toEqual(['price_differs']);

    await db.update(products).set({ isActive: false }).where(eq(products.id, seed.product1Id));
    const off = await syncOfflineSale(offlineSale(till, 2, seed.product1Id, 1, '5000.00'), TEST_OWNER);
    expect(off.ok).toBe(true);
    expect(await flagsOf(off.saleId!)).toEqual(['product_inactive']);
  });

  it('flags a cashier discount over the limit, and the owner can mark a flag checked', async () => {
    const till = await registerTill(TEST_CASHIER);
    const bill = offlineSale(till, 1, seed.product1Id, 2, '5000.00', {
      discountType: 'percent',
      discountValue: '20',
      discount: '2000.00',
      total: '8000.00',
      amountTendered: '8000.00',
      changeGiven: '0.00',
    });
    const res = await syncOfflineSale(bill, TEST_OWNER);
    expect(await flagsOf(res.saleId!)).toEqual(['discount_over_limit']);

    const [flag] = await db.select().from(offlineSaleFlags).where(eq(offlineSaleFlags.saleId, res.saleId!));
    expect(await resolveOfflineFlag(flag.id, TEST_CASHIER)).toMatchObject({ success: false });
    expect(await resolveOfflineFlag(flag.id, TEST_OWNER)).toMatchObject({ success: true });
    const [done] = await db
      .select()
      .from(offlineSaleFlags)
      .where(and(eq(offlineSaleFlags.id, flag.id), eq(offlineSaleFlags.resolvedBy, TEST_OWNER.id)));
    expect(done.resolvedAt).toBeInstanceOf(Date);
    expect(await countOpenOfflineFlags()).toBe(0);
  });

  it('a sale the server did get before the line dropped is not recorded twice', async () => {
    const till = await registerTill(TEST_CASHIER);
    const key = crypto.randomUUID();
    const online = await executeCompleteSale(
      {
        clientSaleId: key,
        items: [{ productId: seed.product1Id, quantity: 1 }],
        paymentMethod: 'cash',
        amountTendered: '5000',
        discountType: 'none',
        discountValue: '0',
      },
      TEST_CASHIER as never,
    );
    expect(online.success).toBe(true);
    // The till never got the answer, so it billed the same cart offline with the same id
    const res = await syncOfflineSale({ ...offlineSale(till, 1, seed.product1Id, 1, '5000.00'), clientSaleId: key }, TEST_OWNER);
    expect(res).toMatchObject({ ok: true, duplicate: true, receiptNumber: online.data!.receiptNumber });
    expect(await db.select().from(sales)).toHaveLength(1);
    expect(await flagsOf(res.saleId!)).toEqual(['printed_number_differs']);
  });

  it('builds the printed bill from the offline sale', () => {
    const sale = offlineSale({ id: 1, code: 'T1' }, 5, 1, 2, '1250.50', { customerName: 'Walk-in' });
    const r = offlineReceiptData(sale, { shopName: 'Shop', address: null, phone: null, receiptFooter: 'Thanks' });
    expect(r.sale.receiptNumber).toBe('T1-000005');
    expect(r.sale.total).toBe('2501.00');
    expect(r.items[0]).toMatchObject({ quantity: 2, unitPrice: '1250.50', lineTotal: '2501.00' });
    expect(r.cashierName).toBe(TEST_CASHIER.name);
  });
});

describe('offline sync does not take the till at its word (pos_test)', () => {
  let seed: TestSeedData;
  beforeEach(async () => {
    seed = await resetTestDatabase();
  });

  it("a cashier's login can't file a bill as the owner's (and so skip the discount limit)", async () => {
    const till = await registerTill(TEST_CASHIER);
    const bill = offlineSale(till, 1, seed.product1Id, 2, '5000.00', {
      cashierId: TEST_OWNER.id,
      cashierName: TEST_OWNER.name,
      discountType: 'percent',
      discountValue: '20',
      discount: '2000.00',
      total: '8000.00',
      amountTendered: '8000.00',
    });
    const res = await syncOfflineSale(bill, TEST_CASHIER);
    expect(res.ok).toBe(true);
    const [row] = await db.select().from(sales).where(eq(sales.id, res.saleId!));
    expect(row.cashierId).toBe(TEST_CASHIER.id);
    expect(await flagsOf(res.saleId!)).toEqual(['cashier_changed', 'discount_over_limit']);

    // The owner sending their own bill is fine
    const own = await syncOfflineSale({ ...bill, clientSaleId: crypto.randomUUID(), offlineSeq: 2, receiptNumber: formatOfflineReceipt(till.code, 2) }, TEST_OWNER);
    expect(await flagsOf(own.saleId!)).toEqual([]);
  });

  it('judges a discount by the amount, whatever kind the till calls it', async () => {
    const till = await registerTill(TEST_CASHIER);
    const bill = offlineSale(till, 1, seed.product1Id, 2, '5000.00', {
      discountType: 'none',
      discount: '2000.00',
      total: '8000.00',
      amountTendered: '8000.00',
    });
    const res = await syncOfflineSale(bill, TEST_OWNER);
    expect(await flagsOf(res.saleId!)).toEqual(['discount_over_limit']);
  });

  it("flags a walk-in billed at trade prices by a cashier, and a customer billed above their level", async () => {
    const till = await registerTill(TEST_CASHIER);
    const walkIn = await syncOfflineSale(offlineSale(till, 1, seed.product1Id, 1, '5000.00', { priceLevel: 'garage' }), TEST_OWNER);
    expect(await flagsOf(walkIn.saleId!)).toEqual(['price_level']);

    const c = await createCustomerOp({ name: 'Retail Ravi', priceLevel: 'retail' }, TEST_OWNER);
    const cust = await syncOfflineSale(
      offlineSale(till, 2, seed.product1Id, 1, '5000.00', { priceLevel: 'wholesale', customerId: c.data!.id, customerName: 'Retail Ravi' }),
      TEST_OWNER,
    );
    expect(await flagsOf(cust.saleId!)).toEqual(['price_level']);

    const ok = await syncOfflineSale(offlineSale(till, 3, seed.product1Id, 1, '5000.00'), TEST_OWNER);
    expect(await flagsOf(ok.saleId!)).toEqual([]);
  });

  it('flags a bill dated on a day already closed at cash-up, or long before it was sent', async () => {
    const till = await registerTill(TEST_CASHIER);
    const yesterday = new Date(Date.now() - 86_400_000);
    await executeCloseCashUp({ countedCash: '0' }, TEST_OWNER, getColomboDateString(yesterday));
    const late = await syncOfflineSale(offlineSale(till, 1, seed.product1Id, 1, '5000.00', { createdAt: yesterday.toISOString() }), TEST_OWNER);
    expect(late.ok).toBe(true);
    expect(await flagsOf(late.saleId!)).toEqual(['bill_time']);

    const old = await syncOfflineSale(
      offlineSale(till, 2, seed.product1Id, 1, '5000.00', { createdAt: new Date(Date.now() - 10 * 86_400_000).toISOString() }),
      TEST_OWNER,
    );
    expect(await flagsOf(old.saleId!)).toEqual(['bill_time']);
  });

  it("keeps a bill the server can never record for the owner, so the till can let it go", async () => {
    const till = await registerTill(TEST_CASHIER);
    const bad = offlineSale(till, 1, seed.product1Id, 1, '5000.00', { total: '4000.00', customerName: 'Kamal' });
    const res = await syncOfflineSale(bad, TEST_CASHIER);
    expect(res).toMatchObject({ ok: false, permanent: true, kept: true });
    // Sent again: still kept once
    expect(await syncOfflineSale(bad, TEST_CASHIER)).toMatchObject({ kept: true });

    const kept = await listRejectedBills();
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ receiptNumber: `${till.code}-000001`, tillCode: till.code, total: '4000.00', customerName: 'Kamal' });
    expect(kept[0].error).toMatch(/Total/);
    expect(kept[0].items[0]).toMatchObject({ quantity: 1, unitPrice: '5000.00' });
    expect(await countOpenOfflineFlags()).toBe(1);

    expect(await resolveRejectedBill(kept[0].id, TEST_CASHIER)).toMatchObject({ success: false });
    expect(await resolveRejectedBill(kept[0].id, TEST_OWNER)).toMatchObject({ success: true });
    expect(await listRejectedBills()).toHaveLength(0);
    expect(await countOpenOfflineFlags()).toBe(0);

    // A bill that only failed for now (not permanent) is not kept
    expect(await db.select().from(sales)).toHaveLength(0);
  });
});
