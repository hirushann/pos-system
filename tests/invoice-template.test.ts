import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INVOICE_TEMPLATE,
  PAPER_SIZES,
  headerLinesOf,
  invoiceTemplateSchema,
  parseInvoiceTemplate,
} from '@/src/lib/invoice-template';
import { paginateItems } from '@/src/lib/invoice-pagination';

const items = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: i + 1, productName: `Brake Pad ${i + 1}`, partNumber: `P-${i + 1}` }));

describe('invoice template', () => {
  it('falls back to the fan-fold defaults when nothing was saved', () => {
    expect(parseInvoiceTemplate(null)).toEqual(DEFAULT_INVOICE_TEMPLATE);
    expect(parseInvoiceTemplate('not json')).toEqual(DEFAULT_INVOICE_TEMPLATE);
  });

  it('keeps valid saved fields and repairs bad or missing ones', () => {
    expect(parseInvoiceTemplate({ paperSize: 'a4', showLogo: false, showCashier: 'yes', extra: 1 })).toEqual({
      ...DEFAULT_INVOICE_TEMPLATE,
      paperSize: 'a4',
      showLogo: false,
    });
    expect(parseInvoiceTemplate({ paperSize: 'letter' }).paperSize).toBe('thermal80');
  });

  it('refuses more than 3 header lines when saving', () => {
    const base = { ...DEFAULT_INVOICE_TEMPLATE };
    expect(invoiceTemplateSchema.safeParse({ ...base, headerLines: 'a\nb\nc' }).success).toBe(true);
    expect(invoiceTemplateSchema.safeParse({ ...base, headerLines: 'a\nb\nc\nd' }).success).toBe(false);
    expect(invoiceTemplateSchema.safeParse({ ...base, paperSize: 'letter' }).success).toBe(false);
  });

  it('drops blank header lines', () => {
    expect(headerLinesOf({ ...DEFAULT_INVOICE_TEMPLATE, headerLines: ' VAT 1 \n\n Tel 2' })).toEqual(['VAT 1', 'Tel 2']);
  });

  it('fits more items on an A4 page than on a fan-fold form', () => {
    expect(paginateItems(items(20), 0, PAPER_SIZES.a4.form)).toHaveLength(1);
    expect(paginateItems(items(20), 0, PAPER_SIZES.fanfold.form)).toHaveLength(3);
    expect(paginateItems(items(60), 0, PAPER_SIZES.a4.form).map((f) => f.length)).toEqual([28, 28, 4]);
  });

  it('gives up item space to extra header lines', () => {
    // fan-fold: 8 lines; 3 header lines leave room for 5 items per form
    expect(paginateItems(items(7), 3, PAPER_SIZES.fanfold.form).map((f) => f.length)).toEqual([5, 2]);
  });
});
