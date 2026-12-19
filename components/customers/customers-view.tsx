'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Search, Users } from 'lucide-react';
import Decimal from 'decimal.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { formatAmount } from '@/src/lib/money';
import { PRICE_LEVEL_LABELS } from '@/src/lib/price-levels';
import type { CustomerListItem } from '@/src/lib/customer-ops';
import { CustomerFormDialog } from './customer-form-dialog';

export function CustomersView({ customers, isOwner }: { customers: CustomerListItem[]; isOwner: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [owingOnly, setOwingOnly] = React.useState(false);
  const q = query.trim().toLowerCase();
  const shown = customers.filter(
    (c) =>
      (!q || `${c.name} ${c.phone ?? ''}`.toLowerCase().includes(q)) &&
      (!owingOnly || new Decimal(c.balance).greaterThan(0)),
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-xs">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or phone..." className="h-9 pl-8 text-sm" />
          </div>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <Switch checked={owingOnly} onCheckedChange={setOwingOnly} aria-label="Only customers who owe" />
            Only who owe
          </label>
        </div>
        <Button className="gap-1.5" onClick={() => setOpen(true)}>
          <Plus className="h-4 w-4" /> Add customer
        </Button>
      </div>

      {customers.length === 0 ? (
        <div className="flex h-48 flex-col items-center justify-center rounded-lg border border-dashed text-center text-sm text-muted-foreground">
          <Users className="mb-2 h-9 w-9 text-muted-foreground/50" />
          No customers yet. Add your garages and regulars to give them their prices and credit.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 text-xs">
                <TableHead>Customer</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Prices</TableHead>
                <TableHead className="text-right">Credit limit</TableHead>
                <TableHead className="text-right">Owes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="text-xs">
              {shown.map((c) => {
                const owes = new Decimal(c.balance);
                const overLimit = c.creditLimit !== null && owes.greaterThan(c.creditLimit);
                return (
                  <TableRow key={c.id} className="cursor-pointer hover:bg-muted/30" onClick={() => router.push(`/customers/${c.id}`)}>
                    <TableCell>
                      <Link href={`/customers/${c.id}`} className="text-sm font-semibold text-primary hover:underline">
                        {c.name}
                      </Link>
                      {!c.isActive && <Badge variant="secondary" className="ml-2">Inactive</Badge>}
                    </TableCell>
                    <TableCell className="font-mono text-muted-foreground">{c.phone || '-'}</TableCell>
                    <TableCell>
                      <Badge variant={c.priceLevel === 'retail' ? 'outline' : 'secondary'}>{PRICE_LEVEL_LABELS[c.priceLevel]}</Badge>
                    </TableCell>
                    <TableCell className="text-right font-mono text-muted-foreground">
                      {c.creditLimit === null ? 'No limit' : new Decimal(c.creditLimit).isZero() ? 'Cash only' : formatAmount(c.creditLimit)}
                    </TableCell>
                    <TableCell className={`text-right font-mono font-semibold ${overLimit ? 'text-destructive' : owes.greaterThan(0) ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}>
                      {formatAmount(c.balance)}
                    </TableCell>
                  </TableRow>
                );
              })}
              {shown.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">No customers match.</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}

      <CustomerFormDialog open={open} onOpenChange={setOpen} customerId={null} isOwner={isOwner} />
    </div>
  );
}
