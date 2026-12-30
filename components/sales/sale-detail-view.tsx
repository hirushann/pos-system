'use client';

import * as React from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Printer,
  ArrowLeft,
  Ban,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  User,
  Car,
  Banknote,
  Landmark,
  CreditCard,
  Phone,
  Undo2,
  Wallet,
} from 'lucide-react';
import { formatLKR } from '@/src/lib/money';
import { formatColomboTimestamp } from '@/src/lib/dates';
import { formatDueDate } from '@/src/lib/credit-due';
import { VoidSaleDialog } from './void-sale-dialog';
import { DeleteSaleDialog } from './delete-sale-dialog';
import { SaleChequeInfo } from './sale-cheque-info';
import { ReturnSaleDialog } from './return-sale-dialog';
import { ReceiveBillPaymentDialog } from './receive-bill-payment-dialog';
import type { SaleDetail } from '@/src/data/sales';
import type { SaleReturnRecord } from '@/src/lib/returns-ops';
import type { SaleCreditStatus } from '@/src/lib/customer-ops';

interface SaleDetailViewProps {
  sale: SaleDetail;
  returns: SaleReturnRecord[];
  /** Set on a credit bill (or a bounced cheque): what is unpaid and the payments against it. */
  credit: SaleCreditStatus | null;
  isOwner: boolean;
}

const PAID_BY: Record<string, string> = { cash: 'Cash', card: 'Card', cheque: 'Cheque', bank_transfer: 'Bank transfer' };

