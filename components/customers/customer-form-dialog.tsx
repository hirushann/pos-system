'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { createCustomer, updateCustomer } from '@/src/actions/customers';
import { PRICE_LEVELS, PRICE_LEVEL_LABELS, type PriceLevel } from '@/src/lib/price-levels';

export interface CustomerFormValues {
  name: string;
  phone: string;
  priceLevel: PriceLevel;
  creditLimit: string;
  /** Days a credit bill may stay unpaid. */
  creditDays: string;
  address: string;
  notes: string;
  isActive: boolean;
}

const EMPTY: CustomerFormValues = {
  name: '',
  phone: '',
  priceLevel: 'retail',
  creditLimit: '0',
  creditDays: '30',
  address: '',
  notes: '',
  isActive: true,
};

export function CustomerFormDialog({
  open,
  onOpenChange,
  customerId,
  initial,
  isOwner,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null = new customer */
  customerId: number | null;
  initial?: CustomerFormValues;
  isOwner: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = React.useState<CustomerFormValues>(initial ?? EMPTY);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const set = <K extends keyof CustomerFormValues>(k: K, v: CustomerFormValues[K]) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const res = customerId ? await updateCustomer(customerId, form) : await createCustomer(form);
    setBusy(false);
    if (!res.success) {
      setErrors(res.fieldErrors ?? {});
      return toast.error(res.error);
    }
    toast.success(customerId ? 'Customer saved' : 'Customer added');
    onOpenChange(false);
    if (!customerId) setForm(EMPTY);
    router.refresh();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{customerId ? 'Edit customer' : 'New customer'}</DialogTitle>
          <DialogDescription>
            Garages and wholesale buyers get their own prices automatically when picked at the till.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="c-name">Name</Label>
              <Input id="c-name" required value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Saman Auto Garage" />
              {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="c-phone">Mobile</Label>
              <Input id="c-phone" type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="0771234567" />
            </div>
          </div>

          {isOwner ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Price level</Label>
                <Select value={form.priceLevel} onValueChange={(v) => set('priceLevel', v as PriceLevel)}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PRICE_LEVELS.map((l) => (
                      <SelectItem key={l} value={l}>{PRICE_LEVEL_LABELS[l]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-limit">Credit limit (Rs.)</Label>
                <Input
                  id="c-limit"
                  inputMode="decimal"
                  value={form.creditLimit}
                  onChange={(e) => set('creditLimit', e.target.value)}
                  placeholder="Empty = no limit"
                />
                <p className="text-[11px] text-muted-foreground">0 = cash only. Leave empty for no limit.</p>
                {errors.creditLimit && <p className="text-xs text-destructive">{errors.creditLimit}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-days">Days to pay</Label>
                <Input
                  id="c-days"
                  inputMode="numeric"
                  value={form.creditDays}
                  onChange={(e) => set('creditDays', e.target.value)}
                  placeholder="30"
                />
                <p className="text-[11px] text-muted-foreground">
                  Credit bills are due this many days after the bill. The cashier can change it on a bill.
                </p>
                {errors.creditDays && <p className="text-xs text-destructive">{errors.creditDays}</p>}
              </div>
            </div>
          ) : (
            <p className="rounded-md bg-muted p-2.5 text-xs text-muted-foreground">
              New customers start on retail prices with no credit. The owner can change that.
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="c-address">Address</Label>
            <Input id="c-address" value={form.address} onChange={(e) => set('address', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-notes">Notes</Label>
            <Textarea id="c-notes" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </div>
          {isOwner && customerId && (
            <label className="flex items-center justify-between rounded-lg border p-2.5 text-sm">
              Active
              <Switch checked={form.isActive} onCheckedChange={(v) => set('isActive', v)} aria-label="Active" />
            </label>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy} className="gap-1.5">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {customerId ? 'Save' : 'Add customer'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
