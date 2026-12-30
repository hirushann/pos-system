import { db } from '@/src/db';
import { customers, customerPayments, saleReturns, sales } from '@/src/db/schema';
import { user as userTable } from '@/src/db/auth-schema';
import { and, asc, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import Decimal from 'decimal.js';
import { z } from 'zod';
import { mapDatabaseError } from '@/src/lib/db-errors';
import { looksLikePhone, phoneKey } from '@/src/lib/phone';
import { PRICE_LEVELS, type PriceLevel } from '@/src/lib/price-levels';
import type { User } from '@/src/lib/auth';
import { getColomboDateString } from '@/src/lib/dates';
import {
  DEFAULT_CREDIT_DAYS,
  MAX_CREDIT_DAYS,
  openBills,
  summarizeCreditDue,
  type CreditBill,
  type CreditDueSummary,
  type OpenBill,
} from '@/src/lib/credit-due';
import { customerLabel, diffFields, logActivity, rs } from '@/src/lib/activity-log';

/*
 * Customers (garages, wholesale buyers, regulars), their price level and what they owe.
 * Owed = completed credit sales (and cheque sales whose cheque bounced) - their credit returns - payments
 * received. Voiding a credit sale lowers it by itself.
 *
 * Not a 'use server' file: these take the acting user as an argument. The server actions in
 * src/actions/customers.ts authenticate first and then call these.
 */

export interface OpResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  fieldErrors?: Record<string, string>;
}

