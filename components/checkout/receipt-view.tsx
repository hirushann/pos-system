'use client';

import * as React from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Printer, ArrowLeft, CheckCircle2, AlertTriangle } from 'lucide-react';
import { formatAmount } from '@/src/lib/money';
import type { ReceiptData } from '@/src/actions/sales';
import { isPlaceholderLogo, logoUrl } from '@/src/lib/logo';
import { billUnitLabel } from '@/src/lib/unit';
import { PRICE_LEVEL_LABELS } from '@/src/lib/price-levels';
import { billDate, billDateTime } from '@/src/lib/escpos-bill';
import { printBillDirect, type DirectPrintResult } from '@/src/lib/print-bill';
import {
  DEFAULT_INVOICE_TEMPLATE,
  headerLinesOf,
  type InvoiceTemplate,
} from '@/src/lib/invoice-template';

interface ReceiptViewProps {
  data: ReceiptData;
  /** What to print (logo, customer, cashier, payment, extra header lines). */
  template?: InvoiceTemplate;
  isReprint?: boolean;
  /** Settings preview: no toolbar, no auto-print. */
  preview?: boolean;
  /** Logo to show instead of the saved one (Settings preview of a picked file). */
  logoSrc?: string;
}

const rs = (value: string) => `Rs ${formatAmount(value)}`;

const PAYMENT_LABELS: Record<string, string> = { cash: 'Cash', card: 'Card', cheque: 'Cheque', credit: 'Credit' };

