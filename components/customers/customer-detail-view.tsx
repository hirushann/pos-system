'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Loader2, Pencil, Trash2, Wallet } from 'lucide-react';
import Decimal from 'decimal.js';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatAmount, formatLKR } from '@/src/lib/money';
import { formatColomboTimestamp, getColomboDateString } from '@/src/lib/dates';
import { PRICE_LEVEL_LABELS, type PriceLevel } from '@/src/lib/price-levels';
import { deleteCustomer, deleteCustomerPayment, recordCustomerPayment } from '@/src/actions/customers';
import type { LedgerEntry } from '@/src/lib/customer-ops';
import { daysBetween, formatDueDate, type OpenBill } from '@/src/lib/credit-due';
import { CustomerFormDialog } from './customer-form-dialog';
import { ConfirmDialog } from '@/components/suppliers/confirm-dialog';

const METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  cheque: 'Cheque',
  bank_transfer: 'Bank transfer',
  credit: 'Credit',
};

export interface CustomerDetailProps {
  customer: {
    id: number;
    name: string;
    phone: string | null;
    priceLevel: PriceLevel;
    creditLimit: string | null;
    creditDays: number;
    address: string | null;
    notes: string | null;
    isActive: boolean;
  };
  balance: string;
  ledger: LedgerEntry[];
  /** Credit bills not fully paid yet, oldest first (payments clear the oldest first). */
  openBills: OpenBill[];
  isOwner: boolean;
}

function DueBadge({ bill }: { bill: OpenBill }) {
  if (bill.overdue) {
    return (
      <Badge variant="destructive" className="text-[10px]">
        {bill.daysLate} day{bill.daysLate === 1 ? '' : 's'} late
      </Badge>
    );
  }
  const days = daysBetween(getColomboDateString(new Date()), bill.dueDate);
  return (
    <Badge variant="outline" className={days <= 7 ? 'border-amber-500/50 text-[10px] text-amber-700 dark:text-amber-400' : 'text-[10px]'}>
      {days <= 0 ? 'Due today' : `Due in ${days} day${days === 1 ? '' : 's'}`}
    </Badge>
  );
}

