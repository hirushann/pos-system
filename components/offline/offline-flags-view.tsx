'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Check, Loader2, Pencil } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { renameTillAction, resolveOfflineFlagAction, resolveRejectedBillAction } from '@/src/actions/offline';
import { formatLKR } from '@/src/lib/money';
import type { OfflineFlagRow, RejectedBillRow } from '@/src/lib/offline-ops';
import type { OfflineFlagKind } from '@/src/db/schema';

const KIND_LABELS: Record<OfflineFlagKind, string> = {
  stock_negative: 'Stock below zero',
  over_credit_limit: 'Over credit limit',
  price_differs: 'Price differs',
  product_inactive: 'Part switched off',
  discount_over_limit: 'Discount over limit',
  printed_number_differs: 'Printed number differs',
  cashier_changed: 'Cashier changed',
  price_level: 'Wrong price level',
  bill_time: 'Bill date',
};

const when = (d: Date | string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(d));

export function OfflineFlagsView({ flags, showAll }: { flags: OfflineFlagRow[]; showAll: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<number | null>(null);

  const resolve = async (id: number) => {
    setBusy(id);
    try {
      const res = await resolveOfflineFlagAction(id);
      if (!res.success) toast.error(res.error ?? 'Could not mark it as checked');
      else {
        toast.success('Marked as checked');
        router.refresh();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not mark it as checked');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-xl border bg-card">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <h2 className="font-semibold">{showAll ? 'All offline checks' : 'Still to check'}</h2>
        <Link href={showAll ? '/offline-sales' : '/offline-sales?show=all'} className="text-xs font-medium underline underline-offset-2">
          {showAll ? 'Show only open ones' : 'Show checked ones too'}
        </Link>
      </div>
      {flags.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">Nothing to check. Every offline bill matched.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Bill</TableHead>
              <TableHead>What to check</TableHead>
              <TableHead className="hidden md:table-cell">Till · cashier</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="w-32 text-right" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {flags.map((f) => (
              <TableRow key={f.id}>
                <TableCell className="align-top">
                  <Link href={`/sales/${f.saleId}`} className="font-mono text-sm font-semibold underline-offset-2 hover:underline">
                    {f.receiptNumber}
                  </Link>
                  <div className="text-xs text-muted-foreground">{when(f.saleCreatedAt)}</div>
                </TableCell>
                <TableCell className="align-top whitespace-normal">
                  <Badge variant="secondary" className="mb-1">
                    {KIND_LABELS[f.kind] ?? f.kind}
                  </Badge>
                  <div className="text-sm">{f.detail}</div>
                </TableCell>
                <TableCell className="hidden align-top text-xs text-muted-foreground md:table-cell">
                  {f.tillCode ?? '—'} · {f.cashierName ?? '—'}
                </TableCell>
                <TableCell className="align-top text-right font-mono text-sm">{formatLKR(f.total)}</TableCell>
                <TableCell className="align-top text-right">
                  {f.resolvedAt ? (
                    <span className="text-xs text-muted-foreground">
                      Checked{f.resolvedByName ? ` by ${f.resolvedByName}` : ''}
                    </span>
                  ) : (
                    <Button size="sm" variant="outline" disabled={busy === f.id} onClick={() => resolve(f.id)} className="gap-1.5">
                      {busy === f.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      Checked
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

/** Bills a till made offline that the server could not record: the customer was charged, the shop has no record. */
export function RejectedBillsView({ bills }: { bills: RejectedBillRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<number | null>(null);
  if (bills.length === 0) return null;

  const resolve = async (id: number) => {
    if (!confirm('Mark this bill as dealt with? Do this after entering it by hand (or deciding it needs nothing).')) return;
    setBusy(id);
    try {
      const res = await resolveRejectedBillAction(id);
      if (!res.success) toast.error(res.error ?? 'Could not mark it');
      else {
        toast.success('Marked as dealt with');
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-xl border border-destructive/40 bg-card">
      <div className="border-b px-4 py-3">
        <h2 className="font-semibold text-destructive">Bills that could not be recorded</h2>
        <p className="text-xs text-muted-foreground">
          These were billed (and paid) at a till while it was offline, but the server could not save them, so they are
          not in sales or stock. Enter each one again at the till if needed, then mark it as dealt with.
        </p>
      </div>
      <ul className="divide-y">
        {bills.map((b) => (
          <li key={b.id} className="space-y-2 px-4 py-3 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <span className="font-mono font-semibold">{b.receiptNumber ?? 'No bill number'}</span>
                <span className="text-xs text-muted-foreground">
                  {' '}
                  · {b.billedAt ? when(b.billedAt) : 'time unknown'} · {b.tillCode ?? 'till ?'} · {b.cashierName ?? 'cashier ?'}
                  {b.customerName && ` · ${b.customerName}`}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono">
                  {b.total ? formatLKR(b.total) : '—'} {b.paymentMethod && <span className="text-xs uppercase text-muted-foreground">{b.paymentMethod}</span>}
                </span>
                {b.resolvedAt ? (
                  <span className="text-xs text-muted-foreground">Dealt with</span>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy === b.id} onClick={() => resolve(b.id)} className="gap-1.5">
                    {busy === b.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                    Dealt with
                  </Button>
                )}
              </div>
            </div>
            <p className="text-xs text-destructive">Why: {b.error}</p>
            {b.items.length > 0 && (
              <ul className="text-xs text-muted-foreground">
                {b.items.map((it, i) => (
                  <li key={i} className="font-mono">
                    {it.quantity} × {it.partNumber} {it.productName} @ {it.unitPrice} = {it.lineTotal}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface TillRow {
  id: number;
  code: string;
  name: string;
  lastOfflineSeq: number;
  lastSeenAt: Date | null;
}

export function TillsList({ tills }: { tills: TillRow[] }) {
  return (
    <div className="rounded-xl border bg-card">
      <div className="border-b px-4 py-3">
        <h2 className="font-semibold">Tills</h2>
        <p className="text-xs text-muted-foreground">
          Each browser that opens Checkout gets its own till code. Its offline bills are numbered like T1-000001.
        </p>
      </div>
      {tills.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">No tills yet. A till is added the first time Checkout is opened.</p>
      ) : (
        <ul className="divide-y">
          {tills.map((t) => (
            <TillItem key={t.id} till={t} />
          ))}
        </ul>
      )}
    </div>
  );
}

function TillItem({ till }: { till: TillRow }) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [name, setName] = React.useState(till.name);
  const [saving, setSaving] = React.useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const res = await renameTillAction(till.id, name);
      if (!res.success) toast.error(res.error ?? 'Could not rename the till');
      else {
        setEditing(false);
        router.refresh();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not rename the till');
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
      <span className="w-12 font-mono font-semibold">{till.code}</span>
      {editing ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} className="h-8 w-56" aria-label={`Name for ${till.code}`} autoFocus />
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <>
          <span className="flex-1 font-medium">{till.name}</span>
          <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => setEditing(true)}>
            <Pencil className="h-3.5 w-3.5" /> Rename
          </Button>
        </>
      )}
      <span className="w-full text-xs text-muted-foreground sm:w-auto">
        Last offline bill #{till.lastOfflineSeq} · last seen {till.lastSeenAt ? when(till.lastSeenAt) : 'never'}
      </span>
    </li>
  );
}