type Actor = Pick<User, 'id' | 'role'>;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Cannot exceed ${max} characters`)
    .nullish()
    .transform((v) => (v ? v : null));

const moneyText = /^\d{1,10}(\.\d{1,2})?$/;

export const customerSchema = z.object({
  name: z.string().trim().min(1, 'Customer name is required').max(255),
  phone: optionalText(30),
  priceLevel: z.enum(PRICE_LEVELS).default('retail'),
  /** Empty = no limit. */
  creditLimit: z
    .string()
    .trim()
    .nullish()
    .refine((v) => !v || moneyText.test(v), 'Credit limit must be a number such as 50000')
    .transform((v) => (v ? new Decimal(v).toFixed(2) : null)),
  /** Days a credit bill may stay unpaid. Empty = the usual 30. */
  creditDays: z
    .union([z.number(), z.string().trim()])
    .nullish()
    .transform((v) => (v === '' || v === null || v === undefined ? DEFAULT_CREDIT_DAYS : Number(v)))
    .pipe(
      z
        .number({ error: 'Days to pay must be a number' })
        .int('Days to pay must be a whole number of days')
        .min(0, 'Days to pay cannot be below 0')
        .max(MAX_CREDIT_DAYS, `Days to pay can be at most ${MAX_CREDIT_DAYS}`),
    ),
  address: optionalText(255),
  notes: optionalText(2000),
  isActive: z.boolean().default(true),
});

export const customerPaymentSchema = z.object({
  customerId: z.number().int().positive(),
  amount: z
    .string()
    .trim()
    .regex(moneyText, 'Amount must be a number such as 1500 or 1500.50')
    .refine((v) => new Decimal(v).greaterThan(0), 'Amount must be more than zero'),
  method: z.enum(['cash', 'card', 'cheque', 'bank_transfer']),
  reference: optionalText(255),
  note: optionalText(1000),
  /** Paid against this credit bill: it clears this bill first. */
  saleId: z.number().int().positive().nullish().transform((v) => v ?? null),
});

function fail(err: z.ZodError): OpResult<never> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of err.issues) fieldErrors[issue.path[0]?.toString() || 'form'] = issue.message;
  return { success: false, error: err.issues[0]?.message || 'Invalid input', fieldErrors };
}

/** What the customer owes now (negative = they have paid in advance). */
export async function getCustomerBalance(customerId: number, tx: Tx | typeof db = db): Promise<Decimal> {
  const [row] = await tx
    .select({
      owed: sql<string>`(
        SELECT COALESCE(SUM(s.total), 0) FROM ${sales} s
        WHERE s.customer_id = ${customerId}
          AND (s.payment_method = 'credit' OR (s.payment_method = 'cheque' AND s.cheque_status = 'bounced')) AND s.status = 'completed'
      ) - (
        SELECT COALESCE(SUM(r.refund_amount), 0) FROM ${saleReturns} r
        INNER JOIN ${sales} s ON s.id = r.sale_id
        WHERE s.customer_id = ${customerId}
          AND r.refund_method = 'credit' AND s.status = 'completed'
      ) - (
        SELECT COALESCE(SUM(p.amount), 0) FROM ${customerPayments} p
        WHERE p.customer_id = ${customerId}
      )`,
    })
    .from(sql`(SELECT 1) AS one`);
  return new Decimal(row?.owed ?? 0);
}

/**
 * What the customer owed right after a given credit sale: their credit sales up to and
 * including it, less credit returns and payments made by then. Used on reprinted bills.
 */
export async function getCustomerBalanceAfterSale(customerId: number, saleId: number, at: Date): Promise<string> {
  const [row] = await db
    .select({
      owed: sql<string>`(
        SELECT COALESCE(SUM(s.total), 0) FROM ${sales} s
        WHERE s.customer_id = ${customerId} AND s.id <= ${saleId}
          AND (s.payment_method = 'credit' OR (s.payment_method = 'cheque' AND s.cheque_status = 'bounced')) AND s.status = 'completed'
      ) - (
        SELECT COALESCE(SUM(r.refund_amount), 0) FROM ${saleReturns} r
        INNER JOIN ${sales} s ON s.id = r.sale_id
        WHERE s.customer_id = ${customerId} AND r.created_at <= ${at}
          AND r.refund_method = 'credit' AND s.status = 'completed'
      ) - (
        SELECT COALESCE(SUM(p.amount), 0) FROM ${customerPayments} p
        WHERE p.customer_id = ${customerId} AND p.created_at <= ${at}
      )`,
    })
    .from(sql`(SELECT 1) AS one`);
  return new Decimal(row?.owed ?? 0).toFixed(2);
}

// Correlated balance for list queries (customers table aliased as `customers`).
export const balanceSql = sql<string>`(
  SELECT COALESCE(SUM(s.total), 0) FROM ${sales} s
  WHERE s.customer_id = \`customers\`.\`id\`
    AND (s.payment_method = 'credit' OR (s.payment_method = 'cheque' AND s.cheque_status = 'bounced')) AND s.status = 'completed'
) - (
  SELECT COALESCE(SUM(r.refund_amount), 0) FROM ${saleReturns} r
  INNER JOIN ${sales} s ON s.id = r.sale_id
  WHERE s.customer_id = \`customers\`.\`id\`
    AND r.refund_method = 'credit' AND s.status = 'completed'
) - (
  SELECT COALESCE(SUM(p.amount), 0) FROM ${customerPayments} p
  WHERE p.customer_id = \`customers\`.\`id\`
)`;

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

/** Another customer already saved with this phone number (compared by its digits), if any. */
async function samePhoneCustomer(phone: string | null, exceptId?: number) {
  const key = phoneKey(phone);
  if (key.length < 7) return null;
  const [row] = await db
    .select({ id: customers.id, name: customers.name })
    .from(customers)
    .where(
      and(
        sql`REGEXP_REPLACE(${customers.phone}, '[^0-9]', '') LIKE ${`%${key}`}`,
        exceptId ? sql`${customers.id} <> ${exceptId}` : undefined,
      ),
    )
    .limit(1);
  return row ?? null;
}

const phoneTaken = (name: string): OpResult<never> => ({
  success: false,
  error: `${name} already has this phone number. Pick them instead of adding them again.`,
  fieldErrors: { phone: `Already used by ${name}` },
});

async function createCustomerOpUnlogged(input: unknown, actor: Actor): Promise<OpResult<{ id: number }>> {
  const parsed = customerSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error);
  const data = parsed.data;
  const twin = await samePhoneCustomer(data.phone);
  if (twin) return phoneTaken(twin.name);
  // Price level and credit are the owner's call; a cashier can still add a walk-in to the list.
  const values =
    actor.role === 'owner'
      ? data
      : { ...data, priceLevel: 'retail' as const, creditLimit: '0.00', creditDays: DEFAULT_CREDIT_DAYS, isActive: true };
  try {
    const [{ id }] = await db
      .insert(customers)
      .values(values)
      .$returningId();
    return { success: true, data: { id } };
  } catch (err) {
    return { success: false, error: mapDatabaseError(err, 'Could not save the customer.') };
  }
}

