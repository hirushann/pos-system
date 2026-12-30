'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import Decimal from 'decimal.js';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, Loader2, Lock, Wallet } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { closeCashUp } from '@/src/actions/cash-up';
import { formatLKR } from '@/src/lib/money';
import { formatColomboTimestamp } from '@/src/lib/dates';
import type { CashUpRecord, CashUpSummary } from '@/src/lib/cash-up-ops';
import { normaliseMoneyInput } from '@/src/lib/money-input';
import { OpeningBalanceCard } from '@/components/cash-up/opening-balance';

interface CashUpViewProps {
  summary: CashUpSummary;
  history: CashUpRecord[];
  isOwner: boolean;
}

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
const toDec = (v: string) => {
  const t = normaliseMoneyInput(v);
  return MONEY.test(t) ? new Decimal(t) : null;
};

function Difference({ value }: { value: Decimal | string }) {
  const d = new Decimal(value);
  const tone = d.isZero() ? 'text-emerald-600 dark:text-emerald-400' : d.isNegative() ? 'text-destructive' : 'text-amber-600 dark:text-amber-400';
  const label = d.isZero() ? 'Balanced' : d.isNegative() ? 'Short' : 'Over';
  return (
    <span className={`font-mono font-bold tabular-nums ${tone}`}>
      {label} {d.isZero() ? '' : formatLKR(d.abs().toFixed(2))}
    </span>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? 'border-t pt-2 text-base font-bold' : 'text-sm text-muted-foreground'}`}>
      <span>{label}</span>
      <span className="font-mono tabular-nums text-foreground">{value}</span>
    </div>
  );
}

export function CashUpView({ summary, history, isOwner }: CashUpViewProps) {
  const router = useRouter();
  const { figures, closed } = summary;

  const [recounting, setRecounting] = React.useState(false);
  // The page remounts this view when the opening balance changes, so this starts from the latest
  const [openingFloat, setOpeningFloat] = React.useState(
    closed?.openingFloat ?? summary.opening?.openingFloat ?? summary.suggestedFloat,
  );
  const [countedCash, setCountedCash] = React.useState('');
  const [notes, setNotes] = React.useState(closed?.notes ?? '');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const showForm = !closed || recounting;
  const floatDec = toDec(openingFloat);
  const countedDec = toDec(countedCash);
  const expected =
    floatDec && figures ? floatDec.plus(figures.cashSales).plus(figures.cashReceived).minus(figures.cashRefunds) : null;

  // Money that moved after the day was closed (a late sale or refund); owner only
  const lateSales = closed && figures ? new Decimal(figures.cashSales).minus(closed.cashSales) : new Decimal(0);
  const lateRefunds = closed && figures ? new Decimal(figures.cashRefunds).minus(closed.cashRefunds) : new Decimal(0);
  const lateReceived = closed && figures ? new Decimal(figures.cashReceived).minus(closed.cashReceived) : new Decimal(0);
  const changedSinceClose = !lateSales.isZero() || !lateRefunds.isZero() || !lateReceived.isZero();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isOwner && !floatDec) return setError('Enter the opening balance, e.g. 5000.');
    if (!countedDec) return setError('Enter the cash you counted in the drawer, e.g. 12500.');
    if (
      !isOwner &&
      !confirm(`Close the day with ${formatLKR(countedDec.toFixed(2))} counted? Only the owner can change it after this.`)
    ) {
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const res = await closeCashUp({
        openingFloat: isOwner ? openingFloat.trim() : null,
        countedCash: countedCash.trim(),
        notes: notes.trim() || null,
      });
      if (!res.success) {
        setError(res.error || 'Failed to close the day.');
        return;
      }
      toast.success(recounting ? 'Cash-up recounted.' : isOwner ? 'Day closed.' : 'Day closed. The owner will check the count.');
      setRecounting(false);
      setCountedCash('');
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unexpected error closing the day');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Wallet className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-black sm:text-2xl">End-of-day cash-up</h1>
          <p className="text-xs text-muted-foreground">Today, {summary.date} (Colombo time). One drawer for the shop.</p>
        </div>
      </div>

      <OpeningBalanceCard
        opening={summary.opening}
        suggestedFloat={summary.suggestedFloat}
        dayClosed={!!closed}
        isOwner={isOwner}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        {figures ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Today so far</CardTitle>
            <CardDescription className="text-xs">Completed sales and refunds, live.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Row label={`Cash sales (${figures.cashSalesCount})`} value={formatLKR(figures.cashSales)} />
            <Row label="Cash from credit customers" value={formatLKR(figures.cashReceived)} />
            <Row label="Cash refunds" value={`-${formatLKR(figures.cashRefunds)}`} />
            <div className="border-t pt-2" />
            <Row label="Card sales" value={formatLKR(figures.cardSales)} />
            <Row label="Card refunds" value={`-${formatLKR(figures.cardRefunds)}`} />
            <Row label="Cheque sales" value={formatLKR(figures.chequeSales)} />
            <Row label={`Credit sales (${figures.creditSalesCount})`} value={formatLKR(figures.creditSales)} />
            <p className="pt-2 text-[11px] text-muted-foreground">
              Only cash is counted in the drawer. Card, cheque and credit sales are shown for reference: credit
              is added to what the customer owes, and their cash shows above when they pay.
            </p>
          </CardContent>
        </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">How to count</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground">
              <p>Count every note and coin in the drawer, including the opening balance, and enter the total.</p>
              <p>Leave card slips and cheques out: only cash is counted.</p>
              <p>The owner sees whether the drawer was short or over.</p>
              <p className="text-xs">
                {summary.opening
                  ? `Opening balance today: ${formatLKR(summary.opening.openingFloat)}`
                  : `No opening balance was set today, so the last one is used: ${formatLKR(summary.suggestedFloat)}`}
              </p>
            </CardContent>
          </Card>
        )}

        {showForm ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{recounting ? 'Recount the day' : 'Count the drawer'}</CardTitle>
              <CardDescription className="text-xs">
                {recounting ? 'Saving replaces the earlier count with today’s current figures.' : 'Count the notes and coins, then close the day.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  {isOwner && (
                  <div className="space-y-1.5">
                    <Label htmlFor="opening-float" className="text-xs font-semibold">
                      Opening balance
                    </Label>
                    <Input
                      id="opening-float"
                      inputMode="decimal"
                      value={openingFloat}
                      onChange={(e) => {
                        setOpeningFloat(e.target.value);
                        setError(null);
                      }}
                      className="font-mono"
                    />
                  </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="counted-cash" className="text-xs font-semibold">
                      Counted cash (all cash in the drawer)
                    </Label>
                    <Input
                      id="counted-cash"
                      inputMode="decimal"
                      placeholder="0.00"
                      value={countedCash}
                      onChange={(e) => {
                        setCountedCash(e.target.value);
                        setError(null);
                      }}
                      className="font-mono"
                      autoFocus
                    />
                  </div>
                </div>

                {isOwner && (
                  <div className="space-y-2 rounded-lg bg-muted/40 p-3">
                    <Row label="Expected in drawer" value={expected ? formatLKR(expected.toFixed(2)) : '—'} strong />
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Difference</span>
                      {expected && countedDec ? <Difference value={countedDec.minus(expected)} /> : <span>—</span>}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="cash-up-notes" className="text-xs font-semibold">
                    Notes
                  </Label>
                  <Textarea
                    id="cash-up-notes"
                    rows={2}
                    maxLength={500}
                    placeholder="e.g. Rs. 500 taken for a delivery"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="resize-none text-xs"
                  />
                </div>

                {error && (
                  <p className="flex items-center gap-1 text-xs font-medium text-destructive">
                    <AlertTriangle className="h-3 w-3" />
                    <span>{error}</span>
                  </p>
                )}

                <div className="flex justify-end gap-2">
                  {recounting && (
                    <Button type="button" variant="outline" disabled={isSubmitting} onClick={() => setRecounting(false)}>
                      Cancel
                    </Button>
                  )}
                  <Button type="submit" disabled={isSubmitting} className="gap-1.5">
                    {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
                    <span>{recounting ? 'Save recount' : 'Close day'}</span>
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Day closed
              </CardTitle>
              <CardDescription className="text-xs">
                By {closed!.closedByName} at {formatColomboTimestamp(closed!.closedAt)}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {isOwner ? (
                <>
                  <Row label="Opening balance" value={formatLKR(closed!.openingFloat)} />
                  <Row label={`Cash sales (${closed!.cashSalesCount})`} value={formatLKR(closed!.cashSales)} />
                  <Row label="Cash from credit customers" value={formatLKR(closed!.cashReceived)} />
                  <Row label="Cash refunds" value={`-${formatLKR(closed!.cashRefunds)}`} />
                  <Row label="Expected" value={formatLKR(closed!.expectedCash)} strong />
                  <Row label="Counted" value={formatLKR(closed!.countedCash)} />
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Difference</span>
                    <Difference value={closed!.difference} />
                  </div>
                </>
              ) : (
                <>
                  <Row label="Counted" value={formatLKR(closed!.countedCash)} strong />
                  <p className="text-xs text-muted-foreground">The owner checks the count against the day’s sales.</p>
                </>
              )}
              {closed!.notes && <p className="pt-1 text-xs text-muted-foreground">Notes: {closed!.notes}</p>}

              {changedSinceClose && (
                <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                  Since closing: {formatLKR(lateSales.toFixed(2))} more cash sales
                  {!lateReceived.isZero() && <>, {formatLKR(lateReceived.toFixed(2))} more from credit customers</>}
                  {!lateRefunds.isZero() && <> and {formatLKR(lateRefunds.toFixed(2))} more cash refunds</>}.{' '}
                  {isOwner ? 'Recount to include them.' : 'Ask the owner to recount.'}
                </div>
              )}

              {isOwner && (
                <div className="flex justify-end pt-2">
                  <Button variant="outline" size="sm" onClick={() => setRecounting(true)}>
                    Recount
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {isOwner && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent cash-ups</CardTitle>
          </CardHeader>
          <CardContent>
            {history.length === 0 ? (
              <p className="text-sm text-muted-foreground">No days closed yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="text-xs">
                    <TableHead>Date</TableHead>
                    <TableHead className="text-right">Opening</TableHead>
                    <TableHead className="text-right">Cash sales</TableHead>
                    <TableHead className="text-right">Refunds</TableHead>
                    <TableHead className="text-right">Expected</TableHead>
                    <TableHead className="text-right">Counted</TableHead>
                    <TableHead className="text-right">Difference</TableHead>
                    <TableHead>Closed by</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="text-xs">
                  {history.map((h) => (
                    <TableRow key={h.id}>
                      <TableCell className="font-mono">{h.businessDate}</TableCell>
                      <TableCell className="text-right font-mono">{formatLKR(h.openingFloat)}</TableCell>
                      <TableCell className="text-right font-mono">{formatLKR(h.cashSales)}</TableCell>
                      <TableCell className="text-right font-mono">{formatLKR(h.cashRefunds)}</TableCell>
                      <TableCell className="text-right font-mono">{formatLKR(h.expectedCash)}</TableCell>
                      <TableCell className="text-right font-mono">{formatLKR(h.countedCash)}</TableCell>
                      <TableCell className="text-right">
                        <Difference value={h.difference} />
                      </TableCell>
                      <TableCell title={h.notes ?? undefined}>{h.closedByName}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
