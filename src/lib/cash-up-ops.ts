import { and, desc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import Decimal from 'decimal.js';
import { z } from 'zod';
import { db } from '@/src/db';
import { cashUps, customerPayments, dayOpenings, saleReturns, sales } from '@/src/db/schema';
import { user } from '@/src/db/auth-schema';
import { requireUser } from '@/src/lib/auth-guards';
import { getColomboDateString, getColomboDayRange } from '@/src/lib/dates';
import type { ServerActionResult } from '@/src/lib/sales-ops';
import { getDbErrorKind } from '@/src/lib/db-errors';
import { normaliseMoneyInput } from '@/src/lib/money-input';
import { logActivity, rs } from '@/src/lib/activity-log';

/*
 * End-of-day cash-up for the shop's single shared drawer, one per Colombo calendar day:
 *   expected cash = opening float + cash sales + cash paid in by credit customers - cash refunds
 * then the counted cash and the difference (negative = short, positive = over).
 * Voided sales are left out (their money went back). Figures are saved as they were at
 * closing; anything sold afterwards shows up as "since closing" on the page.
 *
 * The opening float is set at the start of the day (day_openings): whoever opens the shop counts
 * the cash put in the drawer before the first sale, and only the owner can change it after that.
 * A day nobody opened closes with the last float used.
 *
 * The count is blind for cashiers: they enter what is in the drawer without seeing what the
 * system expects (or they could make the count match and pocket the rest).
 */

type Executor = Pick<typeof db, 'select'>;

export interface CashUpRecord {
  id: number;
  businessDate: string;
  openingFloat: string;
  cashSales: string;
  cashSalesCount: number;
  cashRefunds: string;
  cashReceived: string;
  expectedCash: string;
  countedCash: string;
  difference: string;
  notes: string | null;
  closedByName: string;
  closedAt: Date;
}

export interface DayCashFigures {
  cashSales: string;
  cashSalesCount: number;
  cashRefunds: string;
  cardSales: string;
  chequeSales: string;
  cardRefunds: string;
  /** Sold on credit today: owed, not in the drawer. */
  creditSales: string;
  creditSalesCount: number;
  /** Cash credit customers paid towards what they owe. */
  cashReceived: string;
}

/** The cash put in the drawer at the start of a day. */
export interface DayOpening {
  businessDate: string;
  openingFloat: string;
  openedByName: string;
  openedAt: Date;
}

export interface CashUpSummary {
  date: string;
  /** Today's opening float, if the day was opened. */
  opening: DayOpening | null;
  /** Null for a cashier: the count is blind. */
  figures: DayCashFigures | null;
  /** The saved cash-up for this day, if it was closed. */
  closed: CashUpRecord | null;
  /** Opening float to suggest when the day was not opened: the last float used. */
  suggestedFloat: string;
}

/** The opening float for one day, if it was set. */
export async function getDayOpening(date: string, executor: Executor = db): Promise<DayOpening | null> {
  const [row] = await executor
    .select({
      businessDate: dayOpenings.businessDate,
      openingFloat: dayOpenings.openingFloat,
      openedByName: user.name,
      openedAt: dayOpenings.openedAt,
    })
    .from(dayOpenings)
    .leftJoin(user, eq(user.id, dayOpenings.openedBy))
    .where(eq(dayOpenings.businessDate, date));
  return row ? { ...row, openedByName: row.openedByName ?? 'Unknown' } : null;
}

/** The float most recently used before a day: the later of the last opening and the last cash-up. */
async function lastFloatBefore(date: string, executor: Executor = db): Promise<string> {
  const [[opened], [closed]] = await Promise.all([
    executor
      .select({ day: dayOpenings.businessDate, float: dayOpenings.openingFloat })
      .from(dayOpenings)
      .where(lt(dayOpenings.businessDate, date))
      .orderBy(desc(dayOpenings.businessDate))
      .limit(1),
    executor
      .select({ day: cashUps.businessDate, float: cashUps.openingFloat })
      .from(cashUps)
      .where(lt(cashUps.businessDate, date))
      .orderBy(desc(cashUps.businessDate))
      .limit(1),
  ]);
  const latest = !opened ? closed : !closed ? opened : closed.day > opened.day ? closed : opened;
  return latest?.float ?? '0.00';
}

/** What the checkout needs to ask for the opening float: is today opened or closed yet. */
export async function getOpeningStatus(date: string = getColomboDateString()) {
  const [opening, closedRows, suggestedFloat] = await Promise.all([
    getDayOpening(date),
    db.select({ id: cashUps.id }).from(cashUps).where(eq(cashUps.businessDate, date)),
    lastFloatBefore(date),
  ]);
  return { date, opening, closed: closedRows.length > 0, suggestedFloat };
}

/** Live cash, card and cheque totals for one Colombo day. */
export async function getDayCashFigures(date: string, executor: Executor = db): Promise<DayCashFigures> {
  const { startUtc, endUtc } = getColomboDayRange(date);

  const [saleRow] = await executor
    .select({
      cash: sql<string>`COALESCE(SUM(CASE WHEN ${sales.paymentMethod} = 'cash' THEN ${sales.total} ELSE 0 END), 0)`,
      cashCount: sql<string>`COALESCE(SUM(CASE WHEN ${sales.paymentMethod} = 'cash' THEN 1 ELSE 0 END), 0)`,
      card: sql<string>`COALESCE(SUM(CASE WHEN ${sales.paymentMethod} = 'card' THEN ${sales.total} ELSE 0 END), 0)`,
      cheque: sql<string>`COALESCE(SUM(CASE WHEN ${sales.paymentMethod} = 'cheque' THEN ${sales.total} ELSE 0 END), 0)`,
      credit: sql<string>`COALESCE(SUM(CASE WHEN ${sales.paymentMethod} = 'credit' THEN ${sales.total} ELSE 0 END), 0)`,
      creditCount: sql<string>`COALESCE(SUM(CASE WHEN ${sales.paymentMethod} = 'credit' THEN 1 ELSE 0 END), 0)`,
    })
    .from(sales)
    .where(and(eq(sales.status, 'completed'), gte(sales.createdAt, startUtc), lte(sales.createdAt, endUtc)));

  const [refundRow] = await executor
    .select({
      cash: sql<string>`COALESCE(SUM(CASE WHEN ${saleReturns.refundMethod} = 'cash' THEN ${saleReturns.refundAmount} ELSE 0 END), 0)`,
      card: sql<string>`COALESCE(SUM(CASE WHEN ${saleReturns.refundMethod} = 'card' THEN ${saleReturns.refundAmount} ELSE 0 END), 0)`,
    })
    .from(saleReturns)
    .where(and(gte(saleReturns.createdAt, startUtc), lte(saleReturns.createdAt, endUtc)));

  const [receivedRow] = await executor
    .select({ cash: sql<string>`COALESCE(SUM(${customerPayments.amount}), 0)` })
    .from(customerPayments)
    .where(
      and(
        eq(customerPayments.method, 'cash'),
        gte(customerPayments.createdAt, startUtc),
        lte(customerPayments.createdAt, endUtc),
      ),
    );

  const money = (v: string | number | undefined) => new Decimal(v ?? 0).toFixed(2);
  return {
    cashSales: money(saleRow?.cash),
    cashSalesCount: Number(saleRow?.cashCount ?? 0),
    cardSales: money(saleRow?.card),
    chequeSales: money(saleRow?.cheque),
    cashRefunds: money(refundRow?.cash),
    cardRefunds: money(refundRow?.card),
    creditSales: money(saleRow?.credit),
    creditSalesCount: Number(saleRow?.creditCount ?? 0),
    cashReceived: money(receivedRow?.cash),
  };
}

const recordColumns = {
  id: cashUps.id,
  businessDate: cashUps.businessDate,
  openingFloat: cashUps.openingFloat,
  cashSales: cashUps.cashSales,
  cashSalesCount: cashUps.cashSalesCount,
  cashRefunds: cashUps.cashRefunds,
  cashReceived: cashUps.cashReceived,
  expectedCash: cashUps.expectedCash,
  countedCash: cashUps.countedCash,
  difference: cashUps.difference,
  notes: cashUps.notes,
  closedByName: user.name,
  closedAt: cashUps.closedAt,
};

const toRecord = (r: Omit<CashUpRecord, 'closedByName'> & { closedByName: string | null }): CashUpRecord => ({
  ...r,
  closedByName: r.closedByName ?? 'Unknown',
});

/** What a cashier may see of a closed day: who closed it, when, and the count, not the result. */
function blindRecord(r: CashUpRecord): CashUpRecord {
  const hidden = '0.00';
  return {
    ...r,
    cashSales: hidden,
    cashSalesCount: 0,
    cashRefunds: hidden,
    cashReceived: hidden,
    expectedCash: hidden,
    difference: hidden,
  };
}

export async function getCashUpSummary(
  date: string = getColomboDateString(),
  opts: { blind?: boolean } = {},
): Promise<CashUpSummary> {
  const [figures, closedRows, opening, suggestedFloat] = await Promise.all([
    getDayCashFigures(date),
    db.select(recordColumns).from(cashUps).leftJoin(user, eq(user.id, cashUps.closedBy)).where(eq(cashUps.businessDate, date)),
    getDayOpening(date),
    lastFloatBefore(date),
  ]);

  const closed = closedRows[0] ? toRecord(closedRows[0]) : null;
  return {
    date,
    opening,
    figures: opts.blind ? null : figures,
    closed: closed && opts.blind ? blindRecord(closed) : closed,
    suggestedFloat,
  };
}

/** The most recent cash-ups, newest first (owner history). */
export async function getRecentCashUps(limit = 30): Promise<CashUpRecord[]> {
  const rows = await db
    .select(recordColumns)
    .from(cashUps)
    .leftJoin(user, eq(user.id, cashUps.closedBy))
    .orderBy(desc(cashUps.businessDate))
    .limit(limit);
  return rows.map(toRecord);
}

const moneyInput = (label: string) =>
  z
    .string()
    .transform(normaliseMoneyInput)
    .pipe(z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, `${label} must be an amount like 5000 or 5000.00`));