async function updateCustomerOpUnlogged(customerId: number, input: unknown, actor: Actor): Promise<OpResult> {
  if (actor.role !== 'owner') return { success: false, error: 'Only the owner can edit customers.' };
  const parsed = customerSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error);
  const twin = await samePhoneCustomer(parsed.data.phone, customerId);
  if (twin) return phoneTaken(twin.name);
  try {
    const [res] = await db
      .update(customers)
      .set(parsed.data)
      .where(eq(customers.id, customerId));
    if (res.affectedRows === 0) return { success: false, error: 'Customer not found.' };
    return { success: true };
  } catch (err) {
    return { success: false, error: mapDatabaseError(err, 'Could not save the customer.') };
  }
}

// ---------------------------------------------------------------------------
// Payments towards what a customer owes
// ---------------------------------------------------------------------------

async function recordCustomerPaymentOpUnlogged(
  input: unknown,
  actor: Actor,
): Promise<OpResult<{ id: number; balance: string }>> {
  const parsed = customerPaymentSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error);
  const data = parsed.data;
  // Cash goes in the drawer, so cash-up shows if it isn't really there. Card, cheque and bank
  // transfer can only be checked against the bank, so only the owner records them.
  if (data.method !== 'cash' && actor.role !== 'owner') {
    return {
      success: false,
      error: 'Cashiers can record cash payments only. Card, cheque and bank transfer payments are recorded by the owner.',
      fieldErrors: { method: 'Cash only' },
    };
  }
  if ((data.method === 'cheque' || data.method === 'bank_transfer') && !data.reference) {
    const what = data.method === 'cheque' ? 'cheque number' : 'transfer or slip reference';
    return { success: false, error: `Enter the ${what}.`, fieldErrors: { reference: `Enter the ${what}` } };
  }
  try {
    return await db.transaction(async (tx) => {
      // Lock the customer so two payments (or a payment and a credit sale) don't race.
      const [cust] = await tx
        .select({ id: customers.id })
        .from(customers)
        .where(eq(customers.id, data.customerId))
        .for('update');
      if (!cust) return { success: false, error: 'Customer not found.' };

      const owed = await getCustomerBalance(data.customerId, tx);
      const amount = new Decimal(data.amount);
      if (data.saleId) {
        const [bill] = await tx
          .select({ customerId: sales.customerId, receiptNumber: sales.receiptNumber })
          .from(sales)
          .where(and(eq(sales.id, data.saleId), sql`${owedSaleSql('sales')}`));
        if (!bill || bill.customerId !== data.customerId) {
          return { success: false, error: 'This bill is not an unpaid credit bill of this customer.' };
        }
        const unpaid = await unpaidOnBill(data.customerId, data.saleId);
        if (unpaid.lessThanOrEqualTo(0)) return { success: false, error: `${bill.receiptNumber} is already paid.` };
        if (amount.greaterThan(unpaid)) {
          return {
            success: false,
            error: `Rs. ${unpaid.toFixed(2)} is unpaid on ${bill.receiptNumber}. The payment cannot be more than that.`,
            fieldErrors: { amount: `At most ${unpaid.toFixed(2)}` },
          };
        }
      }
      if (amount.greaterThan(owed)) {
        return {
          success: false,
          error: owed.greaterThan(0)
            ? `This customer owes Rs. ${owed.toFixed(2)}. The payment cannot be more than that.`
            : 'This customer does not owe anything.',
        };
      }
      const [{ id }] = await tx
        .insert(customerPayments)
        .values({
          customerId: data.customerId,
          amount: amount.toFixed(2),
          method: data.method,
          reference: data.reference,
          note: data.note,
          saleId: data.saleId,
          receivedBy: actor.id,
        })
        .$returningId();
      return { success: true, data: { id, balance: owed.minus(amount).toFixed(2) } };
    });
  } catch (err) {
    return { success: false, error: mapDatabaseError(err, 'Could not record the payment.') };
  }
}

