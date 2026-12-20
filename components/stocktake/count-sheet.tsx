'use client';

import * as React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Check, Loader2, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cancelStockTake, completeStockTake, saveCount } from '@/src/actions/stocktake';
import { formatLKR } from '@/src/lib/money';
import type { CountRow } from '@/src/lib/stocktake-ops';

type SaveState = 'saving' | 'saved' | 'error';

export function CountSheet({
  takeId,
  rows,
  total,
  countedTotal,
  activeTotal,
  page,
  pageSize,
  isOwner,
}: {
  takeId: number;
  rows: CountRow[];
  total: number;
  countedTotal: number;
  activeTotal: number;
  page: number;
  pageSize: number;
  isOwner: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [values, setValues] = React.useState<Record<number, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.productId, r.countedQty === null ? '' : String(r.countedQty)])),
  );
  const [state, setState] = React.useState<Record<number, SaveState>>({});
  const [query, setQuery] = React.useState(searchParams.get('q') ?? '');
  const [busy, setBusy] = React.useState(false);
  // Whether each part on this page is counted now, as saved; moves the progress bar without a reload.
  const [savedQty, setSavedQty] = React.useState<Record<number, number | null>>({});
  const counted =
    countedTotal +
    rows.reduce((n, r) => {
      if (!(r.productId in savedQty)) return n;
      return n + (savedQty[r.productId] !== null ? 1 : 0) - (r.countedQty !== null ? 1 : 0);
    }, 0);
  const show = searchParams.get('show') ?? 'all';

  const setParam = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    router.push(`${pathname}?${p.toString()}`);
  };

  const save = async (productId: number, original: number | null) => {
    const raw = (values[productId] ?? '').trim();
    const qty = raw === '' ? null : Number(raw);
    const lastSaved = productId in savedQty ? savedQty[productId] : original;
    if (qty === lastSaved) return;
    if (qty !== null && (!Number.isInteger(qty) || qty < 0)) {
      setState((s) => ({ ...s, [productId]: 'error' }));
      return toast.error('Enter a whole number of 0 or more.');
    }
    setState((s) => ({ ...s, [productId]: 'saving' }));
    const res = await saveCount(takeId, productId, qty);
    setState((s) => ({ ...s, [productId]: res.success ? 'saved' : 'error' }));
    if (!res.success) return toast.error(res.error);
    setSavedQty((s) => ({ ...s, [productId]: qty }));
  };

  const apply = async () => {
    if (!confirm(`Apply the counts? Each of the ${counted} counted parts is corrected by the difference found when it was counted; sales made since are kept. Parts you did not count are not changed.`)) return;
    setBusy(true);
    const res = await completeStockTake(takeId);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success(`Stock corrected on ${res.data!.adjusted} parts. Missing stock: ${formatLKR(res.data!.missingValue)}`);
    router.refresh();
  };

  const cancel = async () => {
    if (!confirm('Cancel this stock-take? The counts are discarded and stock is not changed.')) return;
    const res = await cancelStockTake(takeId);
    if (!res.success) return toast.error(res.error);
    router.push('/inventory/stock-take');
  };

  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3">
        <div className="text-sm">
          <span className="font-semibold">{counted}</span> of {activeTotal} parts counted
          <div className="mt-1 h-1.5 w-56 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary" style={{ width: `${activeTotal ? Math.min(100, (counted / activeTotal) * 100) : 0}%` }} />
          </div>
        </div>
        {isOwner && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={cancel}>Cancel stock-take</Button>
            <Button onClick={apply} disabled={busy || counted === 0} className="gap-1.5">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Apply counts
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <form
          className="relative w-full max-w-sm"
          onSubmit={(e) => {
            e.preventDefault();
            setParam({ q: query.trim() || null, page: null });
          }}
        >
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Part no, name or rack / bin, then Enter" className="h-9 pl-8 text-sm" />
        </form>
        {(['all', 'uncounted', 'counted'] as const).map((s) => (
          <Button key={s} size="sm" variant={show === s ? 'secondary' : 'ghost'} onClick={() => setParam({ show: s === 'all' ? null : s, page: null })}>
            {s === 'all' ? 'All' : s === 'uncounted' ? 'Not counted' : 'Counted'}
          </Button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 text-xs">
              <TableHead>Rack / Bin</TableHead>
              <TableHead>Part</TableHead>
              {isOwner && <TableHead className="text-right">On system</TableHead>}
              <TableHead className="w-32 text-right">Counted</TableHead>
              {isOwner && <TableHead className="w-24 text-right">Difference</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody className="text-xs">
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={isOwner ? 5 : 3} className="py-8 text-center text-muted-foreground">No parts here.</TableCell>
              </TableRow>
            )}
            {rows.map((r) => {
              const v = values[r.productId] ?? '';
              const diff =
                r.systemQty === null || v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v) - r.systemQty;
              const st = state[r.productId];
              return (
                <TableRow key={r.productId}>
                  <TableCell className="font-mono">{r.binLocation || '-'}</TableCell>
                  <TableCell>
                    <div className="font-mono font-semibold">{r.partNumber}</div>
                    <div className="text-muted-foreground">
                      {r.name}
                      {r.brandName && ` · ${r.brandName}`}
                    </div>
                  </TableCell>
                  {isOwner && <TableCell className="text-right font-mono">{r.systemQty} {r.unit}</TableCell>}
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {st === 'saving' && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
                      {st === 'saved' && <Check className="h-3.5 w-3.5 text-emerald-600" />}
                      <Input
                        aria-label={`Counted quantity of ${r.partNumber}`}
                        inputMode="numeric"
                        value={v}
                        onChange={(e) => setValues((s) => ({ ...s, [r.productId]: e.target.value }))}
                        onBlur={() => save(r.productId, r.countedQty)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            (e.currentTarget.closest('tr')?.nextElementSibling?.querySelector('input') as HTMLInputElement | null)?.focus();
                            e.currentTarget.blur();
                          }
                        }}
                        className={`h-8 w-20 text-right font-mono ${st === 'error' ? 'border-destructive' : ''}`}
                      />
                    </div>
                  </TableCell>
                  {isOwner && (
                    <TableCell className={`text-right font-mono font-semibold ${diff === null || diff === 0 ? 'text-muted-foreground' : diff < 0 ? 'text-destructive' : 'text-emerald-600'}`}>
                      {diff === null ? '' : diff > 0 ? `+${diff}` : diff}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setParam({ page: String(page - 1) })}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setParam({ page: String(page + 1) })}>Next</Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Count what is on the shelf; counts save as you type (press Enter to move down). Each count is compared with
        the system at the moment you save it, so sales made after a shelf is counted are not undone when the owner
        applies. Count a shelf in one go, while nobody is selling from it.
      </p>
    </div>
  );
}
