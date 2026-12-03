import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireUser } from '@/src/lib/auth-guards';
import { getSaleDetail } from '@/src/data/sales';
import { getInvoiceTemplate, getShopProfile } from '@/src/data/shop';
import { executeGetSaleReceiptData } from '@/src/lib/sales-ops';
import { PAPER_SIZES } from '@/src/lib/invoice-template';
import { InvoiceView } from '@/components/sales/invoice-view';
import { ReceiptView } from '@/components/checkout/receipt-view';

export const metadata: Metadata = {
  title: 'Print Invoice',
  description: 'Invoice in the paper size chosen in Settings.',
};

export default async function SaleInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ reprint?: string }>;
}) {
  const { user } = await requireUser();

  const [resolvedParams, resolvedSearchParams] = await Promise.all([params, searchParams]);
  const saleId = parseInt(resolvedParams.id, 10);

  if (isNaN(saleId) || saleId <= 0) {
    notFound();
  }

  // Cashiers can only open their own sales; owners can open any
  const [sale, shop, template] = await Promise.all([
    getSaleDetail(saleId, user),
    getShopProfile(),
    getInvoiceTemplate(),
  ]);

  if (!sale) {
    notFound();
  }

  const isReprint = resolvedSearchParams.reprint === 'true';
  const paper = PAPER_SIZES[template.paperSize];

  // Thermal roll: the receipt layout, after the ownership check above
  if (!paper.form) {
    const receipt = await executeGetSaleReceiptData(sale.id);
    if (!receipt) notFound();
    return <ReceiptView data={receipt} template={template} isReprint={isReprint} />;
  }

  return (
    <InvoiceView
      sale={sale}
      shop={shop}
      template={template}
      form={paper.form}
      paperLabel={paper.label}
      isReprint={isReprint}
    />
  );
}