async function deleteCustomerPaymentOpUnlogged(paymentId: number, actor: Actor): Promise<OpResult> {
  if (actor.role !== 'owner') return { success: false, error: 'Only the owner can delete payments.' };
  const [res] = await db
    .delete(customerPayments)
    .where(eq(customerPayments.id, paymentId));
  if (res.affectedRows === 0) return { success: false, error: 'Payment not found.' };
  return { success: true };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface CustomerListItem {
  id: number;
  name: string;
  phone: string | null;
  priceLevel: PriceLevel;
  creditLimit: string | null;
  /** Days a credit bill may stay unpaid. */
  creditDays: number;
  isActive: boolean;
  balance: string;
}

export async function listCustomers(
  opts: { search?: string | null; owingOnly?: boolean; activeOnly?: boolean; limit?: number } = {},
): Promise<CustomerListItem[]> {
  const term = opts.search?.trim();
  const rows = await db
    .select({
      id: customers.id,
      name: customers.name,
      phone: customers.phone,
      priceLevel: customers.priceLevel,
      creditLimit: customers.creditLimit,
      creditDays: customers.creditDays,
      isActive: customers.isActive,
      balance: balanceSql,
    })
    .from(customers)
    .where(
      and(
        opts.activeOnly ? eq(customers.isActive, true) : undefined,
        term
          ? or(
              like(customers.name, `%${term}%`),
              like(customers.phone, `%${term}%`),
              // 0771234567 finds 077-123 4567 and +94 77 123 4567
              looksLikePhone(term)
                ? sql`REGEXP_REPLACE(${customers.phone}, '[^0-9]', '') LIKE ${`%${phoneKey(term)}%`}`
                : undefined,
            )
          : undefined,
        opts.owingOnly ? sql`${balanceSql} > 0` : undefined,
      ),
    )
    .orderBy(asc(customers.name))
    .limit(Math.min(opts.limit ?? 500, 500));
  return rows.map((r) => ({
    ...r,
    priceLevel: r.priceLevel as PriceLevel,
    balance: new Decimal(r.balance ?? 0).toFixed(2),
  }));
}

export interface LedgerEntry {
  kind: 'sale' | 'payment' | 'return';
  id: number;
  date: Date;
  reference: string;
  /** Positive = adds to what they owe; negative = payment. */
  amount: string;
  method: string;
  voided: boolean;
  /** A cheque sale whose cheque bounced: it now adds to what they owe. */
  bounced?: boolean;
  /** Who recorded a payment. */
  by?: string | null;
  /** Credit sales: when it should be paid by. */
  dueDate?: string | null;
}

export async function getCustomerDetail(customerId: number) {
  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.id, customerId));
  if (!customer) return null;

  const [saleRows, paymentRows, returnRows, balance] = await Promise.all([
    db
      .select({
        id: sales.id,
        date: sales.createdAt,
        receiptNumber: sales.receiptNumber,
        total: sales.total,
        paymentMethod: sales.paymentMethod,
        status: sales.status,
        chequeStatus: sales.chequeStatus,
        dueDate: sales.dueDate,
      })
      .from(sales)
      .where(eq(sales.customerId, customerId))
      .orderBy(desc(sales.createdAt))
      .limit(500),
    db
      .select({
        id: customerPayments.id,
        createdAt: customerPayments.createdAt,
        reference: customerPayments.reference,
        amount: customerPayments.amount,
        method: customerPayments.method,
        by: userTable.name,
        bill: sales.receiptNumber,
      })
      .from(customerPayments)
      .leftJoin(userTable, eq(userTable.id, customerPayments.receivedBy))
      .leftJoin(sales, eq(sales.id, customerPayments.saleId))
      .where(eq(customerPayments.customerId, customerId))
      .orderBy(desc(customerPayments.createdAt))
      .limit(500),
    db
      .select({
        id: saleReturns.id,
        date: saleReturns.createdAt,
        receiptNumber: sales.receiptNumber,
        amount: saleReturns.refundAmount,
        method: saleReturns.refundMethod,
        saleStatus: sales.status,
      })
      .from(saleReturns)
      .innerJoin(sales, eq(sales.id, saleReturns.saleId))
      .where(eq(sales.customerId, customerId))
      .orderBy(desc(saleReturns.createdAt))
      .limit(500),
    getCustomerBalance(customerId),
  ]);
  const today = getColomboDateString(new Date());
  const unpaid = (await loadOpenBills(today, customerId)).get(customerId) ?? [];

  const ledger: LedgerEntry[] = [
    ...saleRows.map((s) => ({
      kind: 'sale' as const,
      id: s.id,
      date: s.date,
      reference: s.receiptNumber,
      amount: s.total,
      method: s.paymentMethod,
      voided: s.status === 'voided',
      bounced: s.paymentMethod === 'cheque' && s.chequeStatus === 'bounced',
      dueDate: s.dueDate,
    })),
    ...paymentRows.map((p) => ({
      kind: 'payment' as const,
      id: p.id,
      date: p.createdAt,
      reference: [p.bill && `For ${p.bill}`, p.reference].filter(Boolean).join(' · '),
      amount: new Decimal(p.amount).negated().toFixed(2),
      method: p.method,
      voided: false,
      by: p.by,
    })),
    ...returnRows.map((r) => ({
      kind: 'return' as const,
      id: r.id,
      date: r.date,
      reference: r.receiptNumber,
      amount: new Decimal(r.amount).negated().toFixed(2),
      method: r.method,
      voided: r.saleStatus === 'voided',
    })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime());

  return {
    customer: { ...customer, priceLevel: customer.priceLevel as PriceLevel },
    balance: balance.toFixed(2),
    ledger,
    openBills: unpaid,
  };
}

