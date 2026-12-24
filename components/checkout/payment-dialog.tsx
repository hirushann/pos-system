'use client';

import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatLKR } from '@/src/lib/money';
import { computeCashPayment } from '@/src/lib/cash-payment';
import Decimal from 'decimal.js';
import { Banknote, CreditCard, Landmark, Loader2, ArrowRight, CheckCircle2, AlertCircle, BookUser } from 'lucide-react';
import type { PickedCustomer } from './customer-picker';
import { getColomboDateString } from '@/src/lib/dates';
import { addDays } from '@/src/lib/supplier-payables';
import { MAX_CREDIT_DAYS, daysBetween, defaultDueDate, dueDateProblem, formatDueDate } from '@/src/lib/credit-due';

type Method = 'cash' | 'card' | 'cheque' | 'credit';

interface PaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  total: Decimal;
  subtotal: Decimal;
  discountAmount: Decimal;
  itemCount: number;
  onConfirmSale: (payment: {
    method: Method;
    amountTendered?: string;
    chequeNumber?: string;
    chequeBank?: string;
    chequeDate?: string;
    dueDate?: string;
  }) => Promise<void>;
  isSubmitting: boolean;
  customer: PickedCustomer | null;
}

export function PaymentDialog({
  open,
  onOpenChange,
  total,
  subtotal,
  discountAmount,
  itemCount,
  onConfirmSale,
  isSubmitting,
  customer,
}: PaymentDialogProps) {
  const [method, setMethod] = React.useState<Method>('cash');
  const [chequeNumber, setChequeNumber] = React.useState('');
  const [chequeBank, setChequeBank] = React.useState('');
  const [chequeDate, setChequeDate] = React.useState('');
  const [dueDate, setDueDate] = React.useState('');
  const [tenderedStr, setTenderedStr] = React.useState('');
  const [validationError, setValidationError] = React.useState<string | null>(null);

  const tenderedInputRef = React.useRef<HTMLInputElement>(null);

  // Initialize or reset when dialog opens
  React.useEffect(() => {
    if (open) {
      const timer = setTimeout(() => {
        setMethod('cash');
        setChequeNumber('');
        setChequeBank('');
        setChequeDate('');
        setDueDate('');
        setTenderedStr(''); // empty on purpose: the cashier types what the customer really handed over
        setValidationError(null);
        tenderedInputRef.current?.focus();
        tenderedInputRef.current?.select();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [open, total]);

  // Credit: pay-by date, filled in from the customer's days to pay until the cashier changes it
  const today = getColomboDateString(new Date());
  const customerDueDate = defaultDueDate(today, customer?.creditDays);
  const effectiveDueDate = dueDate || customerDueDate;
  const dueInDays = /^\d{4}-\d{2}-\d{2}$/.test(effectiveDueDate) ? daysBetween(today, effectiveDueDate) : null;

  // Balance to give back (or how much is still missing)
  const paymentState = React.useMemo(() => {
    if (method === 'card' || method === 'cheque' || method === 'credit') {
      return {
        status: 'ok' as const,
        isValid: true,
        tendered: total,
        changeDue: new Decimal(0),
        shortAmount: new Decimal(0),
      };
    }
    return computeCashPayment(tenderedStr, total);
  }, [method, tenderedStr, total]);

  // Quick tender helpers
  const handleQuickTender = (type: 'exact' | 500 | 1000 | 5000) => {
    if (type === 'exact') {
      setTenderedStr(total.toFixed(2));
      setValidationError(null);
      tenderedInputRef.current?.focus();
      return;
    }

    const step = new Decimal(type);
    let rounded = total.dividedBy(step).ceil().times(step);
    if (rounded.equals(total)) {
      rounded = rounded.plus(step);
    }
    setTenderedStr(rounded.toFixed(2));
    setValidationError(null);
    tenderedInputRef.current?.focus();
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isSubmitting) return;

    if (method === 'cash') {
      if (!paymentState.isValid) {
        setValidationError(
          paymentState.status === 'empty'
            ? 'Enter the cash given by the customer first.'
            : paymentState.status === 'invalid'
              ? 'Enter a valid amount, for example 5000 or 5000.50.'
              : paymentState.status === 'too_much'
                ? `That would be ${formatLKR(paymentState.changeDue)} change. Check the cash given.`
                : `Amount tendered must be at least ${formatLKR(total)}. Short by ${formatLKR(paymentState.shortAmount)}.`,
        );
        tenderedInputRef.current?.focus();
        return;
      }

      await onConfirmSale({
        method: 'cash',
        amountTendered: paymentState.tendered.toFixed(2),
      });
    } else if (method === 'cheque') {
      if (!chequeNumber.trim()) {
        setValidationError('Enter the cheque number.');
        return;
      }
      await onConfirmSale({
        method: 'cheque',
        chequeNumber: chequeNumber.trim(),
        chequeBank: chequeBank.trim() || undefined,
        chequeDate: chequeDate || undefined,
      });
    } else if (method === 'credit') {
      if (!customer) {
        setValidationError('Choose a registered customer in the cart first.');
        return;
      }
      const problem = dueDateProblem(effectiveDueDate, today);
      if (problem) {
        setValidationError(problem);
        return;
      }
      await onConfirmSale({ method: 'credit', dueDate: effectiveDueDate });
    } else {
      await onConfirmSale({
        method: 'card',
      });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Esc / outside click can't close it while the sale is being saved
        if (!next && isSubmitting) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center justify-between pr-6">
            <DialogTitle className="flex items-center gap-2 text-xl font-bold">
              <span>Checkout & Payment</span>
              <kbd className="hidden sm:inline-block rounded border bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
                F9
              </kbd>
            </DialogTitle>
            <span className="text-xs text-muted-foreground">
              {itemCount} {itemCount === 1 ? 'part' : 'parts'} in cart
            </span>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5 py-2">
          {/* Method Selection Tabs */}
          <div className="grid grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => {
                setMethod('cash');
                setValidationError(null);
                setTimeout(() => tenderedInputRef.current?.focus(), 50);
              }}
              className={`flex items-center justify-center gap-2.5 rounded-lg border p-3 font-semibold text-sm transition-all ${
                method === 'cash'
                  ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20'
                  : 'border-border bg-card hover:bg-muted/50 text-muted-foreground'
              }`}
            >
              <Banknote className="h-5 w-5" />
              <span>Cash</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('card');
                setValidationError(null);
              }}
              className={`flex items-center justify-center gap-2.5 rounded-lg border p-3 font-semibold text-sm transition-all ${
                method === 'card'
                  ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20'
                  : 'border-border bg-card hover:bg-muted/50 text-muted-foreground'
              }`}
            >
              <CreditCard className="h-5 w-5" />
              <span>Card</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('cheque');
                setValidationError(null);
              }}
              className={`flex items-center justify-center gap-2.5 rounded-lg border p-3 font-semibold text-sm transition-all ${
                method === 'cheque'
                  ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20'
                  : 'border-border bg-card hover:bg-muted/50 text-muted-foreground'
              }`}
            >
              <Landmark className="h-5 w-5" />
              <span>Cheque</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('credit');
                setValidationError(null);
              }}
              className={`flex items-center justify-center gap-2.5 rounded-lg border p-3 font-semibold text-sm transition-all ${
                method === 'credit'
                  ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20'
                  : 'border-border bg-card hover:bg-muted/50 text-muted-foreground'
              }`}
            >
              <BookUser className="h-5 w-5" />
              <span>Credit</span>
            </button>
          </div>

          {/* Amount Due Display */}
          <div className="rounded-xl bg-muted/60 p-4 border space-y-2">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Subtotal:</span>
              <span className="font-mono tabular-nums">{formatLKR(subtotal)}</span>
            </div>
            {!discountAmount.isZero() && (
              <div className="flex justify-between text-xs text-destructive">
                <span>Discount applied:</span>
                <span className="font-mono tabular-nums">-{formatLKR(discountAmount)}</span>
              </div>
            )}
            <div className="flex items-baseline justify-between border-t border-border/80 pt-2">
              <span className="font-semibold text-sm">Total Due:</span>
              <span className="font-mono text-2xl font-black text-primary tracking-tight">
                {formatLKR(total)}
              </span>
            </div>
          </div>

          {/* Cash Payment Details */}
          {method === 'cash' ? (
            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <Label htmlFor="tendered-input" className="text-xs font-semibold text-muted-foreground">
                  Cash Given by Customer (Rs.)
                </Label>
                <div className="relative">
                  <Input
                    ref={tenderedInputRef}
                    id="tendered-input"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="Enter cash given"
                    value={tenderedStr}
                    onChange={(e) => {
                      setTenderedStr(e.target.value);
                      setValidationError(null);
                    }}
                    className="font-mono text-xl font-bold h-12 pr-16"
                  />
                  <div className="absolute right-3.5 top-3 text-xs font-bold text-muted-foreground select-none">
                    LKR
                  </div>
                </div>
              </div>

              {/* Quick Cash Buttons */}
              <div className="grid grid-cols-4 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs font-semibold"
                  onClick={() => handleQuickTender('exact')}
                >
                  Exact
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs font-mono"
                  onClick={() => handleQuickTender(500)}
                >
                  Next 500
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs font-mono"
                  onClick={() => handleQuickTender(1000)}
                >
                  Next 1,000
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs font-mono"
                  onClick={() => handleQuickTender(5000)}
                >
                  Next 5,000
                </Button>
              </div>

              {/* Balance / Status Banner */}
              {paymentState.status === 'ok' ? (
                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-3 flex items-center justify-between text-emerald-700 dark:text-emerald-400">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-5 w-5 shrink-0" />
                    <span className="text-sm font-semibold">Balance to give back:</span>
                  </div>
                  <span className="font-mono text-2xl font-black tabular-nums">
                    {formatLKR(paymentState.changeDue)}
                  </span>
                </div>
              ) : paymentState.status === 'empty' ? (
                <div className="rounded-lg bg-muted/50 border border-dashed p-3 flex items-center justify-between text-muted-foreground">
                  <div className="flex items-center gap-2">
                    <Banknote className="h-5 w-5 shrink-0" />
                    <span className="text-sm font-medium">Enter the cash given to see the balance</span>
                  </div>
                </div>
              ) : paymentState.status === 'invalid' ? (
                <div className="rounded-lg bg-destructive/10 border border-destructive/30 p-3 flex items-center gap-2 text-destructive">
                  <AlertCircle className="h-5 w-5 shrink-0" />
                  <span className="text-sm font-medium">Enter a valid amount, e.g. 5000 or 5000.50</span>
                </div>
              ) : paymentState.status === 'too_much' ? (
                <div className="rounded-lg bg-destructive/10 border border-destructive/30 p-3 flex items-center gap-2 text-destructive">
                  <AlertCircle className="h-5 w-5 shrink-0" />
                  <span className="text-sm font-medium">
                    {formatLKR(paymentState.tendered)} is far more than the bill. Check the cash given (was a barcode scanned here?).
                  </span>
                </div>
              ) : (
                <div className="rounded-lg bg-destructive/10 border border-destructive/30 p-3 flex items-center justify-between text-destructive">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="h-5 w-5 shrink-0" />
                    <span className="text-sm font-medium">Not enough cash:</span>
                  </div>
                  <span className="font-mono text-base font-bold tabular-nums">
                    Short by {formatLKR(paymentState.shortAmount)}
                  </span>
                </div>
              )}

              {validationError && (
                <p className="text-xs font-medium text-destructive flex items-center gap-1">
                  <AlertCircle className="h-3.5 w-3.5" />
                  <span>{validationError}</span>
                </p>
              )}
            </div>
          ) : method === 'credit' ? (
            <div className="space-y-2">
              {customer ? (
                <div className="rounded-xl border p-4 space-y-1.5 text-sm">
                  <div className="font-semibold">{customer.name}</div>
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Owes now</span>
                    <span className="font-mono">{formatLKR(customer.balance)}</span>
                  </div>
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Credit limit</span>
                    <span className="font-mono">
                      {customer.creditLimit === null ? 'No limit' : formatLKR(customer.creditLimit)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t pt-1.5 font-semibold">
                    <span>Will owe after this bill</span>
                    <span className="font-mono">{formatLKR(new Decimal(customer.balance).plus(total))}</span>
                  </div>
                  {customer.creditLimit !== null &&
                    new Decimal(customer.balance).plus(total).greaterThan(customer.creditLimit) && (
                      <p className="flex items-center gap-1 text-xs font-medium text-destructive">
                        <AlertCircle className="h-3.5 w-3.5" />
                        This goes over the credit limit, so the sale will be refused.
                      </p>
                    )}
                </div>
              ) : null}
              {customer ? (
                <div className="space-y-1.5">
                  <Label htmlFor="credit-due-date" className="text-xs font-semibold text-muted-foreground">
                    Pay by
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id="credit-due-date"
                      type="date"
                      value={effectiveDueDate}
                      min={today}
                      max={addDays(today, MAX_CREDIT_DAYS)}
                      onChange={(e) => {
                        setDueDate(e.target.value);
                        setValidationError(null);
                      }}
                      className="h-10 w-auto"
                    />
                    {[7, 14, 30].map((d) => (
                      <Button
                        key={d}
                        type="button"
                        variant={effectiveDueDate === addDays(today, d) ? 'secondary' : 'outline'}
                        size="sm"
                        className="h-8 px-2.5 text-xs"
                        onClick={() => {
                          setDueDate(addDays(today, d));
                          setValidationError(null);
                        }}
                      >
                        {d} days
                      </Button>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {dueInDays === null || dueInDays < 0
                      ? 'Pick the date the customer will pay by.'
                      : `${dueInDays === 0 ? 'Today' : `In ${dueInDays} day${dueInDays === 1 ? '' : 's'}`}, ${formatDueDate(effectiveDueDate)}. Printed on the bill.`}
                    {effectiveDueDate !== customerDueDate && (
                      <>
                        {' '}
                        <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => setDueDate('')}>
                          Use {customer.name}&apos;s usual {customer.creditDays ?? 30} days
                        </button>
                      </>
                    )}
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
                  Credit sales need a registered customer. Close this, open <strong>Customer</strong> in the cart and pick one.
                </div>
              )}
              {validationError && (
                <p className="text-xs font-medium text-destructive flex items-center gap-1">
                  <AlertCircle className="h-3.5 w-3.5" />
                  <span>{validationError}</span>
                </p>
              )}
            </div>
          ) : method === 'cheque' ? (
            /* Cheque Payment View */
            <div className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="cheque-no" className="text-xs font-semibold text-muted-foreground">
                    Cheque Number *
                  </Label>
                  <Input
                    id="cheque-no"
                    autoFocus
                    autoComplete="off"
                    value={chequeNumber}
                    onChange={(e) => {
                      setChequeNumber(e.target.value);
                      setValidationError(null);
                    }}
                    className="font-mono h-10"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cheque-bank" className="text-xs font-semibold text-muted-foreground">
                    Bank
                  </Label>
                  <Input
                    id="cheque-bank"
                    autoComplete="off"
                    value={chequeBank}
                    onChange={(e) => setChequeBank(e.target.value)}
                    className="h-10"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cheque-date" className="text-xs font-semibold text-muted-foreground">
                    Cheque Date
                  </Label>
                  <Input
                    id="cheque-date"
                    type="date"
                    value={chequeDate}
                    onChange={(e) => setChequeDate(e.target.value)}
                    className="h-10"
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                The cheque is taken for the full <strong className="text-foreground">{formatLKR(total)}</strong>.
                It is recorded as pending until the owner marks it cleared.
              </p>
              {validationError && (
                <p className="text-xs font-medium text-destructive flex items-center gap-1">
                  <AlertCircle className="h-3.5 w-3.5" />
                  <span>{validationError}</span>
                </p>
              )}
            </div>
          ) : (
            /* Card Payment View */
            <div className="rounded-xl border border-dashed border-primary/40 bg-primary/5 p-6 text-center space-y-2">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                <CreditCard className="h-6 w-6" />
              </div>
              <h4 className="font-semibold text-base">Process POS Card Terminal</h4>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                Insert or swipe customer card on the bank terminal for{' '}
                <strong className="text-foreground">{formatLKR(total)}</strong>. Click Complete Sale once approved.
              </p>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={() => onOpenChange(false)}
            >
              Back (Esc)
            </Button>
            <Button
              type="submit"
              disabled={!paymentState.isValid || isSubmitting}
              className="gap-2 h-11 px-6 text-base font-bold sm:min-w-[160px]"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Processing...</span>
                </>
              ) : (
                <>
                  <span>Complete Sale</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
