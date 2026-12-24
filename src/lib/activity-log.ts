import Decimal from 'decimal.js';
import { and, desc, eq, gte, like, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/src/db';
import { activityLog, customers, products, sales, suppliers } from '@/src/db/schema';
import { user } from '@/src/db/auth-schema';
import { getColomboDayRange } from '@/src/lib/dates';
import { formatLKR } from '@/src/lib/money';

/*
 * The activity log: who changed what, for the super admin. Each change is one small INSERT
 * after it has been saved, so it adds about a millisecond to a save and nothing to pages that
 * only read. Writing an entry never makes the change itself fail: an error here is only
 * printed to the server log. Entries older than KEEP_DAYS are deleted at most once a day.
 */

export const KEEP_DAYS = 365;
const PRUNE_EVERY_MS = 24 * 60 * 60 * 1000;

export const ACTIVITY_AREAS = {
  sales: 'Sales',
  returns: 'Returns',
  products: 'Products',
  stock: 'Stock',
  customers: 'Customers',
  suppliers: 'Suppliers',
  cashup: 'Cash-up',
  offline: 'Offline tills',
  settings: 'Settings',
  staff: 'Staff',
  signin: 'Sign-in',
} as const;
export type ActivityArea = keyof typeof ACTIVITY_AREAS;

export interface ActivityActor {
  id: string;
  name?: string | null;
  role?: string | null;
}

export interface FieldChange {
  field: string;
  from: string;
  to: string;
}

export interface ActivityEntry {
  action: string;
  area: ActivityArea;
  summary: string;
  entityId?: string | number | null;
  changes?: FieldChange[] | null;
}

let lastPrune = 0;

async function requestIp(): Promise<string | null> {
  try {
    const { headers } = await import('next/headers');
    const h = await headers();
    const forwarded = h.get('x-forwarded-for')?.split(',')[0]?.trim();
    return (forwarded || h.get('x-real-ip') || null)?.slice(0, 64) ?? null;
  } catch {
    return null; // not in a request (tests, scripts)
  }
}

/** Records one entry. Never throws. */
export async function logActivity(actor: ActivityActor | null, entry: ActivityEntry, ip?: string | null): Promise<void> {
  try {
    let name = actor?.name ?? null;
    let role = actor?.role ?? null;
    if (actor && (!name || !role)) {
      const [row] = await db.select({ name: user.name, role: user.role }).from(user).where(eq(user.id, actor.id));
      name = name ?? row?.name ?? null;
      role = role ?? row?.role ?? null;
    }
    await db.insert(activityLog).values({
      userId: actor?.id ?? null,
      userName: name?.slice(0, 255) ?? null,
      userRole: role?.slice(0, 32) ?? null,
      action: entry.action.slice(0, 64),
      area: entry.area,
      entityId: entry.entityId == null ? null : String(entry.entityId).slice(0, 64),
      summary: entry.summary.slice(0, 500),
      changes: entry.changes && entry.changes.length > 0 ? entry.changes : null,
      ip: ip === undefined ? await requestIp() : ip,
    });
    if (Date.now() - lastPrune > PRUNE_EVERY_MS) {
      lastPrune = Date.now();
      await pruneActivityLog();
    }
  } catch (err) {
    console.error('[activity-log] could not record', entry.action, err instanceof Error ? err.message : err);
  }
}

/** Deletes entries older than KEEP_DAYS. Returns how many went. */
export async function pruneActivityLog(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000);
  const [res] = (await db.delete(activityLog).where(lt(activityLog.createdAt, cutoff))) as unknown as [{ affectedRows: number }];
  return res?.affectedRows ?? 0;
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '(empty)';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (Array.isArray(v)) return v.length === 0 ? '(empty)' : v.map((x) => show(x)).join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function same(a: unknown, b: unknown): boolean {
  const blank = (v: unknown) => v === null || v === undefined || v === '';
  if (blank(a) && blank(b)) return true;
  const num = (v: unknown) =>
    (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()))) ? new Decimal(String(v).trim()) : null;
  const na = num(a);
  const nb = num(b);
  if (na && nb) return na.equals(nb);
  return show(a) === show(b);
}

/**
 * The fields that differ between two versions of a record, with readable names.
 * `fields` maps a property to its label; only those properties are compared.
 */
