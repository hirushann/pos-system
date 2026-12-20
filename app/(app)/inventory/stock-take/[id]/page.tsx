import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { requireUser } from '@/src/lib/auth-guards';
import { getCountSheet, getStockTake, getVarianceReport } from '@/src/lib/stocktake-ops';
import { formatColomboTimestamp } from '@/src/lib/dates';
import { formatAmount, formatLKR } from '@/src/lib/money';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CountSheet } from '@/components/stocktake/count-sheet';

export const metadata: Metadata = { title: 'Stock-take' };

const PAGE_SIZE = 50;

export default async function StockTakePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string; show?: string; page?: string }>;
}) {
  const { user } = await requireUser();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const take = await getStockTake(id);
  if (!take) notFound();
  const sp = await searchParams;

  const header = (
    <div className="space-y-1">
      <Link href="/inventory/stock-take" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" /> Stock-takes
      </Link>
      <h1 className="text-2xl font-bold tracking-tight md:text-3xl">
        Stock-take #{take.id}
        {take.note && <span className="text-muted-foreground"> · {take.note}</span>}
      </h1>
      <p className="text-sm text-muted-foreground">
        Started {formatColomboTimestamp(take.createdAt)}
        {take.completedAt && ` · ${take.status === 'completed' ? 'applied' : 'cancelled'} ${formatColomboTimestamp(take.completedAt)}`}
      </p>
    </div>
  );

  if (take.status === 'open') {
    const page = Math.max(1, Number(sp.page) || 1);
    const show = sp.show === 'uncounted' || sp.show === 'counted' ? sp.show : 'all';
    const isOwner = user.role === 'owner';
    const sheet = await getCountSheet(id, { search: sp.q, show, page, pageSize: PAGE_SIZE, blind: !isOwner });
    return (
      <div className="space-y-6">
        {header}
        <CountSheet
          key={`${sp.q ?? ''}|${show}|${page}`}
          takeId={id}
          rows={sheet.rows}
          total={sheet.total}
          countedTotal={sheet.countedTotal}
          activeTotal={sheet.activeTotal}
          page={page}
          pageSize={PAGE_SIZE}
          isOwner={isOwner}
        />
      </div>
    );
  }

  if (take.status === 'cancelled') {
    return (
      <div className="space-y-6">
        {header}
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">This stock-take was cancelled. Stock was not changed.</p>
      </div>
    );
  }

  // The result is valued at cost, which only the owner may see.
  if (user.role !== 'owner') {
    return (
      <div className="space-y-6">
        {header}
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          This stock-take was applied. The owner can see what was missing or extra.
        </p>
      </div>
    );
  }

  const report = await getVarianceReport(id);
  return (
    <div className="space-y-6">
      {header}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Missing stock (at cost)</p>
          <p className="mt-2 font-mono text-2xl font-bold text-destructive">{formatLKR(report.missingValue)}</p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Extra stock found (at cost)</p>
          <p className="mt-2 font-mono text-2xl font-bold text-emerald-600">{formatLKR(report.extraValue)}</p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Parts counted / with a difference</p>
          <p className="mt-2 font-mono text-2xl font-bold">
            {report.countedCount} / {report.differences.length}
          </p>
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 text-xs">
              <TableHead>Part</TableHead>
              <TableHead>Rack / Bin</TableHead>
              <TableHead className="text-right">On system</TableHead>
              <TableHead className="text-right">Counted</TableHead>
              <TableHead className="text-right">Difference</TableHead>
              <TableHead className="text-right">Value (cost)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="text-xs">
            {report.differences.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Every counted part matched the system.</TableCell>
              </TableRow>
            )}
            {report.differences.map((d) => (
              <TableRow key={d.productId}>
                <TableCell>
                  <Link href={`/products/${d.productId}`} className="font-mono font-semibold text-primary hover:underline">{d.partNumber}</Link>
                  <div className="text-muted-foreground">{d.name}</div>
                </TableCell>
                <TableCell className="font-mono">{d.binLocation || '-'}</TableCell>
                <TableCell className="text-right font-mono">{d.expectedQty}</TableCell>
                <TableCell className="text-right font-mono">{d.countedQty}</TableCell>
                <TableCell className={`text-right font-mono font-semibold ${d.diff < 0 ? 'text-destructive' : 'text-emerald-600'}`}>
                  {d.diff > 0 ? `+${d.diff}` : d.diff}
                </TableCell>
                <TableCell className={`text-right font-mono ${d.diff < 0 ? 'text-destructive' : 'text-emerald-600'}`}>{formatAmount(d.value)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