// ---------------------------------------------------------------------------
// Due dates: which credit bills are still unpaid, and which are overdue
// ---------------------------------------------------------------------------

/** A sale that adds to what its customer owes: a credit sale, or a cheque sale whose cheque bounced. */
const owedSaleSql = (alias: string) =>
  sql.raw(
    `(${alias}.payment_method = 'credit' OR (${alias}.payment_method = 'cheque' AND ${alias}.cheque_status = 'bounced')) AND ${alias}.status = 'completed'`,
  );

/**
 * Each customer's unpaid bills (payments clear their oldest bills first), keyed by customer.
 * Only customers who owe something have an entry. Pass a customer id to load just that one.
 */
export async function loadOpenBills(today: string, customerId?: number): Promise<Map<number, OpenBill[]>> {
  const forCustomer = customerId ? sql`AND s.customer_id = ${customerId}` : sql``;
  type BillRow = {
    id: number;
    receipt_number: string;
    customer_id: number;
    created_at: Date | string;
    due_date: Date | string | null;
    total: string;
    returned: string;
    paid: string;
  };
  type CreditRow = { customer_id: number; credits: string };
  // mysql2 answers a raw query with [rows, fields]
  const rowsOf = async <T,>(statement: ReturnType<typeof sql>) =>
    ((await db.execute(statement)) as unknown as [T[], unknown])[0];

  const [billRows, creditRows] = await Promise.all([
    rowsOf<BillRow>(sql`
      SELECT s.id, s.receipt_number, s.customer_id, s.created_at, s.due_date, s.total,
        (SELECT COALESCE(SUM(r.refund_amount), 0) FROM ${saleReturns} r
          WHERE r.sale_id = s.id AND r.refund_method = 'credit') AS returned,
        (SELECT COALESCE(SUM(p.amount), 0) FROM ${customerPayments} p
          WHERE p.sale_id = s.id AND p.customer_id = s.customer_id) AS paid
      FROM ${sales} s
      WHERE s.customer_id IS NOT NULL AND ${owedSaleSql('s')} ${forCustomer}
    `),
    rowsOf<CreditRow>(sql`
      SELECT c.customer_id, SUM(c.amount) AS credits FROM (
        SELECT p.customer_id, p.amount FROM ${customerPayments} p
        ${customerId ? sql`WHERE p.customer_id = ${customerId}` : sql``}
        UNION ALL
        SELECT s.customer_id, r.refund_amount FROM ${saleReturns} r
        INNER JOIN ${sales} s ON s.id = r.sale_id
        WHERE r.refund_method = 'credit' AND s.status = 'completed' AND s.customer_id IS NOT NULL
          AND NOT (${owedSaleSql('s')}) ${forCustomer}
      ) c
      GROUP BY c.customer_id
    `),
  ]);

  const ymd = (v: Date | string) =>
    v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);

  const credits = new Map<number, string>();
  for (const r of creditRows) {
    credits.set(Number(r.customer_id), String(r.credits ?? '0'));
  }
  const byCustomer = new Map<number, CreditBill[]>();
  for (const r of billRows) {
    const createdAt = r.created_at instanceof Date ? r.created_at : new Date(`${String(r.created_at).replace(' ', 'T')}Z`);
    const list = byCustomer.get(Number(r.customer_id)) ?? [];
    list.push({
      saleId: Number(r.id),
      receiptNumber: r.receipt_number,
      billDate: getColomboDateString(createdAt),
      dueDate: r.due_date === null ? null : ymd(r.due_date),
      total: String(r.total),
      returnedToCredit: String(r.returned ?? '0'),
      paidToBill: String(r.paid ?? '0'),
    });
    byCustomer.set(Number(r.customer_id), list);
  }

  const result = new Map<number, OpenBill[]>();
  for (const [id, bills] of byCustomer) {
    const open = openBills(bills, credits.get(id) ?? '0', today);
    if (open.length > 0) result.set(id, open);
  }
  return result;
}