function PaymentDialog({
  customerId,
  owes,
  open,
  onOpenChange,
  isOwner,
}: {
  customerId: number;
  owes: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  isOwner: boolean;
}) {
  const router = useRouter();
  const [amount, setAmount] = React.useState(owes);
  const [method, setMethod] = React.useState<'cash' | 'card' | 'cheque' | 'bank_transfer'>('cash');
  const [reference, setReference] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const res = await recordCustomerPayment({ customerId, amount, method, reference });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success(`Payment recorded. Still owes ${formatLKR(res.data!.balance)}`);
    onOpenChange(false);
    setReference('');
    router.refresh();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Receive payment</DialogTitle>
          <DialogDescription>Owes {formatLKR(owes)}.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="p-amount">Amount (Rs.)</Label>
            <Input id="p-amount" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Paid by</Label>
            <Select value={method} onValueChange={(v) => setMethod(v as typeof method)}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="cash">Cash</SelectItem>
                {isOwner && <SelectItem value="card">Card</SelectItem>}
                {isOwner && <SelectItem value="cheque">Cheque</SelectItem>}
                {isOwner && <SelectItem value="bank_transfer">Bank transfer</SelectItem>}
              </SelectContent>
            </Select>
            {!isOwner && (
              <p className="text-xs text-muted-foreground">
                Card, cheque and bank transfer payments are recorded by the owner.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-ref">
              Reference (cheque no., slip no.){method === 'cheque' || method === 'bank_transfer' ? ' *' : ''}
            </Label>
            <Input
              id="p-ref"
              value={reference}
              required={method === 'cheque' || method === 'bank_transfer'}
              onChange={(e) => setReference(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy} className="gap-1.5">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Record payment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CustomerDetailView({ customer, balance, ledger, openBills, isOwner }: CustomerDetailProps) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [paying, setPaying] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const hasHistory = ledger.length > 0;
  const owes = new Decimal(balance);
  const overdueBills = openBills.filter((b) => b.overdue);
  const overdue = overdueBills.reduce((sum, b) => sum.plus(b.unpaid), new Decimal(0));
  const mostLate = overdueBills.reduce((m, b) => Math.max(m, b.daysLate), 0);

  const removePayment = async (id: number) => {
    if (!confirm('Delete this payment? What the customer owes goes back up.')) return;
    const res = await deleteCustomerPayment(id);
    if (!res.success) return toast.error(res.error);
    toast.success('Payment deleted');
    router.refresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Link href="/customers" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Customers
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
            {customer.name}
            <Badge variant={customer.priceLevel === 'retail' ? 'outline' : 'secondary'}>
              {PRICE_LEVEL_LABELS[customer.priceLevel]} prices
            </Badge>
            {!customer.isActive && <Badge variant="secondary">Inactive</Badge>}
          </h1>
          <p className="text-sm text-muted-foreground">
            {[customer.phone, customer.address].filter(Boolean).join(' · ') || 'No contact details'}
          </p>
          {customer.notes && <p className="text-xs text-muted-foreground">{customer.notes}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {isOwner && (
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setEditing(true)}>
              <Pencil className="h-3.5 w-3.5" /> Edit
            </Button>
          )}
          {isOwner && (
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 text-muted-foreground hover:text-destructive"
              onClick={() => setDeleting(true)}
              aria-label="Delete customer"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </Button>
          )}
          <Button size="sm" className="gap-1.5" onClick={() => setPaying(true)} disabled={!owes.greaterThan(0)}>
            <Wallet className="h-3.5 w-3.5" /> Receive payment
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Owes now</p>
          <p className={`mt-2 font-mono text-2xl font-bold ${owes.greaterThan(0) ? 'text-amber-600 dark:text-amber-400' : ''}`}>
            {formatLKR(owes)}
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Overdue</p>
          <p className={`mt-2 font-mono text-2xl font-bold ${overdue.greaterThan(0) ? 'text-red-600 dark:text-red-400' : ''}`}>
            {formatLKR(overdue)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {overdueBills.length === 0
              ? 'Nothing past its pay-by date'
              : `${overdueBills.length} bill${overdueBills.length === 1 ? '' : 's'}, up to ${mostLate} day${mostLate === 1 ? '' : 's'} late`}
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Credit limit</p>
          <p className="mt-2 font-mono text-2xl font-bold">
            {customer.creditLimit === null ? 'No limit' : new Decimal(customer.creditLimit).isZero() ? 'Cash only' : formatLKR(customer.creditLimit)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Pays within {customer.creditDays} day{customer.creditDays === 1 ? '' : 's'}</p>
        </div>
      </div>

      {openBills.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold">Unpaid bills</h2>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 text-xs">
                  <TableHead>Bill</TableHead>
                  <TableHead>Billed</TableHead>
                  <TableHead>Pay by</TableHead>
                  <TableHead className="text-right">Still unpaid</TableHead>
                  <TableHead className="w-28"><span className="sr-only">Status</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="text-xs">
                {openBills.map((b) => (
                  <TableRow key={b.saleId}>
                    <TableCell className="font-mono">
                      <Link href={`/sales/${b.saleId}`} className="text-primary hover:underline">{b.receiptNumber}</Link>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatDueDate(b.billDate)}</TableCell>
                    <TableCell className="whitespace-nowrap font-medium">{formatDueDate(b.dueDate)}</TableCell>
                    <TableCell className="text-right font-mono font-semibold">{formatAmount(b.unpaid)}</TableCell>
                    <TableCell><DueBadge bill={b} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">Payments are taken off the oldest bills first.</p>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 text-xs">
              <TableHead>Date</TableHead>
              <TableHead>What</TableHead>
              <TableHead>Reference</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="text-xs">
            {ledger.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">No sales or payments yet.</TableCell>
              </TableRow>
            )}
            {ledger.map((l) => (
              <TableRow key={`${l.kind}-${l.id}`} className={l.voided ? 'opacity-50' : ''}>
                <TableCell className="whitespace-nowrap">{formatColomboTimestamp(l.date)}</TableCell>
                <TableCell>
                  {l.kind === 'sale' ? (
                    <>
                      {l.method === 'credit' ? 'Sale on credit' : `Sale (${METHOD_LABEL[l.method] ?? l.method})`}
                      {l.method === 'credit' && l.dueDate && !l.voided && (
                        <span className="text-muted-foreground"> · pay by {formatDueDate(l.dueDate)}</span>
                      )}
                      {l.voided && <Badge variant="destructive" className="ml-1.5 text-[10px]">Voided</Badge>}
                      {l.bounced && !l.voided && (
                        <Badge variant="destructive" className="ml-1.5 text-[10px]">Cheque bounced: owed</Badge>
                      )}
                    </>
                  ) : l.kind === 'return' ? (
                    l.method === 'credit' ? 'Return (off the balance)' : `Return (refunded, ${METHOD_LABEL[l.method] ?? l.method})`
                  ) : (
                    <>
                      Payment ({METHOD_LABEL[l.method] ?? l.method})
                      {l.by && <span className="text-muted-foreground"> · by {l.by}</span>}
                    </>
                  )}
                </TableCell>
                <TableCell className="font-mono">
                  {l.kind === 'sale' ? (
                    <Link href={`/sales/${l.id}`} className="text-primary hover:underline">{l.reference}</Link>
                  ) : (
                    l.reference || '-'
                  )}
                </TableCell>
                <TableCell className={`text-right font-mono ${l.kind === 'payment' || (l.kind === 'return' && l.method === 'credit') ? 'text-emerald-600 dark:text-emerald-400' : l.method === 'credit' || l.bounced ? 'font-semibold' : 'text-muted-foreground'}`}>
                  {formatAmount(l.amount)}
                </TableCell>
                <TableCell>
                  {isOwner && l.kind === 'payment' && (
                    <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Delete payment" onClick={() => removePayment(l.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        Sales on credit, and cheque sales whose cheque bounced, add to what the customer owes; credit returns come off
        it. Other sales and cash refunds are listed for reference.
      </p>

      {isOwner && (
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title={hasHistory ? `Make ${customer.name} inactive?` : `Delete ${customer.name}?`}
          description={
            hasHistory
              ? `${customer.name} has bills or payments, so they cannot be deleted: that would lose their history${
                  owes.greaterThan(0) ? ` and the ${formatLKR(balance)} they owe` : ''
                }. They will be made inactive instead: hidden from the customer list at checkout, but kept here with all their bills. You can switch them back on with Edit.`
              : `${customer.name} has no bills or payments, so they are deleted for good.`
          }
          confirmLabel={hasHistory ? 'Make inactive' : 'Delete customer'}
          onConfirm={async () => {
            const res = await deleteCustomer(customer.id);
            if (!res.success) return res.error ?? 'Could not delete the customer.';
            if (res.data?.actionTaken === 'deleted') {
              toast.success(`${customer.name} deleted.`);
              router.replace('/customers');
            } else {
              toast.success(`${customer.name} is now inactive. Their bills and balance are kept.`);
            }
            router.refresh();
            return null;
          }}
        />
      )}

      <PaymentDialog key={balance} customerId={customer.id} owes={balance} open={paying} onOpenChange={setPaying} isOwner={isOwner} />
      {isOwner && (
        <CustomerFormDialog
          open={editing}
          onOpenChange={setEditing}
          customerId={customer.id}
          isOwner
          initial={{
            name: customer.name,
            phone: customer.phone ?? '',
            priceLevel: customer.priceLevel,
            creditLimit: customer.creditLimit ?? '',
            creditDays: String(customer.creditDays),
            address: customer.address ?? '',
            notes: customer.notes ?? '',
            isActive: customer.isActive,
          }}
        />
      )}
    </div>
  );
}