export function diffFields<T extends Record<string, unknown>>(
  before: T | null | undefined,
  after: T | null | undefined,
  fields: Partial<Record<keyof T & string, string>>,
): FieldChange[] {
  const out: FieldChange[] = [];
  for (const [key, label] of Object.entries(fields) as Array<[string, string]>) {
    const a = before?.[key];
    const b = after?.[key];
    if (!same(a, b)) out.push({ field: label, from: show(a), to: show(b) });
  }
  return out;
}

/** Money for a summary line: "Rs. 1,250.00". */
export const rs = (v: unknown) => {
  try {
    return formatLKR(String(v ?? 0));
  } catch {
    return `Rs. ${String(v)}`;
  }
};

// Names for summary lines (a missing record falls back to its id)
export async function saleLabel(saleId: number): Promise<string> {
  const [r] = await db.select({ no: sales.receiptNumber }).from(sales).where(eq(sales.id, saleId));
  return r?.no ?? `sale #${saleId}`;
}
export async function productLabel(productId: number): Promise<string> {
  const [r] = await db.select({ name: products.name, part: products.partNumber }).from(products).where(eq(products.id, productId));
  return r ? `${r.part} ${r.name}` : `product #${productId}`;
}
export async function customerLabel(customerId: number): Promise<string> {
  const [r] = await db.select({ name: customers.name }).from(customers).where(eq(customers.id, customerId));
  return r?.name ?? `customer #${customerId}`;
}
export async function supplierLabel(supplierId: number): Promise<string> {
  const [r] = await db.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, supplierId));
  return r?.name ?? `supplier #${supplierId}`;
}

// ---------------------------------------------------------------------------
// Reading the log
// ---------------------------------------------------------------------------

export interface ActivityFilters {
  userId?: string | null;
  area?: string | null;
  from?: string | null; // YYYY-MM-DD, Colombo
  to?: string | null;
  q?: string | null;
  page?: number;
  pageSize?: number;
}

export interface ActivityRow {
  id: number;
  createdAt: Date;
  userId: string | null;
  userName: string | null;
  userRole: string | null;
  action: string;
  area: string;
  entityId: string | null;
  summary: string;
  changes: FieldChange[] | null;
  ip: string | null;
}

export async function listActivity(filters: ActivityFilters): Promise<{ rows: ActivityRow[]; total: number; page: number; pageSize: number }> {
  const pageSize = Math.min(Math.max(filters.pageSize ?? 50, 1), 200);
  const page = Math.max(filters.page ?? 1, 1);
  const where: SQL[] = [];
  if (filters.userId) where.push(eq(activityLog.userId, filters.userId));
  if (filters.area) where.push(eq(activityLog.area, filters.area));
  if (filters.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from)) where.push(gte(activityLog.createdAt, getColomboDayRange(filters.from).startUtc));
  if (filters.to && /^\d{4}-\d{2}-\d{2}$/.test(filters.to)) where.push(lte(activityLog.createdAt, getColomboDayRange(filters.to).endUtc));
  const q = filters.q?.trim();
  if (q) {
    const pat = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(or(like(activityLog.summary, pat), like(activityLog.userName, pat), eq(activityLog.entityId, q))!);
  }
  const cond = where.length ? and(...where) : undefined;

  const [{ n }] = await db.select({ n: sql<number>`COUNT(*)` }).from(activityLog).where(cond);
  const rows = await db
    .select()
    .from(activityLog)
    .where(cond)
    .orderBy(desc(activityLog.createdAt), desc(activityLog.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    rows: rows.map((r) => ({ ...r, changes: (r.changes as FieldChange[] | null) ?? null })),
    total: Number(n),
    page,
    pageSize,
  };
}

/** Everyone who appears in the log, for the filter. */
export async function listActivityUsers(): Promise<Array<{ id: string; name: string }>> {
  const rows = await db
    .select({ id: activityLog.userId, name: sql<string>`MAX(${activityLog.userName})` })
    .from(activityLog)
    .where(sql`${activityLog.userId} IS NOT NULL`)
    .groupBy(activityLog.userId);
  return rows
    .filter((r): r is { id: string; name: string } => !!r.id)
    .map((r) => ({ id: r.id, name: r.name ?? r.id }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
