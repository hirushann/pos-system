import { db } from '@/src/db';
import { customers, customerPayments, saleReturns, sales } from '@/src/db/schema';
import { user as userTable } from '@/src/db/auth-schema';
import { and, asc, desc, eq, like, or, sql } from 'drizzle-orm';
import Decimal from 'decimal.js';
import { z } from 'zod';
import { mapDatabaseError } from '@/src/lib/db-errors';
import { looksLikePhone, phoneKey } from '@/src/lib/phone';
import { PRICE_LEVELS, type PriceLevel } from '@/src/lib/price-levels';
import type { User } from '@/src/lib/auth';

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

export async function createCustomerOp(input: unknown, actor: Actor): Promise<OpResult<{ id: number }>> {
  const parsed = customerSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error);
  const data = parsed.data;
  const twin = await samePhoneCustomer(data.phone);
  if (twin) return phoneTaken(twin.name);
  // Price level and credit are the owner's call; a cashier can still add a walk-in to the list.
  const values =
    actor.role === 'owner' ? data : { ...data, priceLevel: 'retail' as const, creditLimit: '0.00', isActive: true };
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

export async function updateCustomerOp(customerId: number, input: unknown, actor: Actor): Promise<OpResult> {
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

export async function recordCustomerPaymentOp(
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
          receivedBy: actor.id,
        })
        .$returningId();
      return { success: true, data: { id, balance: owed.minus(amount).toFixed(2) } };
    });
  } catch (err) {
    return { success: false, error: mapDatabaseError(err, 'Could not record the payment.') };
  }
}

export async function deleteCustomerPaymentOp(paymentId: number, actor: Actor): Promise<OpResult> {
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
      })
      .from(customerPayments)
      .leftJoin(userTable, eq(userTable.id, customerPayments.receivedBy))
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
    })),
    ...paymentRows.map((p) => ({
      kind: 'payment' as const,
      id: p.id,
      date: p.createdAt,
      reference: p.reference ?? '',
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
  };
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
