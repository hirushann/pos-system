'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import Decimal from 'decimal.js';
import { toast } from 'sonner';
import { AlertTriangle, Loader2, Undo2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { createReturn } from '@/src/actions/sales';
import { formatLKR } from '@/src/lib/money';
import type { SaleDetail } from '@/src/data/sales';
import { allowedRefundMethods, REFUND_LABEL, type RefundMethod } from '@/src/lib/refund-rules';

interface ReturnSaleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sale: SaleDetail;
  /** Quantity already returned per sale item id. */
  returnedQty: Map<number, number>;
  isOwner: boolean;
}

type LineState = { qty: string; restock: boolean };

export function ReturnSaleDialog({ open, onOpenChange, sale, returnedQty, isOwner }: ReturnSaleDialogProps) {
  const router = useRouter();
  const [lines, setLines] = React.useState<Record<number, LineState>>({});
  const allowed = allowedRefundMethods(sale.paymentMethod, sale.chequeStatus, {
    isOwner,
    hasCustomer: sale.customerId !== null,
  });
  const firstMethod: RefundMethod = allowed.methods[0] ?? 'cash';
  const [refundMethod, setRefundMethod] = React.useState<RefundMethod>(firstMethod);
  const [reason, setReason] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      setLines({});
      // The refund goes back the way the money came in
      setRefundMethod(firstMethod);
      setReason('');
      setError(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [open, firstMethod]);

  const left = (itemId: number, sold: number) => sold - (returnedQty.get(itemId) ?? 0);
  const lineOf = (id: number): LineState => lines[id] ?? { qty: '', restock: true };
  const setLine = (id: number, patch: Partial<LineState>) => {
    setLines((cur) => ({ ...cur, [id]: { ...lineOf(id), ...patch } }));
    setError(null);
  };

  const chosen = sale.items
    .map((item) => ({ item, qty: parseInt(lineOf(item.id).qty, 10) || 0, restock: lineOf(item.id).restock }))
    .filter((c) => c.qty > 0);

  // Estimate only: the server works out the exact refund (discount share, rounding)
  const share = new Decimal(sale.subtotal).isZero() ? new Decimal(0) : new Decimal(sale.total).dividedBy(sale.subtotal);
  const estimate = chosen.reduce((sum, c) => sum.plus(new Decimal(c.item.unitPrice).times(c.qty).times(share)), new Decimal(0));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (chosen.length === 0) return setError('Enter a quantity for at least one item.');
    const over = chosen.find((c) => c.qty > left(c.item.id, c.item.quantity));
    if (over) return setError(`Only ${left(over.item.id, over.item.quantity)} of "${over.item.partNumber}" can be returned.`);
    if (reason.trim().length < 3) return setError('Give a reason for the return (at least 3 characters).');

    setIsSubmitting(true);
    setError(null);
    try {
      const res = await createReturn({
        saleId: sale.id,
        items: chosen.map((c) => ({ saleItemId: c.item.id, quantity: c.qty, restock: c.restock })),
        refundMethod,
        reason: reason.trim(),
      });
      if (!res.success) {
        setError(res.error || 'Failed to record the return.');
        return;
      }
      toast.success(
        refundMethod === 'credit'
          ? `Return recorded. ${formatLKR(res.data!.refundAmount)} taken off the customer's balance.`
          : `Return recorded. Refund ${formatLKR(res.data!.refundAmount)} by ${refundMethod}.`,
      );
      onOpenChange(false);
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unexpected error recording the return');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !isSubmitting && onOpenChange(o)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Undo2 className="h-5 w-5" />
            </div>
            <div>
              <DialogTitle className="text-lg font-bold">Return Items</DialogTitle>
              <DialogDescription className="text-xs">
                Receipt: <strong className="font-mono text-foreground">{sale.receiptNumber}</strong>
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="max-h-72 overflow-y-auto rounded-lg border">
            <table className="w-full text-xs">
              <thead className="bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Item</th>
                  <th className="px-2 py-2 text-center font-semibold">Sold</th>
                  <th className="px-2 py-2 text-center font-semibold">Returned</th>
                  <th className="px-2 py-2 text-center font-semibold">Return qty</th>
                  <th className="px-3 py-2 text-center font-semibold">Back to stock</th>
                </tr>
              </thead>
              <tbody>
                {sale.items.map((item) => {
                  const remaining = left(item.id, item.quantity);
                  const line = lineOf(item.id);
                  return (
                    <tr key={item.id} className="border-t">
                      <td className="px-3 py-2">
                        <div className="font-mono font-bold">{item.partNumber}</div>
                        <div className="text-muted-foreground">{item.productName}</div>
                      </td>
                      <td className="px-2 py-2 text-center font-mono">{item.quantity}</td>
                      <td className="px-2 py-2 text-center font-mono">{item.quantity - remaining}</td>
                      <td className="px-2 py-2 text-center">
                        <Input
                          type="number"
                          min={0}
                          max={remaining}
                          step={1}
                          inputMode="numeric"
                          aria-label={`Return quantity for ${item.partNumber}`}
                          disabled={remaining <= 0}
                          placeholder={remaining <= 0 ? 'All' : '0'}
                          value={line.qty}
                          onChange={(e) => setLine(item.id, { qty: e.target.value })}
                          className="mx-auto h-8 w-20 text-center font-mono text-xs"
                        />
                      </td>
                      <td className="px-3 py-2 text-center">
                        <Switch
                          aria-label={`Put ${item.partNumber} back in stock`}
                          checked={line.restock}
                          disabled={remaining <= 0 || !isOwner}
                          onCheckedChange={(v) => setLine(item.id, { restock: v })}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {isOwner
              ? 'Switch off "Back to stock" for damaged items: they are refunded but not put back on the shelf.'
              : 'Returned items go back to stock. If an item is damaged, ask the owner to take it back instead.'}
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Refund by</Label>
              {allowed.methods.length === 0 ? (
                <p className="text-xs text-destructive">{allowed.reason}</p>
              ) : allowed.methods[0] === 'credit' ? (
                <p className="text-xs text-muted-foreground">
                  The refund comes off what the customer owes. No money is paid out.
                </p>
              ) : (
                <p className="text-xs font-medium">
                  {REFUND_LABEL[allowed.methods[0]]}
                  <span className="block font-normal text-muted-foreground">
                    The same way the customer paid ({sale.paymentMethod.toLowerCase()}).
                  </span>
                </p>
              )}
            </div>
            <div className="rounded-lg bg-muted/40 p-3 text-right">
              <div className="text-[11px] text-muted-foreground">Refund (approx.)</div>
              <div className="font-mono text-lg font-black text-primary">{formatLKR(estimate.toFixed(2))}</div>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="return-reason" className="text-xs font-semibold">
              Reason <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="return-reason"
              placeholder="e.g. Wrong part for the vehicle / Faulty item"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError(null);
              }}
              rows={2}
              className="resize-none text-xs"
            />
          </div>

          {error && (
            <p className="flex items-center gap-1 text-xs font-medium text-destructive">
              <AlertTriangle className="h-3 w-3" />
              <span>{error}</span>
            </p>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" disabled={isSubmitting} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || chosen.length === 0 || allowed.methods.length === 0} className="gap-1.5">
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
              <span>{isSubmitting ? 'Recording...' : 'Record Return'}</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
