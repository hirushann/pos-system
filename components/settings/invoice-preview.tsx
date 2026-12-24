'use client';

import * as React from 'react';
import { Eye } from 'lucide-react';
import { InvoiceView } from '@/components/sales/invoice-view';
import { ReceiptView } from '@/components/checkout/receipt-view';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { SaleDetail } from '@/src/data/sales';
import type { ShopProfile } from '@/src/data/shop';
import { PAPER_SIZES, type InvoiceTemplate } from '@/src/lib/invoice-template';

const PX_PER_MM = 96 / 25.4;
const THERMAL_WIDTH_MM = 80;

// Fixed date so the server and browser render the same text
const SAMPLE_DATE = new Date('2026-01-15T10:30:00+05:30');

const SAMPLE_ITEMS = [
  { id: 1, productId: 1, productName: 'Front Brake Pad Set', partNumber: 'BP-1042', quantity: 1, unit: 'pcs', unitPrice: '6500.00', lineTotal: '6500.00' },
  { id: 2, productId: 2, productName: 'Engine Oil 5W-30 (4L)', partNumber: 'EO-5304', quantity: 2, unit: 'pcs', unitPrice: '8250.00', lineTotal: '16500.00' },
  { id: 3, productId: 3, productName: 'Oil Filter', partNumber: 'OF-2211', quantity: 1, unit: 'pcs', unitPrice: '1450.00', lineTotal: '1450.00' },
];

const SAMPLE_SALE: SaleDetail = {
  id: 0,
  receiptNumber: 'INV-2026-00042',
  createdAt: SAMPLE_DATE,
  status: 'completed',
  subtotal: '24450.00',
  discount: '450.00',
  total: '24000.00',
  amountTendered: '25000.00',
  changeGiven: '1000.00',
  paymentMethod: 'Cash',
  chequeNumber: null,
  chequeBank: null,
  chequeDate: null,
  chequeStatus: null,
  cashierId: 'sample',
  cashierName: 'Sample Cashier',
  customerName: 'Sample Customer',
  customerPhone: '0771234567',
  vehicleNo: 'CAB-1234',
  customerId: null,
  priceLevel: 'retail',
  customerBalanceAfter: null,
  dueDate: null,
  voidedAt: null,
  voidedById: null,
  voidedByName: null,
  voidReason: null,
  items: SAMPLE_ITEMS,
};

interface InvoicePreviewProps {
  shop: ShopProfile;
  template: InvoiceTemplate;
  /** A logo picked but not uploaded yet; the saved logo when absent. */
  logoSrc?: string;
}

/** The real invoice (or thermal receipt) with a sample sale, redrawn as the settings change. */
export function InvoicePreview({ shop, template, logoSrc }: InvoicePreviewProps) {
  const paper = PAPER_SIZES[template.paperSize];
  const boxRef = React.useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = React.useState(0);

  React.useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => setBoxWidth(entry.contentRect.width));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  // Shrink the full-size paper to fit the column, never enlarge it
  const paperWidthPx = (paper.form?.widthMm ?? THERMAL_WIDTH_MM) * PX_PER_MM;
  const zoom = boxWidth > 0 ? Math.min(1, boxWidth / paperWidthPx) : 1;

  return (
    <Card className="shadow-xs">
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold flex items-center gap-2">
          <Eye className="h-5 w-5 text-primary" />
          Invoice Preview
        </CardTitle>
        <CardDescription className="text-xs">
          {paper.label}, with a sample sale. Updates as you edit; save to apply it to real invoices.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div ref={boxRef} className="max-h-[75vh] overflow-auto rounded-md bg-neutral-200 p-3" aria-label="Invoice preview">
          <div style={{ zoom }} inert>
            {paper.form ? (
              <InvoiceView
                sale={SAMPLE_SALE}
                shop={shop}
                template={template}
                form={paper.form}
                paperLabel={paper.label}
                logoSrc={logoSrc}
                preview
              />
            ) : (
              <ReceiptView
                data={{ sale: { ...SAMPLE_SALE, priceLevel: 'retail' }, items: SAMPLE_ITEMS, shop, cashierName: SAMPLE_SALE.cashierName }}
                template={template}
                logoSrc={logoSrc}
                preview
              />
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
