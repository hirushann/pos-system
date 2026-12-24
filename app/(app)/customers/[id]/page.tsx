import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireUser } from '@/src/lib/auth-guards';
import { getCustomerDetail } from '@/src/lib/customer-ops';
import { CustomerDetailView } from '@/components/customers/customer-detail-view';

export const metadata: Metadata = { title: 'Customer' };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireUser();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const detail = await getCustomerDetail(id);
  if (!detail) notFound();

  return (
    <CustomerDetailView
      customer={detail.customer}
      balance={detail.balance}
      ledger={detail.ledger}
      openBills={detail.openBills}
      isOwner={ctx.user.role === 'owner'}
    />
  );
}
