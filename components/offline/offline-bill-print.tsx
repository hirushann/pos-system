'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { ReceiptView } from '@/components/checkout/receipt-view';
import type { ReceiptData } from '@/src/actions/sales';
import type { InvoiceTemplate } from '@/src/lib/invoice-template';
import { printBillDirect } from '@/src/lib/print-bill';

/**
 * Prints a bill made offline straight from the till's own data, on the 80 mm layout (the
 * form-paper layouts need the server). Each new `printKey` prints again.
 */
export function OfflineBillPrint({
  data,
  template,
  printKey,
}: {
  data: ReceiptData;
  template: InvoiceTemplate;
  printKey: number;
}) {
  const latest = React.useRef({ data, template });
  React.useEffect(() => {
    latest.current = { data, template };
  });

  // Only rendered after a sale on this page, so the document is always there.
  // The print agent is on this computer, so it prints with no internet too.
  React.useEffect(() => {
    const timer = setTimeout(async () => {
      const direct = await printBillDirect(latest.current.data, { ...latest.current.template, paperSize: 'thermal80' });
      if (direct.kind === 'printed') return;
      const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('.offline-bill-print img'));
      await Promise.all(imgs.map((img) => img.decode().catch(() => undefined)));
      window.print();
    }, 300);
    return () => clearTimeout(timer);
  }, [printKey]);

  return createPortal(
    <div className="offline-bill-print">
      <style>{`
        .offline-bill-print { display: none; }
        @media print {
          body > *:not(.offline-bill-print) { display: none !important; }
          .offline-bill-print { display: block; }
        }
      `}</style>
      <ReceiptView data={data} template={{ ...template, paperSize: 'thermal80' }} preview />
    </div>,
    document.body,
  );
}
