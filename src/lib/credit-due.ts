import Decimal from 'decimal.js';
import { addDays } from '@/src/lib/supplier-payables';
import { formatColomboDate } from '@/src/lib/dates';

/*
 * Due dates on customer credit.
 *
 * A customer pays towards what they owe. A payment taken on a bill's own page clears that bill
 * first; every other payment, and anything left over, clears their oldest bills first. A credit
 * return comes off the bill it was returned from.
 * What is left of each bill after that is what is still unpaid on it, and it is overdue once
 * its due date is before today.
 */

/** Most days a credit bill may be given to pay. */
export const MAX_CREDIT_DAYS = 365;
export const DEFAULT_CREDIT_DAYS = 30;
/** "Due soon" on the dashboard: due today or within this many days. */
export const DUE_SOON_DAYS = 7;

/** The due date a credit bill made on `billDate` gets from the customer's days to pay. */
export function defaultDueDate(billDate: string, creditDays: number | null | undefined): string {
  const days = Number.isInteger(creditDays) ? Math.min(Math.max(creditDays as number, 0), MAX_CREDIT_DAYS) : DEFAULT_CREDIT_DAYS;
  return addDays(billDate, days);
}

/** Why a due date can't be used, or null when it is fine. `billDate` and `dueDate` are YYYY-MM-DD. */
export function dueDateProblem(dueDate: string, billDate: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(Date.parse(`${dueDate}T00:00:00Z`))) {
    return 'Enter the due date as a date.';
  }
  if (dueDate < billDate) return 'The due date cannot be before the bill date.';
  if (dueDate > addDays(billDate, MAX_CREDIT_DAYS)) return `The due date can be at most ${MAX_CREDIT_DAYS} days away.`;
  return null;
}

/** A YYYY-MM-DD date as the app shows dates, e.g. "Jan 20, 2027". */
export function formatDueDate(ymd: string): string {
  return formatColomboDate(new Date(`${ymd.slice(0, 10)}T12:00:00+05:30`));
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

export interface CreditBill {
  saleId: number;
  receiptNumber: string;
  /** Colombo date of the bill, YYYY-MM-DD. */
  billDate: string;
  /** Set on credit bills. A bounced cheque has none: it was due the day it was given. */
  dueDate: string | null;
  total: string;
  /** Returned from this bill and taken off what is owed. */
  returnedToCredit: string;
  /** Payments taken against this bill (they are also counted in `credits`). */
  paidToBill?: string;
}

export interface OpenBill {
  saleId: number;
  receiptNumber: string;
  billDate: string;
  dueDate: string;
  /** Still unpaid on this bill. */
  unpaid: string;
  /** Days past the due date (0 when not overdue). */
  daysLate: number;
  overdue: boolean;
}

/**
 * The bills a customer has not fully paid yet, oldest first.
 * `credits` = their payments plus credit returns on bills that are not in `bills`
 * (for example a cash sale returned onto their account).
 */
export function openBills(bills: CreditBill[], credits: string, today: string): OpenBill[] {
  const sorted = [...bills].sort((a, b) =>
    a.billDate === b.billDate ? a.saleId - b.saleId : a.billDate < b.billDate ? -1 : 1,
  );
  let pool = Decimal.max(new Decimal(credits || 0), 0);
  // Payments made against a bill go to that bill first.
  const lefts = sorted.map((b) => {
    const left = Decimal.max(new Decimal(b.total).minus(b.returnedToCredit || 0), 0);
    const direct = Decimal.min(Decimal.max(new Decimal(b.paidToBill || 0), 0), left, pool);
    pool = pool.minus(direct);
    return left.minus(direct);
  });
  const open: OpenBill[] = [];
  for (const [i, b] of sorted.entries()) {
    let left = lefts[i];
    const used = Decimal.min(pool, left);
    pool = pool.minus(used);
    left = left.minus(used);
    if (left.lessThanOrEqualTo(0)) continue;
    const dueDate = b.dueDate ?? b.billDate;
    const late = daysBetween(dueDate, today);
    open.push({
      saleId: b.saleId,
      receiptNumber: b.receiptNumber,
      billDate: b.billDate,
      dueDate,
      unpaid: left.toFixed(2),
      daysLate: Math.max(late, 0),
      overdue: late > 0,
    });
  }
  return open;
}

export interface CustomerDue {
  customerId: number;
  name: string;
  phone: string | null;
  owed: string;
  overdue: string;
  dueSoon: string;
  /** Most days late of their overdue bills. */
  daysLate: number;
  /** Earliest due date among their unpaid bills. */
  nextDueDate: string | null;
  overdueBills: number;
}

export interface CreditDueSummary {
  owed: string;
  customersOwing: number;
  overdue: string;
  overdueCustomers: number;
  dueSoon: string;
  dueSoonCustomers: number;
  /** Everyone who owes: most days late first, then soonest due. */
  customers: CustomerDue[];
}

/** Rolls customers' open bills up for the dashboard. */
export function summarizeCreditDue(
  rows: Array<{ customerId: number; name: string; phone: string | null; bills: OpenBill[] }>,
  today: string,
): CreditDueSummary {
  const soonLimit = addDays(today, DUE_SOON_DAYS);
  let owed = new Decimal(0);
  let overdue = new Decimal(0);
  let dueSoon = new Decimal(0);
  let customersOwing = 0;
  let overdueCustomers = 0;
  let dueSoonCustomers = 0;
  const customers: CustomerDue[] = [];

  for (const r of rows) {
    if (r.bills.length === 0) continue;
    let cOwed = new Decimal(0);
    let cOverdue = new Decimal(0);
    let cSoon = new Decimal(0);
    let daysLate = 0;
    let overdueBills = 0;
    let nextDueDate: string | null = null;
    for (const b of r.bills) {
      cOwed = cOwed.plus(b.unpaid);
      if (b.overdue) {
        cOverdue = cOverdue.plus(b.unpaid);
        overdueBills += 1;
        daysLate = Math.max(daysLate, b.daysLate);
      } else if (b.dueDate <= soonLimit) {
        cSoon = cSoon.plus(b.unpaid);
      }
      if (nextDueDate === null || b.dueDate < nextDueDate) nextDueDate = b.dueDate;
    }
    owed = owed.plus(cOwed);
    overdue = overdue.plus(cOverdue);
    dueSoon = dueSoon.plus(cSoon);
    customersOwing += 1;
    if (cOverdue.greaterThan(0)) overdueCustomers += 1;
    if (cSoon.greaterThan(0)) dueSoonCustomers += 1;
    {
      customers.push({
        customerId: r.customerId,
        name: r.name,
        phone: r.phone,
        owed: cOwed.toFixed(2),
        overdue: cOverdue.toFixed(2),
        dueSoon: cSoon.toFixed(2),
        daysLate,
        nextDueDate,
        overdueBills,
      });
    }
  }

  customers.sort((a, b) =>
    b.daysLate !== a.daysLate
      ? b.daysLate - a.daysLate
      : (a.nextDueDate ?? '') < (b.nextDueDate ?? '')
        ? -1
        : (a.nextDueDate ?? '') > (b.nextDueDate ?? '')
          ? 1
          : a.name.localeCompare(b.name),
  );

  return {
    owed: owed.toFixed(2),
    customersOwing,
    overdue: overdue.toFixed(2),
    overdueCustomers,
    dueSoon: dueSoon.toFixed(2),
    dueSoonCustomers,
    customers,
  };
}
