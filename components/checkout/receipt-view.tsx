'use client';

import * as React from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Printer, ArrowLeft } from 'lucide-react';
import { formatAmount } from '@/src/lib/money';
import { formatDueDate } from '@/src/lib/credit-due';
import type { ReceiptData } from '@/src/actions/sales';
import { isPlaceholderLogo, logoUrl } from '@/src/lib/logo';
import { billUnitLabel } from '@/src/lib/unit';
import { fitPageToBill } from '@/src/lib/thermal-page';
import { PRICE_LEVEL_LABELS } from '@/src/lib/price-levels';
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

const TIMEZONE = 'Asia/Colombo';

/** "12/18/2026" in Colombo time. */
function billDate(d: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE,
    month: '2-digit',
    day: '2-digit',
    year: 'numeric',
  }).format(d);
}

/** "12/18/2026 10:05" in Colombo time (24-hour). */
function billDateTime(d: Date): string {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return `${billDate(d)} ${time}`;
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

  // Automatically trigger print on mount
  React.useEffect(() => {
    if (preview) return;
    // The page is sized to the bill however printing starts (button, Ctrl+P, auto-print)
    const fit = () => fitPageToBill();
    window.addEventListener('beforeprint', fit);
    const timer = setTimeout(async () => {
      try {
        // Wait for the logo to be decoded so it is in the printout
        await Promise.all(Array.from(document.images).map((img) => img.decode().catch(() => undefined)));
        fitPageToBill();
        window.print();
      } catch {
        // User may have cancelled or browser blocked
      }
    }, 400);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('beforeprint', fit);
    };
  }, [preview]);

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
            onClick={() => {
              fitPageToBill();
              window.print();
            }}
            size="sm"
            className="gap-1.5 text-xs font-semibold shadow-xs"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Receipt</span>
          </Button>
        </div>
      )}

      {/* 80mm thermal bill. Printers lose ~4 mm at each edge, so the content sits inside 72 mm.
          Thermal heads print thin serif strokes and grey faintly, so the bill is a plain sans-serif
          in pure black, with a hairline stroke to thicken every letter. */}
      <div
        data-thermal-bill
        className="w-[80mm] bg-white text-black px-[4mm] py-[5mm] text-[14px] leading-snug shadow-md border rounded-sm print:m-0 print:border-none print:shadow-none print:rounded-none print:py-[2mm]"
        style={{
          fontFamily: 'Arial, Helvetica, "Liberation Sans", sans-serif',
          fontVariantNumeric: 'tabular-nums',
          color: '#000',
          WebkitTextStroke: '0.25px #000',
          printColorAdjust: 'exact',
          WebkitPrintColorAdjust: 'exact',
        }}
      >
        {isVoided && (
          <div className="border-2 border-black p-1 text-center font-bold text-[15px] uppercase tracking-widest mb-2">
            *** VOIDED ***
          </div>
        )}
        {!isVoided && isReprint && (
          <div className="border border-dashed border-black p-1 text-center font-bold text-[13px] uppercase tracking-wider mb-2">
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
              // Bigger, and pushed towards black and white: a thermal head can only print black dots,
              // so soft colours and greys come out as a faint speckle
              style={{ filter: 'grayscale(1) contrast(1.8) brightness(0.9)' }}
              className={`mx-auto mb-2 h-[22mm] w-auto max-w-[64mm] object-contain ${blankLogoSrc === logoSrc ? 'hidden' : ''}`}
            />
          )}
          <h1 className="text-[19px] font-bold uppercase tracking-wide leading-tight mb-2">{shop.shopName}</h1>
          {shop.address && <p className="whitespace-pre-line text-[14px] leading-snug">{shop.address}</p>}
          {shop.phone && <p className="text-[14px] font-bold leading-snug mt-0.5">{shop.phone}</p>}
          {headerLines.map((line, i) => (
            <p key={i} className="text-[14px] leading-snug">{line}</p>
          ))}
        </div>

        <Rule />

        {/* Invoice details */}
        <div className="py-2 space-y-1 text-[14px]">
          <div className="flex justify-between gap-2">
            <span className="font-bold">Invoice No.</span>
            <span className="font-bold">{sale.receiptNumber}</span>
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
        <table className="w-full mt-2 border-collapse text-[13px]">
          <colgroup>
            <col />
            <col className="w-[11mm]" />
            <col className="w-[17mm]" />
            <col className="w-[18mm]" />
          </colgroup>
          <thead>
            <tr className="font-bold align-bottom">
              <th className="text-left font-bold pb-1"># Item</th>
              <th className="text-center font-bold pb-1">Qty</th>
              <th className="text-right font-bold pb-1">Price</th>
              <th className="text-right font-bold pb-1">Amount</th>
            </tr>
            <tr>
              <td colSpan={4} className="border-b border-dashed border-black" />
            </tr>
          </thead>
          <tbody>
            {items.map((item, i) => (
              <tr key={item.id} className="align-middle">
                <td className="py-1 pr-1 break-words font-bold">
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
                <td className="py-1 text-right font-bold">{formatAmount(item.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-2" />
        <Rule />

        {/* Totals */}
        <div className="py-2 space-y-1">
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
                <>
                  {sale.customerBalanceAfter !== null && (
                    <Row label="Balance Due" value={rs(sale.customerBalanceAfter)} strong />
                  )}
                  {sale.dueDate && <Row label="Pay By" value={formatDueDate(sale.dueDate)} strong />}
                </>
              ) : (
                <Row label="Total Paid" value={rs(sale.total)} />
              )}
            </div>
          )}
        </div>

        <Rule />

        {/* Footer: earlier lines in italics, the last line bold (e.g. "Thank you and come again") */}
        {footerLines.length > 0 && (
          <div className="text-center pt-2 space-y-1 text-[14px]">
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
  return <div className="border-b border-dashed border-black" />;
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? 'text-[17px] font-bold' : 'text-[14px]'}`}>
      <span className="text-right flex-1">{label}</span>
      <span className="w-[32mm] shrink-0 text-right whitespace-nowrap">{value}</span>
    </div>
  );
}