/** The 80 mm thermal bill: shop header, invoice details, item table, totals, payment, footer. */
export function ReceiptView({
  data,
  template = DEFAULT_INVOICE_TEMPLATE,
  isReprint,
  preview,
  logoSrc = logoUrl('invoice'),
}: ReceiptViewProps) {
  const { sale, items, shop, cashierName } = data;
  const headerLines = headerLinesOf(template);
  const createdAt = new Date(sale.createdAt);
  const isVoided = sale.status === 'voided';
  const hasDiscount = Number(sale.discount) > 0;
  const payment = PAYMENT_LABELS[sale.paymentMethod.toLowerCase()] ?? sale.paymentMethod;
  const isCredit = sale.paymentMethod.toLowerCase() === 'credit';
  // The src whose image turned out to be the blank placeholder (no logo uploaded yet)
  const [blankLogoSrc, setBlankLogoSrc] = React.useState<string | null>(null);
  const checkLogo = (img: HTMLImageElement | null) => {
    if (img && isPlaceholderLogo(img)) setBlankLogoSrc(logoSrc);
  };
  const footerLines = (shop.receiptFooter ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  // Straight to the thermal printer through the print agent when this computer has one,
  // otherwise (or if that fails) the browser's print dialog, so a bill always prints.
  const [direct, setDirect] = React.useState<DirectPrintResult | 'printing' | null>(null);
  const latest = React.useRef({ data, template, isReprint });
  React.useEffect(() => {
    latest.current = { data, template, isReprint };
  });

  const browserPrint = React.useCallback(async () => {
    try {
      // Wait for the logo to be decoded so it is in the printout
      await Promise.all(Array.from(document.images).map((img) => img.decode().catch(() => undefined)));
      window.print();
    } catch {
      // User may have cancelled or browser blocked
    }
  }, []);

  const print = React.useCallback(async () => {
    setDirect('printing');
    const { data: d, template: t, isReprint: r } = latest.current;
    const result = await printBillDirect(d, t, { isReprint: r });
    setDirect(result);
    if (result.kind !== 'printed') await browserPrint();
  }, [browserPrint]);

  // Print once when the page opens
  React.useEffect(() => {
    if (preview) return;
    const timer = setTimeout(() => void print(), 300);
    return () => clearTimeout(timer);
  }, [preview, print]);

  return (
    <div className={preview ? 'flex flex-col items-center' : 'min-h-screen bg-muted/40 py-6 px-3 flex flex-col items-center print:min-h-0 print:p-0'}>
      {/* Screen action toolbar - hidden during printing */}
      {!preview && (
        <div className="mb-6 flex items-center justify-between gap-3 w-full max-w-[80mm] print:hidden">
          <Button asChild variant="outline" size="sm" className="gap-1.5 text-xs">
            <Link href="/checkout">
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to POS</span>
            </Link>
          </Button>

          <Button
            onClick={() => void print()}
            disabled={direct === 'printing'}
            size="sm"
            className="gap-1.5 text-xs font-semibold shadow-xs"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>{direct && direct !== 'printing' && direct.kind === 'printed' ? 'Print Again' : 'Print Receipt'}</span>
          </Button>
        </div>
      )}

      {!preview && direct && direct !== 'printing' && direct.kind !== 'unavailable' && (
        <div
          role="status"
          className={`mb-4 w-full max-w-[80mm] rounded-md border px-3 py-2 text-xs print:hidden ${
            direct.kind === 'printed'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
          }`}
        >
          {direct.kind === 'printed' ? (
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> Printed on {direct.printer}
              <button type="button" className="ml-auto underline" onClick={() => void browserPrint()}>
                Use print dialog
              </button>
            </span>
          ) : (
            <span className="flex items-start gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>Thermal printer: {direct.error}. Printing with the browser instead.</span>
            </span>
          )}
        </div>
      )}

      {/* 80mm thermal bill. Printers lose ~4 mm at each edge, so the content sits inside 72 mm. */}
      <div
        className="w-[80mm] bg-white text-black px-[4mm] py-[5mm] text-[12px] leading-snug shadow-md border rounded-sm print:m-0 print:border-none print:shadow-none print:rounded-none print:py-[2mm]"
        style={{ fontFamily: '"Times New Roman", Times, Georgia, serif', fontVariantNumeric: 'tabular-nums' }}
      >
        {isVoided && (
          <div className="border-2 border-black p-1 text-center font-bold text-[13px] uppercase tracking-widest mb-2">
            *** VOIDED ***
          </div>
        )}
        {!isVoided && isReprint && (
          <div className="border border-dashed border-black p-1 text-center font-bold text-[11px] uppercase tracking-wider mb-2">
            ** REPRINT **
          </div>
        )}

        {/* Shop header */}
        <div className="text-center pb-3">
          {template.showLogo && (
            // eslint-disable-next-line @next/next/no-img-element -- must load before the page prints
            <img
              src={logoSrc}
              alt=""
              ref={checkLogo}
              onLoad={(e) => checkLogo(e.currentTarget)}
              className={`mx-auto mb-2 h-12 w-auto max-w-[50mm] object-contain grayscale ${blankLogoSrc === logoSrc ? 'hidden' : ''}`}
            />
          )}
          <h1 className="text-[15px] font-bold uppercase tracking-wide leading-tight mb-3">{shop.shopName}</h1>
          {shop.address && <p className="whitespace-pre-line text-[12px] leading-snug">{shop.address}</p>}
          {shop.phone && <p className="text-[12px] leading-snug mt-0.5">{shop.phone}</p>}
          {headerLines.map((line, i) => (
            <p key={i} className="text-[12px] leading-snug">{line}</p>
          ))}
        </div>

        <Rule />

        {/* Invoice details */}
        <div className="py-2 space-y-1 text-[12px]">
          <div className="flex justify-between gap-2">
            <span className="font-bold">Invoice No.</span>
            <span>{sale.receiptNumber}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="font-bold">Date</span>
            <span>{billDateTime(createdAt)}</span>
          </div>
          {template.showCustomer && (
            <>
              <div className="font-bold">Customer</div>
              <div>{sale.customerName || 'Walk-In Customer'}</div>
              <div>
                <span className="font-bold">Mobile:</span> {sale.customerPhone ?? ''}
              </div>
              {sale.vehicleNo && (
                <div>
                  <span className="font-bold">Vehicle No:</span> <span className="uppercase">{sale.vehicleNo}</span>
                </div>
              )}
            </>
          )}
          {sale.priceLevel !== 'retail' && (
            <div>
              <span className="font-bold">Price:</span> {PRICE_LEVEL_LABELS[sale.priceLevel]}
            </div>
          )}
          {template.showCashier && (
            <div>
              <span className="font-bold">Cashier:</span> {cashierName}
            </div>
          )}
        </div>

        {/* Items */}
        <table className="w-full mt-2 border-collapse text-[11.5px]">
          <colgroup>
            <col />
            <col className="w-[13mm]" />
            <col className="w-[15mm]" />
            <col className="w-[15mm]" />
          </colgroup>
          <thead>
            <tr className="font-bold align-bottom">
              <th className="text-left font-bold pb-1"># Product</th>
              <th className="text-center font-bold pb-1">Quantity</th>
              <th className="text-right font-bold pb-1">Unit Price</th>
              <th className="text-right font-bold pb-1">Subtotal</th>
            </tr>
            <tr>
              <td colSpan={4} className="border-b border-dotted border-black" />
            </tr>
          </thead>
          <tbody>
            {items.map((item, i) => (
              <tr key={item.id} className="align-middle">
                <td className="py-1 pr-1 break-words">
                  <span className="mr-1">{i + 1}</span>
                  {item.partNumber ? `${item.partNumber}-` : ''}
                  {item.productName}
                </td>
                <td className="py-1 text-center leading-tight">
                  {item.quantity.toFixed(2)}
                  <br />
                  {billUnitLabel(item.unit)}
                </td>
                <td className="py-1 text-right">{formatAmount(item.unitPrice)}</td>
                <td className="py-1 text-right">{formatAmount(item.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-2" />
        <Rule />

        {/* Totals */}
        <div className="py-2 ml-auto w-[80%] space-y-1">
          <Row label="Subtotal:" value={rs(sale.subtotal)} strong />
          {hasDiscount && <Row label="Discount" value={`(-) ${rs(sale.discount)}`} />}
          <Row label="Total:" value={rs(sale.total)} strong />

          {template.showPayment && (
            <div className="pt-1 space-y-1">
              <Row label={`${payment} (${billDate(createdAt)})`} value={rs(sale.total)} />
              {sale.paymentMethod === 'cheque' && sale.chequeNumber && (
                <Row label="Cheque No." value={sale.chequeNumber} />
              )}
              {sale.amountTendered && Number(sale.changeGiven ?? 0) > 0 && (
                <>
                  <Row label="Cash Tendered" value={rs(sale.amountTendered)} />
                  <Row label="Change" value={rs(sale.changeGiven ?? '0')} />
                </>
              )}
              {isCredit ? (
                sale.customerBalanceAfter !== null && (
                  <Row label="Balance Due" value={rs(sale.customerBalanceAfter)} strong />
                )
              ) : (
                <Row label="Total Paid" value={rs(sale.total)} />
              )}
            </div>
          )}
        </div>

        <Rule />

        {/* Footer: earlier lines in italics, the last line bold (e.g. "Thank you and come again") */}
        {footerLines.length > 0 && (
          <div className="text-center pt-2 space-y-1 text-[12px]">
            {footerLines.map((line, i) => (
              <p key={i} className={i === footerLines.length - 1 ? 'font-bold tracking-wide' : 'italic'}>
                {line}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Rule() {
  return <div className="border-b border-dashed border-neutral-500" />;
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? 'text-[14px] font-bold' : 'text-[12px]'}`}>
      <span className="text-right flex-1">{label}</span>
      <span className="w-[27mm] shrink-0 text-right whitespace-nowrap">{value}</span>
    </div>
  );
}
