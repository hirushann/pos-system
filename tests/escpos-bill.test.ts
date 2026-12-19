import { describe, expect, it } from 'vitest';
import { buildEscposBill } from '@/src/lib/escpos-bill';
import { DEFAULT_INVOICE_TEMPLATE } from '@/src/lib/invoice-template';
import type { ReceiptData } from '@/src/lib/sales-ops';

const data = (over: Partial<ReceiptData['sale']> = {}): ReceiptData => ({
  sale: {
    id: 1,
    receiptNumber: '4973',
    createdAt: new Date('2026-12-18T10:05:00+05:30'),
    status: 'completed',
    subtotal: '1520.00',
    discount: '100.00',
    total: '1420.00',
    amountTendered: '2000.00',
    changeGiven: '580.00',
    paymentMethod: 'cash',
    chequeNumber: null,
    customerName: null,
    customerPhone: null,
    vehicleNo: null,
    priceLevel: 'retail',
    customerBalanceAfter: null,
    ...over,
  },
  cashierName: 'Nimal',
  items: [
    { id: 1, productName: 'ALT REGULATOR TR-15 , RR204', partNumber: '26214575', quantity: 1, unit: 'pcs', unitPrice: '1500.00', lineTotal: '1500.00' },
    { id: 2, productName: 'HORN CLIP . SM284', partNumber: '', quantity: 1, unit: 'pcs', unitPrice: '20.00', lineTotal: '20.00' },
  ],
  shop: {
    shopName: 'Rajapaksha Motors',
    address: 'Aluthoya Road, Infront of the SATHOSA\nHorowpothana',
    phone: '0777 - 914670 / 070 - 5178012',
    receiptFooter: 'Return possible within four days\nThank you and come again',
  },
});

const template = { ...DEFAULT_INVOICE_TEMPLATE, paperSize: 'thermal80' as const, showCashier: false };

describe('buildEscposBill', () => {
  it('lays out the bill like the printed 80 mm bill', () => {
    const { preview } = buildEscposBill(data(), template);
    const lines = preview.split('\n');
    expect(lines.some((l) => l.trim() === 'RAJAPAKSHA MOTORS')).toBe(true);
    expect(preview).toContain('Horowpothana');
    expect(preview).toMatch(/^Invoice No\.\s+4973$/m);
    expect(preview).toMatch(/^Date\s+12\/18\/2026 10:05$/m);
    expect(preview).toContain('Walk-In Customer');
    expect(preview).toContain('1 26214575-ALT REGULATOR TR-15 , RR204');
    expect(preview).toMatch(/1\.00 Pc\(s\)\s+1,500\.00\s+1,500\.00$/m);
    expect(preview).toContain('2 HORN CLIP . SM284'); // no part number: no leading dash
    expect(preview).toMatch(/Subtotal:\s+Rs 1,520\.00$/m);
    expect(preview).toMatch(/Discount\s+\(-\) Rs 100\.00$/m);
    expect(preview).toMatch(/Total:\s+Rs 1,420\.00$/m);
    expect(preview).toMatch(/Cash \(12\/18\/2026\)\s+Rs 1,420\.00$/m);
    expect(preview).toMatch(/Total Paid\s+Rs 1,420\.00$/m);
    expect(preview).toContain('Thank you and come again');
    expect(preview).not.toContain('Cashier:');
  });

  it('never prints past the line width', () => {
    for (const cols of [42, 48]) {
      const { preview } = buildEscposBill(data({ receiptNumber: 'T1-000123' }), template, { cols });
      for (const line of preview.split('\n')) expect(line.length).toBeLessThanOrEqual(cols);
    }
  });

  it('starts with ESC @, cuts at the end, and opens the drawer only for cash sales when asked', () => {
    const cash = buildEscposBill(data(), template, { openDrawer: true }).bytes;
    expect([cash[0], cash[1]]).toEqual([0x1b, 0x40]);
    expect(Array.from(cash.slice(-4))).toEqual([0x1d, 0x56, 66, 0]);
    const hasKick = (b: Uint8Array) => Buffer.from(b).includes(Buffer.from([0x1b, 0x70, 0]));
    expect(hasKick(cash)).toBe(true);
    expect(hasKick(buildEscposBill(data(), template).bytes)).toBe(false);
    expect(hasKick(buildEscposBill(data({ paymentMethod: 'card' }), template, { openDrawer: true }).bytes)).toBe(false);
    expect(hasKick(buildEscposBill(data(), template, { openDrawer: true }, { isReprint: true }).bytes)).toBe(false);
    const noCut = buildEscposBill(data(), template, { cut: false }).bytes;
    expect(Array.from(noCut.slice(-4))).not.toEqual([0x1d, 0x56, 66, 0]);
  });

  it('shows the balance due for credit sales instead of Total Paid', () => {
    const { preview } = buildEscposBill(
      data({ paymentMethod: 'credit', customerName: 'Silva Garage', customerPhone: '0771234567', customerBalanceAfter: '15420.00', amountTendered: null, changeGiven: null, priceLevel: 'garage' }),
      template,
    );
    expect(preview).toContain('Silva Garage');
    expect(preview).toContain('Mobile: 0771234567');
    expect(preview).toContain('Price: Garage');
    expect(preview).toMatch(/Credit \(12\/18\/2026\)\s+Rs 1,420\.00$/m);
    expect(preview).toMatch(/Balance Due\s+Rs 15,420\.00$/m);
    expect(preview).not.toContain('Total Paid');
  });

  it('marks reprints and voided bills', () => {
    expect(buildEscposBill(data(), template, {}, { isReprint: true }).preview).toContain('** REPRINT **');
    expect(buildEscposBill(data({ status: 'voided' }), template).preview).toContain('*** VOIDED ***');
  });

  it('only sends printable ASCII text (Sinhala and symbols become ?)', () => {
    const { bytes } = buildEscposBill({ ...data(), shop: { ...data().shop, shopName: 'Shop – ගබඩාව' } }, template);
    // every text byte between commands is printable or a control we emit
    expect(Array.from(bytes).every((b) => b < 0x80)).toBe(true);
  });
});
