import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/src/db';
import { activityLog } from '@/src/db/schema';
import { diffFields, listActivity, logActivity, pruneActivityLog } from '@/src/lib/activity-log';
import { executeCompleteSale, executeVoidSale } from '@/src/lib/sales-ops';
import { createCustomerOp, updateCustomerOp, recordCustomerPaymentOp } from '@/src/lib/customer-ops';
import { executeCloseCashUp } from '@/src/lib/cash-up-ops';
import { getColomboDateString } from '@/src/lib/dates';
import { createSupplierOp, updateSupplierOp } from '@/src/lib/supplier-ops';
import { resetTestDatabase, TEST_OWNER, TEST_CASHIER, type TestSeedData } from './test-helper';

const entries = async () => db.select().from(activityLog).orderBy(activityLog.id);

describe('diffFields', () => {
  it('lists only what changed, with readable names, treating 1200 and 1200.00 as the same', () => {
    const changes = diffFields(
      { price: '1200.00', name: 'Brake pad', phone: null, isActive: true },
      { price: '1350', name: 'Brake pad', phone: '', isActive: false },
      { price: 'Retail price', name: 'Name', phone: 'Phone', isActive: 'Active' },
    );
    expect(changes).toEqual([
      { field: 'Retail price', from: '1200.00', to: '1350' },
      { field: 'Active', from: 'yes', to: 'no' },
    ]);
  });
});

describe('activity log (pos_test)', () => {
  let seed: TestSeedData;
  beforeEach(async () => {
    seed = await resetTestDatabase();
  });

  it('records a sale and its void with who did it; a refused change records nothing', async () => {
    const sale = await executeCompleteSale(
      { items: [{ productId: seed.product1Id, quantity: 1 }], paymentMethod: 'cash', amountTendered: '50000', discountType: 'none', discountValue: '0' },
      TEST_CASHIER,
    );
    expect(sale.success).toBe(true);
    const refused = await executeVoidSale({ saleId: sale.data!.saleId, reason: 'Cashier tried' }, TEST_CASHIER);
    expect(refused.success).toBe(false);
    await executeVoidSale({ saleId: sale.data!.saleId, reason: 'Wrong part' }, TEST_OWNER);

    const log = await entries();
    expect(log.map((e) => e.action)).toEqual(['sale.complete', 'sale.void']);
    expect(log[0]).toMatchObject({ userId: TEST_CASHIER.id, userName: TEST_CASHIER.name, userRole: 'cashier', area: 'sales', entityId: sale.data!.receiptNumber });
    expect(log[0].summary).toContain(sale.data!.receiptNumber);
    expect(log[0].summary).toContain('by cash');
    expect(log[1].summary).toBe(`Voided bill ${sale.data!.receiptNumber}: "Wrong part"`);
    expect(log[1].userName).toBe(TEST_OWNER.name);
  });

  it('an edit shows before and after; saving with no change records nothing', async () => {
    const created = await createCustomerOp({ name: 'Saman Garage', phone: '0771234567', priceLevel: 'garage', creditLimit: '10000' }, TEST_OWNER);
    await updateCustomerOp(created.data!.id, { name: 'Saman Garage', phone: '0771234567', priceLevel: 'garage', creditLimit: '25000', creditDays: 14 }, TEST_OWNER);
    await updateCustomerOp(created.data!.id, { name: 'Saman Garage', phone: '0771234567', priceLevel: 'garage', creditLimit: '25000', creditDays: 14 }, TEST_OWNER);
    await recordCustomerPaymentOp({ customerId: created.data!.id, amount: '0.01', method: 'cash' }, TEST_CASHIER); // refused: owes nothing

    const log = await entries();
    expect(log.map((e) => e.action)).toEqual(['customer.create', 'customer.update']);
    expect(log[1].changes).toEqual([
      { field: 'Credit limit', from: '10000.00', to: '25000.00' },
      { field: 'Days to pay', from: '30', to: '14' },
    ]);
  });

  it('records a cash-up with what was short, and supplier edits with before and after', async () => {
    const today = getColomboDateString();
    const closed = await executeCloseCashUp({ openingFloat: '2000', countedCash: '1500', notes: 'Counted twice' }, TEST_OWNER, today);
    expect(closed.success).toBe(true);
    const sup = await createSupplierOp({ name: 'Jayadee', paymentTermsDays: 30 }, TEST_OWNER);
    await updateSupplierOp(sup.data!.id, { name: 'Jayadee Auto', paymentTermsDays: 45 }, TEST_OWNER);

    const log = await entries();
    expect(log.map((e) => e.action)).toEqual(['cashup.close', 'supplier.create', 'supplier.update']);
    expect(log[0].summary).toBe(`Closed ${today}: counted Rs. 1,500.00, expected Rs. 2,000.00, short Rs. 500.00. Note: "Counted twice"`);
    expect(log[2].changes).toEqual([
      { field: 'Name', from: 'Jayadee', to: 'Jayadee Auto' },
      { field: 'Payment terms (days)', from: '30', to: '45' },
    ]);
  });

  it('filters by area, person, text and day, and deletes entries older than a year', async () => {
    await logActivity(TEST_OWNER, { action: 'product.update', area: 'products', summary: 'Edited product BP-1 Brake pad' }, null);
    await logActivity(TEST_CASHIER, { action: 'sale.complete', area: 'sales', entityId: 'INV-2026-000001', summary: 'Bill INV-2026-000001' }, null);
    await logActivity(null, { action: 'auth.sign_in_failed', area: 'signin', summary: 'Failed sign-in for x@y.lk' }, '10.0.0.1');
    const old = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
    await db.insert(activityLog).values({ action: 'sale.complete', area: 'sales', summary: 'Old bill', createdAt: old });

    expect((await listActivity({})).total).toBe(4);
    expect((await listActivity({ area: 'sales' })).total).toBe(2);
    expect((await listActivity({ userId: TEST_CASHIER.id })).rows.map((r) => r.summary)).toEqual(['Bill INV-2026-000001']);
    expect((await listActivity({ q: 'brake' })).total).toBe(1);
    expect((await listActivity({ q: 'INV-2026-000001' })).total).toBe(1);
    const failed = (await listActivity({ area: 'signin' })).rows[0];
    expect(failed).toMatchObject({ userId: null, ip: '10.0.0.1' });
    const today = new Date().toISOString().slice(0, 10);
    expect((await listActivity({ from: today })).total).toBe(3);

    expect(await pruneActivityLog()).toBe(1);
    expect((await listActivity({})).total).toBe(3);
  });

  it('a logging failure never breaks the change itself', async () => {
    // A summary far over the column size is cut, not refused
    await logActivity(TEST_OWNER, { action: 'x'.repeat(200), area: 'products', summary: 'y'.repeat(2000) }, null);
    const [row] = await entries();
    expect(row.action.length).toBe(64);
    expect(row.summary.length).toBe(500);
  });
});
