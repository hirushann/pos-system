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
import { renameTillAction, resolveOfflineFlagAction } from '@/src/actions/offline';
import { formatLKR } from '@/src/lib/money';
import type { OfflineFlagRow } from '@/src/lib/offline-ops';
import type { OfflineFlagKind } from '@/src/db/schema';

const KIND_LABELS: Record<OfflineFlagKind, string> = {
  stock_negative: 'Stock below zero',
  over_credit_limit: 'Over credit limit',
  price_differs: 'Price differs',
  product_inactive: 'Part switched off',
  discount_over_limit: 'Discount over limit',
  printed_number_differs: 'Printed number differs',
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
