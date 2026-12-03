import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireUser } from '@/src/lib/auth-guards';
import { getSaleReceiptData } from '@/src/actions/sales';
import { getSaleDetail } from '@/src/data/sales';
import { ReceiptView } from '@/components/checkout/receipt-view';
import { getInvoiceTemplate } from '@/src/data/shop';

export const metadata: Metadata = {
  title: 'Print Receipt',
  description: '80mm thermal receipt print format.',
};

export default async function SaleReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ reprint?: string }>;
}) {
  const { user } = await requireUser();

  const [resolvedParams, resolvedSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);
  const saleId = parseInt(resolvedParams.id, 10);

  if (isNaN(saleId) || saleId <= 0) {
    notFound();
  }

  // Cashiers can only open their own sales; owners can open any (same rule as the invoice page)
  const allowed = await getSaleDetail(saleId, user);
  if (!allowed) {
    notFound();
  }

  const [receiptData, template] = await Promise.all([getSaleReceiptData(saleId), getInvoiceTemplate()]);

  if (!receiptData) {
    notFound();
  }

  return (
    <ReceiptView
      data={receiptData}
      template={template}
      isReprint={resolvedSearchParams.reprint === 'true'}
    />
  );
}
