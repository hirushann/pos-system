'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, Loader2, Sunrise } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { openDay } from '@/src/actions/cash-up';
import { formatLKR } from '@/src/lib/money';
import { formatColomboTimestamp } from '@/src/lib/dates';
import { normaliseMoneyInput } from '@/src/lib/money-input';
import type { DayOpening } from '@/src/lib/cash-up-ops';

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;

/** The amount field and Save button for the start-of-day float. */
function OpeningBalanceForm({
  defaultValue,
  lastFloat,
  submitLabel,
  onSaved,
  onCancel,
  autoFocus,
}: {
  /** Starts empty when not given, so the drawer is counted rather than last time's amount accepted. */
  defaultValue?: string;
  /** Shown as a hint: the balance used last time. */
  lastFloat?: string;
  submitLabel: string;
  onSaved: () => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const router = useRouter();
  const [value, setValue] = React.useState(defaultValue ?? '');
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = normaliseMoneyInput(value);
    if (!MONEY.test(amount)) return setError('Enter the cash in the drawer, e.g. 5000.');
    setSaving(true);
    setError(null);
    try {
      const res = await openDay({ openingFloat: amount });
      if (!res.success) return setError(res.error || 'Failed to save the opening balance.');
      toast.success(`Opening balance set: ${formatLKR(res.data!.openingFloat)}`);
      onSaved();
      router.refresh();
    } catch {
      setError('Could not reach the server. Check the internet connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <Label htmlFor="opening-balance" className="text-xs font-semibold">
        Cash in the drawer now
      </Label>
      <div className="flex gap-2">
        <Input
          id="opening-balance"
          inputMode="decimal"
          placeholder={lastFloat && Number(lastFloat) > 0 ? `Last time ${lastFloat}` : '0.00'}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          className="font-mono"
          autoFocus={autoFocus}
        />
        {onCancel && (
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={saving} className="shrink-0 gap-1.5">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {submitLabel}
        </Button>
      </div>
      {error && (
        <p className="flex items-center gap-1 text-xs font-medium text-destructive">
          <AlertTriangle className="h-3 w-3" />
          <span>{error}</span>
        </p>
      )}
    </form>
  );
}

/** Start-of-day card on the cash-up page. */
export function OpeningBalanceCard({
  opening,
  suggestedFloat,
  dayClosed,
  isOwner,
}: {
  opening: DayOpening | null;
  suggestedFloat: string;
  dayClosed: boolean;
  isOwner: boolean;
}) {
  const [editing, setEditing] = React.useState(false);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Sunrise className="h-4 w-4 text-amber-500" /> Start of day
        </CardTitle>
        <CardDescription className="text-xs">
          Count the cash put in the drawer before the first sale. The cash-up adds today’s sales to it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {opening && !editing ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Opening balance
                <span className="font-mono text-lg font-bold text-foreground tabular-nums">{formatLKR(opening.openingFloat)}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                Set by {opening.openedByName} at {formatColomboTimestamp(opening.openedAt)}
              </p>
            </div>
            {isOwner && !dayClosed && (
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                Change
              </Button>
            )}
          </div>
        ) : dayClosed ? (
          <p className="text-sm text-muted-foreground">No opening balance was set today.</p>
        ) : (
          <div className="space-y-2">
            {!opening && (
              <p className="text-sm font-medium text-amber-700 dark:text-amber-400">Today’s opening balance is not set yet.</p>
            )}
            <OpeningBalanceForm
              defaultValue={opening?.openingFloat}
              lastFloat={suggestedFloat}
              submitLabel={opening ? 'Save' : 'Set opening balance'}
              onSaved={() => setEditing(false)}
              onCancel={opening ? () => setEditing(false) : undefined}
            />
            {!isOwner && <p className="text-[11px] text-muted-foreground">Once set, only the owner can change it.</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Asks for the opening balance when the checkout is opened on a day nobody has opened yet.
 * "Later" hides it until the browser is next opened.
 */
export function OpenDayPrompt({ date, suggestedFloat }: { date: string; suggestedFloat: string }) {
  const laterKey = `pos-open-day-later:${date}`;
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    try {
      if (sessionStorage.getItem(laterKey)) return;
    } catch {
      // Storage blocked: ask anyway
    }
    // Shown after the first paint so the page is never blocked by a dialog it rendered on the server
    const timer = setTimeout(() => setOpen(true), 0);
    return () => clearTimeout(timer);
  }, [laterKey]);

  const later = () => {
    try {
      sessionStorage.setItem(laterKey, '1');
    } catch {
      // Ignored
    }
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : later())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sunrise className="h-5 w-5 text-amber-500" /> Start the day
          </DialogTitle>
          <DialogDescription>
            Count the cash in the drawer before the first sale. The end-of-day cash-up starts from this amount.
          </DialogDescription>
        </DialogHeader>
        <OpeningBalanceForm lastFloat={suggestedFloat} submitLabel="Set balance" onSaved={() => setOpen(false)} autoFocus />
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={later}>
            Later
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