const openInputSchema = z.object({
  openingFloat: moneyInput('Opening balance'),
});

export type OpenDayInput = z.input<typeof openInputSchema>;

export async function openDay(rawInput: OpenDayInput): Promise<ServerActionResult<DayOpening>> {
  const { user: currentUser } = await requireUser();
  return executeOpenDay(rawInput, currentUser);
}

/**
 * Sets today's opening float. Anyone can set it once; after that only the owner can change it,
 * and nobody can once the day is closed (the owner's recount sets it then).
 */
async function executeOpenDayUnlogged(
  rawInput: OpenDayInput,
  currentUser: { id: string; role?: string | null },
  date: string = getColomboDateString(),
): Promise<ServerActionResult<DayOpening> & { previousFloat?: string | null }> {
  const parsed = openInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || 'Invalid opening balance' };
  }
  const float = new Decimal(parsed.data.openingFloat).toFixed(2);

  let previousFloat: string | null = null;
  try {
    await db.transaction(async (tx) => {
      const [closed] = await tx.select({ id: cashUps.id }).from(cashUps).where(eq(cashUps.businessDate, date));
      if (closed) {
        throw new Error(
          currentUser.role === 'owner'
            ? 'Today is already closed. Use Recount on the cash-up to change the opening balance.'
            : 'Today is already closed.',
        );
      }
      const [existing] = await tx
        .select({ id: dayOpenings.id, openingFloat: dayOpenings.openingFloat })
        .from(dayOpenings)
        .where(eq(dayOpenings.businessDate, date))
        .for('update');
      if (existing && currentUser.role !== 'owner') {
        throw new Error('Today’s opening balance is already set. Ask the owner if it needs changing.');
      }
      const values = { openingFloat: float, openedBy: currentUser.id, openedAt: new Date() };
      if (existing) {
        previousFloat = existing.openingFloat;
        await tx.update(dayOpenings).set(values).where(eq(dayOpenings.id, existing.id));
      } else {
        await tx.insert(dayOpenings).values({ businessDate: date, ...values });
      }
    });

    try {
      revalidatePath('/cash-up');
      revalidatePath('/checkout');
    } catch {
      // Ignored outside Next.js request scope
    }

    return { success: true, data: (await getDayOpening(date))!, previousFloat };
  } catch (err: unknown) {
    // Two tills setting it at the same moment: the unique day refuses the second
    if (getDbErrorKind(err) === 'unique') {
      return { success: false, error: 'Today’s opening balance was just set by someone else. Refresh the page.' };
    }
    return { success: false, error: err instanceof Error ? err.message : 'Failed to set the opening balance.' };
  }
}

