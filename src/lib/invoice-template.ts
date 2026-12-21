import { z } from 'zod';

/*
 * The invoice template the owner sets in Settings: paper size, what prints, and extra
 * header lines. Stored as one JSON value on the settings row.
 */

export interface PaperSize {
  label: string;
  /** null = thermal roll: printed with the receipt layout, not the form layout. */
  form: null | {
    widthMm: number;
    heightMm: number;
    padding: string;
    itemsPerForm: number;
    linesPerForm: number;
    descChars: number;
    partChars: number;
  };
}

export const PAPER_SIZES = {
  fanfold: {
    label: '9.5 × 5.5 in fan-fold (dot matrix)',
    form: { widthMm: 241.3, heightMm: 139.7, padding: '5mm 14mm 6mm', itemsPerForm: 7, linesPerForm: 8, descChars: 50, partChars: 13 },
  },
  a4: {
    label: 'A4 (portrait)',
    form: { widthMm: 210, heightMm: 297, padding: '10mm 12mm', itemsPerForm: 28, linesPerForm: 30, descChars: 44, partChars: 11 },
  },
  a5: {
    label: 'A5 (landscape)',
    form: { widthMm: 210, heightMm: 148, padding: '6mm 10mm', itemsPerForm: 8, linesPerForm: 9, descChars: 44, partChars: 11 },
  },
  thermal80: {
    label: '80 mm thermal roll',
    form: null,
  },
} as const satisfies Record<string, PaperSize>;

export type PaperSizeId = keyof typeof PAPER_SIZES;
const PAPER_SIZE_IDS = Object.keys(PAPER_SIZES) as [PaperSizeId, ...PaperSizeId[]];

export const MAX_HEADER_LINES = 3;

export const invoiceTemplateSchema = z.object({
  paperSize: z.enum(PAPER_SIZE_IDS),
  showLogo: z.boolean(),
  showCustomer: z.boolean(),
  showCashier: z.boolean(),
  showPayment: z.boolean(),
  showSignatures: z.boolean(),
  headerLines: z
    .string()
    .trim()
    .max(200, 'Header lines cannot exceed 200 characters')
    .refine((v) => v.split('\n').length <= MAX_HEADER_LINES, `Use at most ${MAX_HEADER_LINES} header lines`),
});

export type InvoiceTemplate = z.infer<typeof invoiceTemplateSchema>;

/** What a new shop prints until the owner changes it: the 80 mm thermal bill. */
export const DEFAULT_INVOICE_TEMPLATE: InvoiceTemplate = {
  paperSize: 'thermal80',
  showLogo: true,
  showCustomer: true,
  showCashier: true,
  showPayment: true,
  showSignatures: true,
  headerLines: '',
};

/** Reads a stored template, filling any missing or invalid field with its default. */
export function parseInvoiceTemplate(raw: unknown): InvoiceTemplate {
  const d = DEFAULT_INVOICE_TEMPLATE;
  const f = invoiceTemplateSchema.shape;
  return z
    .object({
      paperSize: f.paperSize.catch(d.paperSize),
      showLogo: f.showLogo.catch(d.showLogo),
      showCustomer: f.showCustomer.catch(d.showCustomer),
      showCashier: f.showCashier.catch(d.showCashier),
      showPayment: f.showPayment.catch(d.showPayment),
      showSignatures: f.showSignatures.catch(d.showSignatures),
      headerLines: f.headerLines.catch(d.headerLines),
    })
    .catch(d)
    .parse(raw ?? {});
}

/** Extra header lines, blank ones dropped. */
export const headerLinesOf = (t: InvoiceTemplate) =>
  t.headerLines.split('\n').map((l) => l.trim()).filter(Boolean);