/** What is still unpaid on one credit bill (0 when it is paid or not a credit bill). */
async function unpaidOnBill(customerId: number, saleId: number): Promise<Decimal> {
  const today = getColomboDateString(new Date());
  const bill = (await loadOpenBills(today, customerId)).get(customerId)?.find((b) => b.saleId === saleId);
  return new Decimal(bill?.unpaid ?? 0);
}

export interface BillPayment {
  id: number;
  createdAt: Date;
  amount: string;
  method: string;
  reference: string | null;
  by: string | null;
}

export interface SaleCreditStatus {
  /** Still unpaid on this bill. */
  unpaid: string;
  /** Everything the customer owes, this bill included. */
  customerOwes: string;
  /** Payments taken against this bill. */
  payments: BillPayment[];
}

/**
 * For a credit bill (or a cheque sale whose cheque bounced): what is still unpaid on it, what
 * the customer owes in all, and the payments taken against it. Null for any other sale.
 */
export async function getSaleCreditStatus(saleId: number): Promise<SaleCreditStatus | null> {
  const [bill] = await db
    .select({ customerId: sales.customerId })
    .from(sales)
    .where(and(eq(sales.id, saleId), sql`${owedSaleSql('sales')}`));
  if (!bill?.customerId) return null;
  const [unpaid, owes, payments] = await Promise.all([
    unpaidOnBill(bill.customerId, saleId),
    getCustomerBalance(bill.customerId),
    db
      .select({
        id: customerPayments.id,
        createdAt: customerPayments.createdAt,
        amount: customerPayments.amount,
        method: customerPayments.method,
        reference: customerPayments.reference,
        by: userTable.name,
      })
      .from(customerPayments)
      .leftJoin(userTable, eq(userTable.id, customerPayments.receivedBy))
      .where(eq(customerPayments.saleId, saleId))
      .orderBy(asc(customerPayments.createdAt)),
  ]);
  return { unpaid: unpaid.toFixed(2), customerOwes: Decimal.max(owes, 0).toFixed(2), payments };
}

