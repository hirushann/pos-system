import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { requireUser } from '@/src/lib/auth-guards';
import { listStockTakes } from '@/src/lib/stocktake-ops';
import { formatColomboTimestamp } from '@/src/lib/dates';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { StartStockTakeButton } from '@/components/stocktake/start-stocktake-button';

export const metadata: Metadata = { title: 'Stock-take' };

const STATUS: Record<string, { label: string; variant: 'default' | 'secondary' | 'outline' }> = {
  open: { label: 'Counting', variant: 'default' },
  completed: { label: 'Applied', variant: 'secondary' },
  cancelled: { label: 'Cancelled', variant: 'outline' },
};

export default async function StockTakesPage() {
  const { user } = await requireUser();
  const takes = await listStockTakes();
  const hasOpen = takes.some((t) => t.status === 'open');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <Link href="/inventory" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Inventory
          </Link>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Stock-take</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Count what is really on the shelves. When you apply the count, stock is corrected and you see
            exactly which parts are missing and what they cost you.
          </p>
        </div>
        {user.role === 'owner' && !hasOpen && <StartStockTakeButton />}
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 text-xs">
              <TableHead>#</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Parts counted</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="text-xs">
            {takes.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                  No stock-takes yet.{user.role === 'owner' ? ' Start one at month end.' : ''}
                </TableCell>
              </TableRow>
            )}
            {takes.map((t) => (
              <TableRow key={t.id}>
                <TableCell className="font-mono">
                  <Link href={`/inventory/stock-take/${t.id}`} className="font-semibold text-primary hover:underline">
                    #{t.id}
                  </Link>
                </TableCell>
                <TableCell>{t.note || '-'}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatColomboTimestamp(t.createdAt)}
                  {t.createdByName && <span className="text-muted-foreground"> · {t.createdByName}</span>}
                </TableCell>
                <TableCell>
                  <Badge variant={STATUS[t.status]?.variant ?? 'outline'}>{STATUS[t.status]?.label ?? t.status}</Badge>
                </TableCell>
                <TableCell className="text-right font-mono">{Number(t.itemCount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