// Activity log: recorded once the opening float is saved
export async function executeOpenDay(
  ...args: Parameters<typeof executeOpenDayUnlogged>
): Promise<ServerActionResult<DayOpening>> {
  const { previousFloat, ...res } = await executeOpenDayUnlogged(...args);
  if (res.success && res.data) {
    const o = res.data;
    await logActivity(args[1], {
      action: previousFloat ? 'cashup.open_change' : 'cashup.open',
      area: 'cashup',
      entityId: o.businessDate,
      summary: previousFloat
        ? `Changed the opening balance for ${o.businessDate} from ${rs(previousFloat)} to ${rs(o.openingFloat)}`
        : `Opened ${o.businessDate} with ${rs(o.openingFloat)} in the drawer`,
    });
  }
  return res;
}

const closeInputSchema = z.object({
  /** Owner only; anyone else closes with the float set at the start of the day. */
  openingFloat: moneyInput('Opening float').optional().nullable(),
  countedCash: moneyInput('Counted cash'),
  notes: z.string().trim().max(500, 'Notes cannot exceed 500 characters').optional().nullable(),
});

export type CloseCashUpInput = z.input<typeof closeInputSchema>;

export async function closeCashUp(rawInput: CloseCashUpInput): Promise<ServerActionResult<CashUpRecord>> {
  const { user: currentUser } = await requireUser();
  const res = await executeCloseCashUp(rawInput, currentUser);
  // The cashier's count stays blind after closing too
  if (res.success && res.data && currentUser.role !== 'owner') return { success: true, data: blindRecord(res.data) };
  return res;
}

