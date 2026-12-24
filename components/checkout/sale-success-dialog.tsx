'use client';

import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { formatLKR } from '@/src/lib/money';
import { formatDueDate } from '@/src/lib/credit-due';
import { CheckCircle2, CloudOff, Printer, PlusCircle } from 'lucide-react';

interface SaleSuccessDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saleData: {
    saleId: number;
    receiptNumber: string;
    total: string;
    amountTendered?: string | null;
    changeGiven: string | null;
    paymentMethod: 'cash' | 'card' | 'cheque' | 'credit';
    chequeNumber?: string | null;
    customerName?: string | null;
    customerBalance?: string | null;
    dueDate?: string | null;
    /** Billed with no internet: saved on this till until it syncs. */
    offline?: boolean;
  } | null;
  onNewSale: () => void;
  /** Offline bills print from the till's own data instead of the invoice page. */
  onPrint?: () => void;
}

export function SaleSuccessDialog({
  open,
  onOpenChange,
  saleData,
  onNewSale,
  onPrint,
}: SaleSuccessDialogProps) {
  const newSaleBtnRef = React.useRef<HTMLButtonElement>(null);

  // Focus New Sale button automatically so Enter starts a new sale immediately
  React.useEffect(() => {
    if (open) {
      setTimeout(() => {
        newSaleBtnRef.current?.focus();
      }, 50);
    }
  }, [open]);

  if (!saleData) return null;

  const handlePrint = () => {
    if (onPrint) return onPrint();
    const invoiceUrl = `/sales/${saleData.saleId}/invoice`;
    window.open(invoiceUrl, '_blank', 'noopener,noreferrer,width=980,height=900');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md text-center p-6"
        onKeyDown={(e) => {
          // Enter starts the next sale, unless a button (e.g. Print) has focus: then it presses that button
          if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
            e.preventDefault();
            onNewSale();
          }
        }}
      >
        <DialogHeader>
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 mb-2">
            <CheckCircle2 className="h-9 w-9" />
          </div>
          <DialogTitle className="text-2xl font-bold tracking-tight">
            Sale Completed!
          </DialogTitle>
          <p className="text-sm text-muted-foreground">
            Invoice: <strong className="font-mono text-foreground font-semibold">{saleData.receiptNumber}</strong>
          </p>
          {saleData.offline && (
            <p className="mx-auto mt-1 flex items-center justify-center gap-1.5 rounded-md bg-amber-500/10 px-2 py-1 text-xs font-medium text-amber-800 dark:text-amber-200">
              <CloudOff className="h-3.5 w-3.5" /> Saved on this till. It syncs when the internet is back.
            </p>
          )}
        </DialogHeader>

        {/* Change Due / Payment Summary */}
        <div className="my-5 rounded-2xl border bg-muted/40 p-5 space-y-3">
          <div className="flex justify-between items-center text-sm text-muted-foreground">
            <span>Payment Method:</span>
            <span className="font-semibold uppercase tracking-wider text-foreground">
              {saleData.paymentMethod}
            </span>
          </div>

          <div className="flex justify-between items-center text-sm text-muted-foreground">
            <span>Bill Total:</span>
            <span className="font-mono text-base font-bold text-foreground tabular-nums">
              {formatLKR(saleData.total)}
            </span>
          </div>

          {saleData.paymentMethod === 'cheque' && saleData.chequeNumber && (
            <div className="flex justify-between items-center text-sm text-muted-foreground">
              <span>Cheque Number:</span>
              <span className="font-mono text-base font-bold text-foreground tabular-nums">
                {saleData.chequeNumber}
              </span>
            </div>
          )}

          {saleData.paymentMethod === 'credit' && (
            <div className="flex justify-between items-center text-sm text-muted-foreground">
              <span>On credit to {saleData.customerName}. Now owes:</span>
              <span className="font-mono text-base font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                {formatLKR(saleData.customerBalance ?? '0')}
              </span>
            </div>
          )}

          {saleData.paymentMethod === 'credit' && saleData.dueDate && (
            <div className="flex justify-between items-center text-sm text-muted-foreground">
              <span>Pay by:</span>
              <span className="font-semibold text-foreground">{formatDueDate(saleData.dueDate)}</span>
            </div>
          )}

          {saleData.paymentMethod === 'cash' && saleData.amountTendered && (
            <div className="flex justify-between items-center text-sm text-muted-foreground">
              <span>Cash Given:</span>
              <span className="font-mono text-base font-bold text-foreground tabular-nums">
                {formatLKR(saleData.amountTendered)}
              </span>
            </div>
          )}

          {saleData.paymentMethod !== 'credit' && (
            <div className="border-t border-border/80 pt-3 flex justify-between items-baseline">
              <span className="text-base font-semibold">Balance to Give Back:</span>
              <span className="font-mono text-3xl font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {saleData.changeGiven ? formatLKR(saleData.changeGiven) : 'Rs. 0.00'}
              </span>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="grid grid-cols-2 gap-3 pt-2">
          <Button
            type="button"
            variant="outline"
            className="h-12 gap-2 text-sm font-semibold"
            onClick={handlePrint}
          >
            <Printer className="h-4 w-4" />
            <span>Print Invoice</span>
          </Button>

          <Button
            ref={newSaleBtnRef}
            type="button"
            className="h-12 gap-2 text-sm font-bold bg-primary hover:bg-primary/90"
            onClick={onNewSale}
          >
            <PlusCircle className="h-4 w-4" />
            <span>New Sale (Enter)</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
