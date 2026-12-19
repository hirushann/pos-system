import { formatAmount } from '@/src/lib/money';
import { toAscii, wrapText } from '@/src/lib/escp-invoice';
import { billUnitLabel } from '@/src/lib/unit';
import { PRICE_LEVEL_LABELS } from '@/src/lib/price-levels';
import { DEFAULT_INVOICE_TEMPLATE, headerLinesOf, type InvoiceTemplate } from '@/src/lib/invoice-template';
import type { ReceiptData } from '@/src/lib/sales-ops';

/*
 * The 80 mm bill as ESC/POS: plain text plus thermal-printer commands, sent to the printer
 * by the print agent with no print dialog. The printer draws the text with its own font,
 * so it is sharp, fast, and never scaled or clipped the way a printed web page can be.
 * Same layout as the on-screen bill (components/checkout/receipt-view.tsx).
 *
 * No database or server imports: the offline till builds bills in the browser too.
 */

export interface EscposBillOptions {
  /** Characters per line in the printer's normal font: 48 on most 80 mm printers, 42 on some. */
  cols?: number;
  /** Cut the paper after the bill (printers with a cutter). */
  cut?: boolean;
  /** Pulse the cash drawer (connected to the printer) for cash sales. Never on reprints. */
  openDrawer?: boolean;
  /** Blank lines fed before the cut so the footer clears the cutter. */
  feedLines?: number;
}

export const ESCPOS_DEFAULTS = { cols: 48, cut: true, openDrawer: false, feedLines: 4 } as const;

export interface EscposBill {
  bytes: Uint8Array;
  /** What the printed bill looks like, for tests and on-screen checks. */
  preview: string;
}

// ESC/POS commands
const ESC = 0x1b;
const GS = 0x1d;
const INIT = [ESC, 0x40];
const ALIGN = { left: [ESC, 0x61, 0], center: [ESC, 0x61, 1], right: [ESC, 0x61, 2] };
const BOLD_ON = [ESC, 0x45, 1];
const BOLD_OFF = [ESC, 0x45, 0];
const SIZE_NORMAL = [GS, 0x21, 0x00];
const SIZE_TALL = [GS, 0x21, 0x01]; // double height, normal width: keeps the line length
const CODEPAGE_PC437 = [ESC, 0x74, 0];
const feed = (n: number) => [ESC, 0x64, Math.max(0, Math.min(255, n))];
const CUT = [GS, 0x56, 66, 0]; // feed to the cutter, then partial cut
const DRAWER_KICK = [ESC, 0x70, 0, 25, 250]; // pin 2, 50 ms on, 500 ms off

const TIMEZONE = 'Asia/Colombo';

/** "12/18/2026" in Colombo time. */
export function billDate(d: Date): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, month: '2-digit', day: '2-digit', year: 'numeric' }).format(d);
}

/** "12/18/2026 10:05" in Colombo time (24-hour). */
export function billDateTime(d: Date): string {
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return `${billDate(d)} ${time}`;
}

const PAYMENT_LABELS: Record<string, string> = { cash: 'Cash', card: 'Card', cheque: 'Cheque', credit: 'Credit' };
const rs = (v: string) => `Rs ${formatAmount(v)}`;

type Align = keyof typeof ALIGN;
interface Line {
  text: string;
  align?: Align;
  bold?: boolean;
  tall?: boolean;
}

