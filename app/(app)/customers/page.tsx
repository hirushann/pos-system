import type { Metadata } from 'next';
import Decimal from 'decimal.js';
import { requireUser } from '@/src/lib/auth-guards';
import { listCustomers } from '@/src/lib/customer-ops';
import { formatLKR } from '@/src/lib/money';
import { CustomersView } from '@/components/customers/customers-view';

export const metadata: Metadata = { title: 'Customers' };

export default async function CustomersPage() {
  const { user } = await requireUser();
  const customers = await listCustomers();
  const owing = customers.filter((c) => new Decimal(c.balance).greaterThan(0));
  const receivable = owing.reduce((sum, c) => sum.plus(c.balance), new Decimal(0));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Customers & Credit</h1>
        <p className="text-sm text-muted-foreground">
          Garages, wholesale buyers and regulars: their price level, credit limit and what they owe.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Owed to you</p>
          <p className="mt-2 font-mono text-2xl font-bold text-amber-600 dark:text-amber-400">{formatLKR(receivable)}</p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Customers who owe</p>
          <p className="mt-2 font-mono text-2xl font-bold">{owing.length}</p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Customers</p>
          <p className="mt-2 font-mono text-2xl font-bold">{customers.length}</p>
        </div>
      </div>
      <CustomersView customers={customers} isOwner={user.role === 'owner'} />
    </div>
  );
}
