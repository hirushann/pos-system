import { afterEach, describe, expect, it, vi } from 'vitest';
import { printBillDirect } from '@/src/lib/print-bill';
import { DEFAULT_INVOICE_TEMPLATE } from '@/src/lib/invoice-template';
import type { ReceiptData } from '@/src/lib/sales-ops';

const bill: ReceiptData = {
  sale: {
    id: 1, receiptNumber: '42', createdAt: new Date('2026-12-18T10:05:00+05:30'), status: 'completed',
    subtotal: '20.00', discount: '0.00', total: '20.00', amountTendered: null, changeGiven: null,
    paymentMethod: 'cash', chequeNumber: null, customerName: null, customerPhone: null, vehicleNo: null,
    priceLevel: 'retail', customerBalanceAfter: null,
  },
  cashierName: 'A',
  items: [{ id: 1, productName: 'HORN CLIP', partNumber: 'SM284', quantity: 1, unit: 'pcs', unitPrice: '20.00', lineTotal: '20.00' }],
  shop: { shopName: 'Shop', address: null, phone: null, receiptFooter: null },
};
const template = { ...DEFAULT_INVOICE_TEMPLATE, paperSize: 'thermal80' as const };

const health = (thermal: string) =>
  new Response(JSON.stringify({ ok: true, version: 2, platform: 'win32', printers: { thermal, invoice: '' }, thermalOptions: { cols: 42, cut: true, openDrawer: false } }));

afterEach(() => vi.unstubAllGlobals());

describe('printBillDirect', () => {
  it('prints on the thermal printer with that computer\'s options', async () => {
    const calls: { url: string; body?: unknown }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body });
      return url.endsWith('/health') ? health('XP-80C') : new Response('{"ok":true}');
    }));
    expect(await printBillDirect(bill, template)).toEqual({ kind: 'printed', printer: 'XP-80C' });
    expect(calls[1].url).toMatch(/\/print\?to=thermal$/);
    const bytes = calls[1].body as Uint8Array;
    expect([bytes[0], bytes[1]]).toEqual([0x1b, 0x40]);
    // built at 42 characters per line
    const text = Buffer.from(bytes).toString('latin1');
    expect(text).toContain('-'.repeat(42));
    expect(text).not.toContain('-'.repeat(43));
  });

  it('says unavailable when no agent runs, so the browser prints', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await printBillDirect(bill, template)).toEqual({ kind: 'unavailable' });
  });

  it('says unavailable when no thermal printer is chosen', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => health('')));
    expect(await printBillDirect(bill, template)).toEqual({ kind: 'unavailable' });
  });

  it('reports the printer error so the browser can print instead', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.endsWith('/health') ? health('XP-80C') : new Response('{"ok":false,"error":"Cannot open printer"}', { status: 500 })));
    expect(await printBillDirect(bill, template)).toEqual({ kind: 'failed', error: 'Cannot open printer' });
  });
});