/**
 * Closes today. Anyone can close the day once; only the owner can recount a closed day
 * (which recalculates the figures, e.g. after a late sale).
 */
async function executeCloseCashUpUnlogged(
  rawInput: CloseCashUpInput,
  currentUser: { id: string; role?: string | null },
  date: string = getColomboDateString(),
): Promise<ServerActionResult<CashUpRecord>> {
  const parsed = closeInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || 'Invalid cash-up' };
  }
  const input = parsed.data;

  try {
    await db.transaction(async (tx) => {
      const [existing] = await tx.select({ id: cashUps.id }).from(cashUps).where(eq(cashUps.businessDate, date)).for('update');
      if (existing && currentUser.role !== 'owner') {
        throw new Error('Today has already been closed. Ask the owner if it needs to be recounted.');
      }

      const figures = await getDayCashFigures(date, tx);
      const [opening] = await tx
        .select({ id: dayOpenings.id, openingFloat: dayOpenings.openingFloat })
        .from(dayOpenings)
        .where(eq(dayOpenings.businessDate, date))
        .for('update');
      let float: Decimal;
      if (currentUser.role === 'owner' && input.openingFloat) {
        float = new Decimal(input.openingFloat);
        // The owner's float becomes the day's opening float, so the two never disagree
        if (!opening) {
          await tx.insert(dayOpenings).values({ businessDate: date, openingFloat: float.toFixed(2), openedBy: currentUser.id });
        } else if (!float.equals(opening.openingFloat)) {
          await tx
            .update(dayOpenings)
            .set({ openingFloat: float.toFixed(2), openedBy: currentUser.id, openedAt: new Date() })
            .where(eq(dayOpenings.id, opening.id));
        }
      } else {
        float = new Decimal(opening?.openingFloat ?? (await lastFloatBefore(date, tx)));
      }
      const expected = float.plus(figures.cashSales).plus(figures.cashReceived).minus(figures.cashRefunds);
      const counted = new Decimal(input.countedCash);
      const values = {
        openingFloat: float.toFixed(2),
        cashSales: figures.cashSales,
        cashSalesCount: figures.cashSalesCount,
        cashRefunds: figures.cashRefunds,
        cashReceived: figures.cashReceived,
        expectedCash: expected.toFixed(2),
        countedCash: counted.toFixed(2),
        difference: counted.minus(expected).toFixed(2),
        notes: input.notes || null,
        closedBy: currentUser.id,
        closedAt: new Date(),
      };

      if (existing) {
        await tx.update(cashUps).set(values).where(eq(cashUps.id, existing.id));
      } else {
        await tx.insert(cashUps).values({ businessDate: date, ...values });
      }
    });

    try {
      revalidatePath('/cash-up');
    } catch {
      // Ignored outside Next.js request scope
    }

    const summary = await getCashUpSummary(date);
    return { success: true, data: summary.closed! };
  } catch (err: unknown) {
    // Two people closing at the same moment: the unique day refuses the second
    if (getDbErrorKind(err) === 'unique') {
      return { success: false, error: 'Today was just closed by someone else. Refresh the page.' };
    }
    return { success: false, error: err instanceof Error ? err.message : 'Failed to close the day.' };
  }
}

// Activity log: recorded once the cash-up is saved
export async function executeCloseCashUp(
  ...args: Parameters<typeof executeCloseCashUpUnlogged>
): ReturnType<typeof executeCloseCashUpUnlogged> {
  const res = await executeCloseCashUpUnlogged(...args);
  if (res.success && res.data) {
    const c = res.data;
    const diff = Number(c.difference);
    await logActivity(args[1], {
      action: 'cashup.close',
      area: 'cashup',
      entityId: c.businessDate,
      summary:
        `Closed ${c.businessDate}: counted ${rs(c.countedCash)}, expected ${rs(c.expectedCash)}, ` +
        (diff === 0 ? 'no difference' : diff < 0 ? `short ${rs(-diff)}` : `over ${rs(diff)}`) +
        (c.notes ? `. Note: "${c.notes}"` : ''),
    });
  }
  return res;
}
