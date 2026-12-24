import { eq, sql } from 'drizzle-orm';
import { db } from '@/src/db';
import { receiptCounters, sales } from '@/src/db/schema';

/**
 * Online bill numbers: one running number that never restarts (INV-5028, INV-5029, ...),
 * so a shop can carry on from the last bill of the system it used before.
 * Offline bills keep their own per-till series (T1-000001).
 *
 * The number lives in receipt_counters under the key 0. That table was once kept per
 * year (key = year); those old rows are left alone and no longer used.
 */
export const RUNNING_SERIES = 0;
export const BILL_PREFIX = 'INV-';
export const MAX_BILL_NUMBER = 99_999_999;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function formatBillNumber(n: number): string {
  return `${BILL_PREFIX}${n}`;
}

/**
 * Takes the next number inside the sale's transaction. The row lock taken by the upsert
 * is held until commit, so two tills can never get the same number.
 */
export async function takeNextBillNumber(tx: Tx): Promise<string> {
  await tx
    .insert(receiptCounters)
    .values({ year: RUNNING_SERIES, lastNumber: 1 })
    .onDuplicateKeyUpdate({ set: { lastNumber: sql`${receiptCounters.lastNumber} + 1` } });
  const [row] = await tx
    .select({ lastNumber: receiptCounters.lastNumber })
    .from(receiptCounters)
    .where(eq(receiptCounters.year, RUNNING_SERIES));
  return formatBillNumber(Number(row.lastNumber));
}

/** The last number given out (0 when no bill has been made yet). */
export async function lastBillNumber(): Promise<number> {
  const [row] = await db
    .select({ lastNumber: receiptCounters.lastNumber })
    .from(receiptCounters)
    .where(eq(receiptCounters.year, RUNNING_SERIES));
  return Number(row?.lastNumber ?? 0);
}

export interface SetNextBillResult {
  success: boolean;
  error?: string;
  /** The last number before the change, for the activity log. */
  previousNext?: number;
}

/**
 * Sets the number the next bill gets. It can only move forward: going back would hand
 * out a number that a bill already has.
 */
export async function setNextBillNumber(next: number): Promise<SetNextBillResult> {
  if (!Number.isInteger(next) || next < 1 || next > MAX_BILL_NUMBER) {
    return { success: false, error: `Enter a whole number from 1 to ${MAX_BILL_NUMBER.toLocaleString('en-US')}.` };
  }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ lastNumber: receiptCounters.lastNumber })
      .from(receiptCounters)
      .where(eq(receiptCounters.year, RUNNING_SERIES))
      .for('update');
    const last = Number(row?.lastNumber ?? 0);
    if (next <= last) {
      return {
        success: false,
        error: `Bill ${formatBillNumber(last)} has already been made, so the next bill must be ${formatBillNumber(last + 1)} or higher.`,
      };
    }
    const [taken] = await tx
      .select({ id: sales.id })
      .from(sales)
      .where(eq(sales.receiptNumber, formatBillNumber(next)))
      .limit(1);
    if (taken) return { success: false, error: `There is already a bill ${formatBillNumber(next)}. Choose a higher number.` };

    await tx
      .insert(receiptCounters)
      .values({ year: RUNNING_SERIES, lastNumber: next - 1 })
      .onDuplicateKeyUpdate({ set: { lastNumber: next - 1 } });
    return { success: true, previousNext: last + 1 };
  });
}