/** Builds the 80 mm bill for one sale as ESC/POS bytes. */
export function buildEscposBill(
  data: ReceiptData,
  template: InvoiceTemplate = DEFAULT_INVOICE_TEMPLATE,
  options: EscposBillOptions = {},
  flags: { isReprint?: boolean } = {},
): EscposBill {
  const opts = { ...ESCPOS_DEFAULTS, ...options };
  const W = opts.cols;
  const { sale, items, shop, cashierName } = data;
  const createdAt = new Date(sale.createdAt);
  const method = sale.paymentMethod.toLowerCase();
  const isCredit = method === 'credit';
  const lines: Line[] = [];

  const add = (text: string, l: Omit<Line, 'text'> = {}) => lines.push({ text: toAscii(text), ...l });
  const centered = (text: string, l: Omit<Line, 'text' | 'align'> = {}) =>
    wrapText(toAscii(text), W).forEach((t) => add(t, { ...l, align: 'center' }));
  const rule = (ch = '-') => add(ch.repeat(W));
  const leftRight = (left: string, right: string, l: Omit<Line, 'text'> = {}) => {
    const r = toAscii(right);
    const room = Math.max(1, W - r.length - 1);
    const leftLines = wrapText(toAscii(left), room);
    leftLines.forEach((t, i) => add(i === leftLines.length - 1 ? t.padEnd(W - r.length) + r : t, l));
  };
  // Totals block: labels right-aligned in the left part, values right-aligned at the edge
  const VALUE_W = 18;
  const total = (label: string, value: string, l: Omit<Line, 'text'> = {}) =>
    add(toAscii(label).padStart(W - VALUE_W).slice(-(W - VALUE_W)) + toAscii(value).padStart(VALUE_W), l);

  if (sale.status === 'voided') {
    add('*** VOIDED ***', { align: 'center', bold: true, tall: true });
    add('');
  } else if (flags.isReprint) {
    add('** REPRINT **', { align: 'center', bold: true });
    add('');
  }

  // Shop header
  wrapText(toAscii(shop.shopName.toUpperCase()), W).forEach((t) => add(t, { align: 'center', bold: true, tall: true }));
  add('');
  for (const part of (shop.address ?? '').split('\n')) if (part.trim()) centered(part.trim());
  if (shop.phone) centered(shop.phone);
  for (const h of headerLinesOf(template)) centered(h);
  rule();

  // Invoice details
  leftRight('Invoice No.', sale.receiptNumber, { bold: true });
  leftRight('Date', billDateTime(createdAt));
  if (template.showCustomer) {
    add('Customer', { bold: true });
    add(sale.customerName || 'Walk-In Customer');
    add(`Mobile: ${sale.customerPhone ?? ''}`);
    if (sale.vehicleNo) add(`Vehicle No: ${sale.vehicleNo.toUpperCase()}`);
  }
  if (sale.priceLevel && sale.priceLevel !== 'retail') add(`Price: ${PRICE_LEVEL_LABELS[sale.priceLevel]}`);
  if (template.showCashier) add(`Cashier: ${cashierName}`);
  add('');

  // Items: the product on its own line(s), then quantity / unit price / subtotal under it
  const COL = Math.floor(W / 4);
  const PRODUCT_W = W - COL * 3;
  add('# Product'.padEnd(PRODUCT_W) + 'Quantity'.padStart(COL) + 'Unit Price'.padStart(COL) + 'Subtotal'.padStart(COL), {
    bold: true,
  });
  rule('.');
  items.forEach((item, i) => {
    const name = `${i + 1} ${item.partNumber ? `${item.partNumber}-` : ''}${item.productName}`;
    wrapText(toAscii(name), W).forEach((t) => add(t));
    const qty = `${item.quantity.toFixed(2)} ${billUnitLabel(item.unit)}`;
    add(
      ''.padEnd(PRODUCT_W) +
        toAscii(qty).padStart(COL) +
        formatAmount(item.unitPrice).padStart(COL) +
        formatAmount(item.lineTotal).padStart(COL),
    );
  });
  rule();

  // Totals
  total('Subtotal:', rs(sale.subtotal), { bold: true });
  if (Number(sale.discount) > 0) total('Discount', `(-) ${rs(sale.discount)}`);
  total('Total:', rs(sale.total), { bold: true, tall: true });

  if (template.showPayment) {
    total(`${PAYMENT_LABELS[method] ?? sale.paymentMethod} (${billDate(createdAt)})`, rs(sale.total));
    if (method === 'cheque' && sale.chequeNumber) total('Cheque No.', sale.chequeNumber);
    if (sale.amountTendered && Number(sale.changeGiven ?? 0) > 0) {
      total('Cash Tendered', rs(sale.amountTendered));
      total('Change', rs(sale.changeGiven ?? '0'));
    }
    if (isCredit) {
      if (sale.customerBalanceAfter !== null) total('Balance Due', rs(sale.customerBalanceAfter), { bold: true });
    } else {
      total('Total Paid', rs(sale.total));
    }
  }
  rule();

  // Footer: the last line bold (thermal printers have no italics)
  const footer = (shop.receiptFooter ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  footer.forEach((f, i) => centered(f, { bold: i === footer.length - 1 }));

  // Bytes
  const out: number[] = [...INIT, ...CODEPAGE_PC437];
  if (opts.openDrawer && method === 'cash' && !flags.isReprint && sale.status !== 'voided') out.push(...DRAWER_KICK);
  for (const line of lines) {
    out.push(...ALIGN[line.align ?? 'left']);
    out.push(...(line.bold ? BOLD_ON : BOLD_OFF));
    out.push(...(line.tall ? SIZE_TALL : SIZE_NORMAL));
    for (let i = 0; i < line.text.length; i++) out.push(line.text.charCodeAt(i));
    out.push(0x0a);
  }
  out.push(...SIZE_NORMAL, ...BOLD_OFF, ...ALIGN.left, ...feed(opts.feedLines));
  if (opts.cut) out.push(...CUT);

  const preview = lines
    .map((l) => {
      if (l.align === 'center') {
        const pad = Math.max(0, Math.floor((W - l.text.length) / 2));
        return (' '.repeat(pad) + l.text).trimEnd();
      }
      return l.text.trimEnd();
    })
    .join('\n');

  return { bytes: Uint8Array.from(out), preview };
}