export function SaleDetailView({ sale, returns, credit, isOwner }: SaleDetailViewProps) {
  const [isVoidDialogOpen, setIsVoidDialogOpen] = React.useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = React.useState(false);

  const [isReturnDialogOpen, setIsReturnDialogOpen] = React.useState(false);
  const [isPayDialogOpen, setIsPayDialogOpen] = React.useState(false);
  const canTakePayment = credit !== null && sale.customerId !== null && Number(credit.unpaid) > 0;

  const isVoided = sale.status === 'voided';
  const returnedQty = new Map<number, number>();
  for (const r of returns) for (const i of r.items) returnedQty.set(i.saleItemId, (returnedQty.get(i.saleItemId) ?? 0) + i.quantity);
  const totalRefunded = returns.reduce((sum, r) => sum + Number(r.refundAmount), 0);
  const canReturn = !isVoided && sale.items.some((i) => (returnedQty.get(i.id) ?? 0) < i.quantity);

  const handlePrint = () => {
    const invoiceUrl = `/sales/${sale.id}/invoice?reprint=true`;
    window.open(invoiceUrl, '_blank', 'noopener,noreferrer,width=980,height=900');
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Top Navigation & Action Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button asChild variant="outline" size="sm" className="gap-1.5 text-xs">
            <Link href="/sales">
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Sales</span>
            </Link>
          </Button>

          <div className="flex items-center gap-2">
            <h1 className="font-mono text-xl sm:text-2xl font-black text-foreground">
              {sale.receiptNumber}
            </h1>
            {isVoided ? (
              <Badge
                variant="destructive"
                className="gap-1 px-2.5 py-0.5 text-xs font-semibold uppercase bg-destructive/15 text-destructive border-destructive/30"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Voided</span>
              </Badge>
            ) : (
              <Badge
                variant="secondary"
                className="gap-1 px-2.5 py-0.5 text-xs font-semibold uppercase bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Completed</span>
              </Badge>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {canTakePayment && (
            <Button
              type="button"
              size="sm"
              onClick={() => setIsPayDialogOpen(true)}
              className="gap-1.5 bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <Wallet className="h-3.5 w-3.5" />
              <span>Receive Payment</span>
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handlePrint}
            className="gap-1.5 text-xs font-semibold"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Reprint Invoice</span>
          </Button>

          {canReturn && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsReturnDialogOpen(true)}
              className="gap-1.5 text-xs font-semibold"
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span>Return Items</span>
            </Button>
          )}

          {/* A sale with returns cannot be voided: the refunds already went out */}
          {isOwner && !isVoided && returns.length === 0 && (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setIsVoidDialogOpen(true)}
              className="gap-1.5 text-xs font-semibold"
            >
              <Ban className="h-3.5 w-3.5" />
              <span>Void Sale</span>
            </Button>
          )}

          {/* Only voided sales can be deleted; a completed sale is voided first */}
          {isOwner && isVoided && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsDeleteDialogOpen(true)}
              className="gap-1.5 border-destructive/40 text-xs font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </Button>
          )}
        </div>
      </div>

      {/* Void Notice Banner if Voided */}
      {isVoided && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-destructive space-y-2">
          <div className="flex items-center gap-2 font-bold text-sm">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>This sale was voided on {formatColomboTimestamp(sale.voidedAt!)}</span>
          </div>
          <div className="text-xs space-y-1 text-foreground/90 pl-6">
            <p>
              <strong className="text-destructive font-medium">Voided by:</strong>{' '}
              {sale.voidedByName || 'Owner'}
            </p>
            <p>
              <strong className="text-destructive font-medium">Reason:</strong>{' '}
              {sale.voidReason || 'No reason provided'}
            </p>
            <p className="text-muted-foreground italic text-[11px] pt-1">
              All sold quantities have been added back to inventory under void stock movements.
            </p>
          </div>
        </div>
      )}

      {/* Meta Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Date & Time */}
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium">
            <Calendar className="h-3.5 w-3.5 text-primary" />
            <span>Date & Time (Colombo)</span>
          </div>
          <p className="text-sm font-semibold text-foreground">
            {formatColomboTimestamp(sale.createdAt)}
          </p>
        </div>

        {/* Cashier */}
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium">
            <User className="h-3.5 w-3.5 text-primary" />
            <span>Processed By</span>
          </div>
          <p className="text-sm font-semibold text-foreground">{sale.cashierName}</p>
        </div>

        {/* Customer */}
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium">
            <User className="h-3.5 w-3.5 text-primary" />
            <span>Customer Details</span>
          </div>
          <p className="text-sm font-semibold text-foreground">
            {sale.customerId ? (
              <Link href={`/customers/${sale.customerId}`} className="text-primary underline-offset-4 hover:underline">
                {sale.customerName || 'Customer'}
              </Link>
            ) : (
              sale.customerName || 'Walk-in Customer'
            )}
            {sale.priceLevel !== 'retail' && (
              <Badge variant="secondary" className="ml-1.5 text-[10px] capitalize">
                {sale.priceLevel} prices
              </Badge>
            )}
          </p>
          {sale.customerPhone && (
            <p className="text-xs text-muted-foreground flex items-center gap-1 font-mono">
              <Phone className="h-3 w-3" />
              <span>{sale.customerPhone}</span>
            </p>
          )}
        </div>

        {/* Vehicle / Payment */}
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium">
            {sale.paymentMethod === 'Cash' ? (
              <Banknote className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : sale.paymentMethod === 'Cheque' ? (
              <Landmark className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            ) : (
              <CreditCard className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />
            )}
            <span>Payment Method</span>
          </div>
          <div className="flex items-center gap-2">
            <p className="text-sm font-bold text-foreground">{sale.paymentMethod}</p>
            {sale.vehicleNo && (
              <Badge variant="outline" className="font-mono text-[10px] uppercase">
                <Car className="h-3 w-3 mr-1" />
                <span>{sale.vehicleNo}</span>
              </Badge>
            )}
          </div>
          <SaleChequeInfo sale={sale} isOwner={isOwner} />
          {sale.dueDate && (
            <p className="text-xs text-muted-foreground">
              Pay by <span className="font-semibold text-foreground">{formatDueDate(sale.dueDate)}</span>
            </p>
          )}
        </div>
      </div>

      {credit && (
        <div className="rounded-xl border bg-card shadow-xs overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <Wallet className="h-4 w-4 text-primary" />
              Credit payment
            </h2>
            {Number(credit.unpaid) > 0 ? (
              <Badge variant="outline" className="border-amber-500/50 text-xs text-amber-700 dark:text-amber-400">
                Unpaid {formatLKR(credit.unpaid)}
              </Badge>
            ) : (
              <Badge variant="secondary" className="bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-400">
                Paid in full
              </Badge>
            )}
          </div>
          <div className="space-y-3 p-4 text-xs">
            <div className="flex flex-wrap gap-x-8 gap-y-1">
              <span className="text-muted-foreground">
                Still unpaid on this bill:{' '}
                <strong className="font-mono text-sm text-foreground">{formatLKR(credit.unpaid)}</strong>
              </span>
              {sale.customerId && (
                <span className="text-muted-foreground">
                  {sale.customerName || 'The customer'} owes in all:{' '}
                  <Link href={`/customers/${sale.customerId}`} className="font-mono text-sm font-semibold text-primary underline-offset-4 hover:underline">
                    {formatLKR(credit.customerOwes)}
                  </Link>
                </span>
              )}
            </div>
            {credit.payments.length > 0 ? (
              <ul className="divide-y rounded-lg border">
                {credit.payments.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span>
                      {formatColomboTimestamp(p.createdAt)} · {PAID_BY[p.method] ?? p.method}
                      {p.reference ? ` (${p.reference})` : ''}
                      {p.by ? ` · by ${p.by}` : ''}
                    </span>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">{formatLKR(p.amount)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No payment has been taken on this bill yet.</p>
            )}
            <p className="text-[11px] text-muted-foreground">
              Payments taken on the customer&apos;s page clear their oldest bills first.
            </p>
          </div>
        </div>
      )}

      {/* Sale Items Table */}
      <div className="rounded-xl border bg-card shadow-xs overflow-hidden">
        <div className="border-b bg-muted/30 px-4 py-3">
          <h2 className="text-sm font-bold">Line Items ({sale.items.length})</h2>
        </div>
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/20">
              <TableHead className="font-semibold text-xs">Part Number</TableHead>
              <TableHead className="font-semibold text-xs">Product Description</TableHead>
              <TableHead className="text-center font-semibold text-xs">Quantity</TableHead>
              <TableHead className="text-right font-semibold text-xs">Unit Price</TableHead>
              <TableHead className="text-right font-semibold text-xs pr-4">Line Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sale.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="font-mono text-xs font-bold text-foreground">
                  {item.partNumber}
                </TableCell>
                <TableCell className="text-xs font-medium">{item.productName}</TableCell>
                <TableCell className="text-center font-mono text-xs font-bold tabular-nums">
                  {item.quantity}
                </TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                  {formatLKR(item.unitPrice)}
                </TableCell>
                <TableCell className="text-right font-mono text-xs font-bold tabular-nums pr-4 text-foreground">
                  {formatLKR(item.lineTotal)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {/* Totals Breakdown */}
        <div className="border-t bg-muted/20 p-4 flex flex-col items-end space-y-1.5 text-xs">
          <div className="flex justify-between w-64 text-muted-foreground">
            <span>Subtotal:</span>
            <span className="font-mono tabular-nums font-medium">{formatLKR(sale.subtotal)}</span>
          </div>
          {Number(sale.discount) > 0 && (
            <div className="flex justify-between w-64 text-destructive font-medium">
              <span>Discount Applied:</span>
              <span className="font-mono tabular-nums">-{formatLKR(sale.discount)}</span>
            </div>
          )}
          <div className="flex justify-between w-64 text-base font-bold border-t border-border/80 pt-1.5 text-foreground">
            <span>Total:</span>
            <span
              className={`font-mono tabular-nums font-black ${
                isVoided ? 'line-through text-muted-foreground' : 'text-primary'
              }`}
            >
              {formatLKR(sale.total)}
            </span>
          </div>

          {sale.amountTendered && (
            <div className="flex justify-between w-64 text-muted-foreground pt-1">
              <span>Cash Tendered:</span>
              <span className="font-mono tabular-nums">{formatLKR(sale.amountTendered)}</span>
            </div>
          )}
          {sale.changeGiven && (
            <div className="flex justify-between w-64 text-emerald-600 dark:text-emerald-400 font-semibold">
              <span>Change Given:</span>
              <span className="font-mono tabular-nums">{formatLKR(sale.changeGiven)}</span>
            </div>
          )}
        </div>
      </div>

      {returns.length > 0 && (
        <div className="rounded-xl border bg-card shadow-xs overflow-hidden">
          <div className="flex items-center justify-between border-b bg-muted/30 px-4 py-3">
            <h2 className="text-sm font-bold">Returns ({returns.length})</h2>
            <span className="text-xs text-muted-foreground">
              Total refunded:{' '}
              <strong className="font-mono text-destructive">{formatLKR(totalRefunded.toFixed(2))}</strong>
            </span>
          </div>
          <div className="divide-y">
            {returns.map((r) => (
              <div key={r.id} className="space-y-2 p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    Return #{r.id} · {formatColomboTimestamp(r.createdAt)} · by {r.createdByName}
                  </span>
                  <span className="font-mono font-bold text-destructive">
                    -{formatLKR(r.refundAmount)} ({r.refundMethod === 'cash' ? 'Cash' : r.refundMethod === 'card' ? 'Card' : 'Off balance'})
                  </span>
                </div>
                <p className="text-muted-foreground">Reason: {r.reason}</p>
                <ul className="space-y-0.5">
                  {r.items.map((i) => (
                    <li key={i.saleItemId} className="flex justify-between gap-2">
                      <span>
                        <span className="font-mono font-bold">{i.partNumber}</span> {i.productName} × {i.quantity}
                        {!i.restocked && (
                          <Badge variant="outline" className="ml-2 text-[10px] text-amber-700 dark:text-amber-400">
                            Damaged, not restocked
                          </Badge>
                        )}
                      </span>
                      <span className="font-mono tabular-nums">{formatLKR(i.refundAmount)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {canReturn && (
        <ReturnSaleDialog
          open={isReturnDialogOpen}
          onOpenChange={setIsReturnDialogOpen}
          sale={sale}
          returnedQty={returnedQty}
          isOwner={isOwner}
        />
      )}

      {canTakePayment && credit && sale.customerId !== null && (
        <ReceiveBillPaymentDialog
          key={credit.unpaid}
          open={isPayDialogOpen}
          onOpenChange={setIsPayDialogOpen}
          saleId={sale.id}
          customerId={sale.customerId}
          receiptNumber={sale.receiptNumber}
          customerName={sale.customerName}
          unpaid={credit.unpaid}
          isOwner={isOwner}
        />
      )}

      {/* Void Dialog Modal */}
      {isOwner && (
        <VoidSaleDialog
          open={isVoidDialogOpen}
          onOpenChange={setIsVoidDialogOpen}
          saleId={sale.id}
          receiptNumber={sale.receiptNumber}
        />
      )}

      {/* Delete Dialog Modal */}
      {isOwner && isVoided && (
        <DeleteSaleDialog
          open={isDeleteDialogOpen}
          onOpenChange={setIsDeleteDialogOpen}
          saleId={sale.id}
          receiptNumber={sale.receiptNumber}
          redirectTo="/sales"
        />
      )}
    </div>
  );
}