/** Customer credit for the dashboard: what is owed, overdue and due within a week. */
export async function getCreditDueSummary(today = getColomboDateString(new Date())): Promise<CreditDueSummary> {
  const open = await loadOpenBills(today);
  if (open.size === 0) return summarizeCreditDue([], today);
  const people = await db
    .select({ id: customers.id, name: customers.name, phone: customers.phone })
    .from(customers)
    .where(inArray(customers.id, [...open.keys()]));
  return summarizeCreditDue(
    people.map((p) => ({ customerId: p.id, name: p.name, phone: p.phone, bills: open.get(p.id) ?? [] })),
    today,
  );
}

/** Total owed to the shop across all customers (for the dashboard). */
export async function getTotalReceivable(): Promise<string> {
  const [row] = await db
    .select({
      owed: sql<string>`(
        SELECT COALESCE(SUM(s.total), 0) FROM ${sales} s
        WHERE (s.payment_method = 'credit' OR (s.payment_method = 'cheque' AND s.cheque_status = 'bounced')) AND s.status = 'completed'
      ) - (
        SELECT COALESCE(SUM(r.refund_amount), 0) FROM ${saleReturns} r
        INNER JOIN ${sales} s ON s.id = r.sale_id
        WHERE r.refund_method = 'credit' AND s.status = 'completed'
      ) - (SELECT COALESCE(SUM(p.amount), 0) FROM ${customerPayments} p)`,
    })
    .from(sql`(SELECT 1) AS one`);
  return new Decimal(row?.owed ?? 0).toFixed(2);
}

/**
 * Owner only. A customer with no bills and no payments is deleted. One with any history is
 * made inactive instead (hidden from the checkout picker, kept for its bills, balance and
 * reports), the same rule as products.
 */
async function deleteCustomerOpUnlogged(
  customerId: number,
  actor: Actor,
): Promise<OpResult<{ actionTaken: 'deleted' | 'deactivated' }>> {
  if (actor.role !== 'owner') return { success: false, error: 'Only the owner can delete customers.' };
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.id, customerId)).for('update');
      if (!row) return { success: false, error: 'Customer not found.' };
      const [{ bills }] = await tx.select({ bills: sql<number>`COUNT(*)` }).from(sales).where(eq(sales.customerId, customerId));
      const [{ payments }] = await tx
        .select({ payments: sql<number>`COUNT(*)` })
        .from(customerPayments)
        .where(eq(customerPayments.customerId, customerId));
      if (Number(bills) > 0 || Number(payments) > 0) {
        await tx.update(customers).set({ isActive: false }).where(eq(customers.id, customerId));
        return { success: true, data: { actionTaken: 'deactivated' as const } };
      }
      await tx.delete(customers).where(eq(customers.id, customerId));
      return { success: true, data: { actionTaken: 'deleted' as const } };
    });
  } catch (err) {
    return { success: false, error: mapDatabaseError(err, 'Could not delete the customer.') };
  }
}

export async function deleteCustomerOp(...args: Parameters<typeof deleteCustomerOpUnlogged>): ReturnType<typeof deleteCustomerOpUnlogged> {
  const name = await customerLabel(args[0]);
  const res = await deleteCustomerOpUnlogged(...args);
  if (res.success && res.data) {
    const deleted = res.data.actionTaken === 'deleted';
    await logActivity(args[1], {
      action: deleted ? 'customer.delete' : 'customer.deactivate',
      area: 'customers',
      entityId: args[0],
      summary: deleted ? `Deleted customer ${name}` : `Made customer ${name} inactive (they have bills or payments, so they were kept)`,
    });
  }
  return res;
}

