import { describe, it, expect, beforeEach, vi } from 'vitest';
import { executeCompleteSale } from '@/src/lib/sales-ops';
import { lastBillNumber, setNextBillNumber } from '@/src/lib/bill-numbers';
import { resetTestDatabase, TEST_CASHIER, type TestSeedData } from './test-helper';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const cashSale = (productId: number) => ({
  items: [{ productId, quantity: 1 }],
  paymentMethod: 'cash' as const,
  amountTendered: '50000',
  discountType: 'none' as const,
  discountValue: '0',
});

describe('bill numbers carry on from the old system (pos_test)', () => {
  let seed: TestSeedData;
  beforeEach(async () => {
    seed = await resetTestDatabase();
  });

  it('starts at the number the owner sets, then counts up, and never goes back', async () => {
    expect(await lastBillNumber()).toBe(0);
    expect((await setNextBillNumber(5028)).success).toBe(true);

    const first = await executeCompleteSale(cashSale(seed.product1Id), TEST_CASHIER);
    const second = await executeCompleteSale(cashSale(seed.product1Id), TEST_CASHIER);
    expect(first.data?.receiptNumber).toBe('INV-5028');
    expect(second.data?.receiptNumber).toBe('INV-5029');
    expect(await lastBillNumber()).toBe(5029);

    // Going back would reuse a number a bill already has
    const back = await setNextBillNumber(5029);
    expect(back.success).toBe(false);
    expect(back.error).toContain('INV-5030');
    expect((await setNextBillNumber(0)).success).toBe(false);
    expect((await setNextBillNumber(1.5)).success).toBe(false);

    // Jumping ahead is fine
    expect(await setNextBillNumber(6000)).toMatchObject({ success: true, previousNext: 5030 });
    const third = await executeCompleteSale(cashSale(seed.product1Id), TEST_CASHIER);
    expect(third.data?.receiptNumber).toBe('INV-6000');
  });
});
