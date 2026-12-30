'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import Decimal from 'decimal.js';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatLKR } from '@/src/lib/money';
import { recordCustomerPayment } from '@/src/actions/customers';

/**
 * Take a full or part payment against one credit bill. It clears this bill first and is counted
 * in the cash-up like any other payment from a credit customer.
 * Render it with a key that changes with `unpaid`, so it starts from the new amount after a payment.
 */
export function ReceiveBillPaymentDialog({
  open,
  onOpenChange,
  saleId,
  customerId,
  receiptNumber,
  customerName,
  unpaid,
  isOwner,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saleId: number;
  customerId: number;
  receiptNumber: string;
  customerName: string | null;
  unpaid: string;
  isOwner: boolean;
}) {
  const router = useRouter();
  const [amount, setAmount] = React.useState(unpaid);
  const [method, setMethod] = React.useState<'cash' | 'card' | 'cheque' | 'bank_transfer'>('cash');
  const [reference, setReference] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const needsReference = method === 'cheque' || method === 'bank_transfer';
  const amountOk = /^\d{1,10}(\.\d{1,2})?$/.test(amount.trim()) && new Decimal(amount.trim()).greaterThan(0);
  const leftAfter = amountOk ? Decimal.max(new Decimal(unpaid).minus(amount.trim()), 0) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await recordCustomerPayment({ customerId, saleId, amount: amount.trim(), method, reference });
    setBusy(false);
    if (!res.success) {
      setError(res.error ?? 'Could not record the payment.');
      return;
    }
    toast.success(
      leftAfter && leftAfter.greaterThan(0)
        ? `Payment recorded. ${formatLKR(leftAfter.toFixed(2))} still unpaid on ${receiptNumber}.`
        : `Payment recorded. ${receiptNumber} is paid in full.`,
    );
    onOpenChange(false);
    router.refresh();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Receive payment for {receiptNumber}</DialogTitle>
          <DialogDescription>
            {customerName ? `${customerName} has ` : ''}
            {formatLKR(unpaid)} unpaid on this bill. Enter less for a part payment.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="bill-pay-amount">Amount paid (Rs.)</Label>
            <Input
              id="bill-pay-amount"
              required
              inputMode="decimal"
              className="font-mono"
              value={amount}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                setAmount(e.target.value);
                setError(null);
              }}
              autoFocus
            />
            {leftAfter && (
              <p className="text-xs text-muted-foreground">
                {leftAfter.greaterThan(0)
                  ? `Still unpaid after this: ${formatLKR(leftAfter.toFixed(2))}`
                  : 'This pays the bill in full.'}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Paid by</Label>
            <Select
              value={method}
              onValueChange={(v) => {
                setMethod(v as typeof method);
                setError(null);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cash">Cash</SelectItem>
                {isOwner && <SelectItem value="card">Card</SelectItem>}
                {isOwner && <SelectItem value="cheque">Cheque</SelectItem>}
                {isOwner && <SelectItem value="bank_transfer">Bank transfer</SelectItem>}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {method === 'cash'
                ? 'Put the cash in the drawer: it is added to today’s cash-up.'
                : 'Not counted in the drawer.'}
            </p>
            {!isOwner && (
              <p className="text-xs text-muted-foreground">
                Card, cheque and bank transfer payments are recorded by the owner.
              </p>
            )}
          </div>
          {needsReference && (
            <div className="space-y-1.5">
              <Label htmlFor="bill-pay-ref">{method === 'cheque' ? 'Cheque number' : 'Transfer or slip reference'} *</Label>
              <Input id="bill-pay-ref" required value={reference} onChange={(e) => setReference(e.target.value)} />
            </div>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !amountOk} className="gap-1.5">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Record payment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