// ---------------------------------------------------------------------------
// Activity log: each change is recorded once it has been saved
// ---------------------------------------------------------------------------

const CUSTOMER_FIELDS = {
  name: 'Name',
  phone: 'Phone',
  priceLevel: 'Price level',
  creditLimit: 'Credit limit',
  creditDays: 'Days to pay',
  address: 'Address',
  notes: 'Notes',
  isActive: 'Active',
} as const;

async function customerRow(id: number) {
  const [row] = await db.select().from(customers).where(eq(customers.id, id));
  return row ?? null;
}

export async function createCustomerOp(...args: Parameters<typeof createCustomerOpUnlogged>): ReturnType<typeof createCustomerOpUnlogged> {
  const res = await createCustomerOpUnlogged(...args);
  if (res.success && res.data) {
    const c = await customerRow(res.data.id);
    await logActivity(args[1], {
      action: 'customer.create',
      area: 'customers',
      entityId: res.data.id,
      summary: `Added customer ${c?.name ?? `#${res.data.id}`}${c ? ` (${c.priceLevel}, limit ${c.creditLimit ? rs(c.creditLimit) : 'none'})` : ''}`,
    });
  }
  return res;
}

export async function updateCustomerOp(...args: Parameters<typeof updateCustomerOpUnlogged>): ReturnType<typeof updateCustomerOpUnlogged> {
  const before = await customerRow(args[0]);
  const res = await updateCustomerOpUnlogged(...args);
  if (res.success) {
    const after = await customerRow(args[0]);
    const changes = diffFields(before ?? {}, after ?? {}, CUSTOMER_FIELDS);
    if (changes.length > 0) {
      await logActivity(args[2], {
        action: 'customer.update',
        area: 'customers',
        entityId: args[0],
        summary: `Edited customer ${after?.name ?? before?.name ?? `#${args[0]}`}`,
        changes,
      });
    }
  }
  return res;
}

export async function recordCustomerPaymentOp(
  ...args: Parameters<typeof recordCustomerPaymentOpUnlogged>
): ReturnType<typeof recordCustomerPaymentOpUnlogged> {
  const res = await recordCustomerPaymentOpUnlogged(...args);
  if (res.success && res.data) {
    const input = args[0] as { customerId: number; amount: string; method: string; reference?: string | null; saleId?: number | null };
    const [bill] = input.saleId
      ? await db.select({ receiptNumber: sales.receiptNumber }).from(sales).where(eq(sales.id, input.saleId))
      : [];
    await logActivity(args[1], {
      action: 'customer.payment',
      area: 'customers',
      entityId: input.customerId,
      summary: `Payment of ${rs(input.amount)} by ${input.method.replace('_', ' ')} from ${await customerLabel(input.customerId)}${bill ? ` for ${bill.receiptNumber}` : ''}${input.reference ? ` (ref ${input.reference})` : ''}, now owes ${rs(res.data.balance)}`,
    });
  }
  return res;
}

export async function deleteCustomerPaymentOp(
  ...args: Parameters<typeof deleteCustomerPaymentOpUnlogged>
): ReturnType<typeof deleteCustomerPaymentOpUnlogged> {
  const [payment] = await db.select().from(customerPayments).where(eq(customerPayments.id, args[0]));
  const res = await deleteCustomerPaymentOpUnlogged(...args);
  if (res.success && payment) {
    await logActivity(args[1], {
      action: 'customer.payment_delete',
      area: 'customers',
      entityId: payment.customerId,
      summary: `Deleted a payment of ${rs(payment.amount)} (${payment.method.replace('_', ' ')}) from ${await customerLabel(payment.customerId)}`,
    });
  }
  return res;
}
