'use server';

import { DEFAULT_SHOP } from '@/src/lib/shop-defaults';
import { detectLogoType } from '@/src/lib/logo';
import {
  DEFAULT_INVOICE_TEMPLATE,
  invoiceTemplateSchema,
  parseInvoiceTemplate,
  type InvoiceTemplate,
} from '@/src/lib/invoice-template';
import { labelSizeSchema, type LabelSize } from '@/src/lib/label-size';
import { formatBillNumber, setNextBillNumber } from '@/src/lib/bill-numbers';
import { db } from '@/src/db';
import { settings } from '@/src/db/schema';
import { requireOwner } from '@/src/lib/auth-guards';
import { diffFields, logActivity } from '@/src/lib/activity-log';
import { mapDatabaseError } from '@/src/lib/db-errors';
import { eq, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

const updateSettingsSchema = z.object({
  shopName: z
    .string()
    .trim()
    .min(1, 'Shop name is required')
    .max(100, 'Shop name cannot exceed 100 characters'),
  address: z
    .string()
    .trim()
    .max(255, 'Address cannot exceed 255 characters')
    .nullable()
    .optional(),
  phone: z
    .string()
    .trim()
    .max(50, 'Phone cannot exceed 50 characters')
    .nullable()
    .optional(),
  receiptFooter: z
    .string()
    .trim()
    .max(255, 'Receipt footer cannot exceed 255 characters')
    .nullable()
    .optional(),
  cashierMaxDiscountPct: z
    .string()
    .trim()
    .regex(
      /^\d+(\.\d{1,2})?$/,
      'Discount percentage must be a valid number (e.g. 5 or 5.00)',
    )
    .refine((val) => {
      const num = parseFloat(val);
      return !isNaN(num) && num >= 0 && num <= 100;
    }, 'Cashier maximum discount percentage must be between 0% and 100%'),
  // Optional so older callers that only save the shop details keep working
  garageDiscountPct: levelPct('Garage').optional(),
  wholesaleDiscountPct: levelPct('Wholesale').optional(),
  invoiceTemplate: invoiceTemplateSchema.optional(),
});

function levelPct(label: string) {
  return z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, `${label} discount must be a number such as 10 or 7.5`)
    .refine((v) => parseFloat(v) <= 100, `${label} discount cannot be more than 100%`);
}

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

export interface SettingsData {
  shopName: string;
  address: string | null;
  phone: string | null;
  receiptFooter: string | null;
  cashierMaxDiscountPct: string;
  /** Default % off retail for garage / wholesale customers (a product's own level price wins). */
  garageDiscountPct: string;
  wholesaleDiscountPct: string;
  invoiceTemplate: InvoiceTemplate;
}

const settingsColumns = {
  shopName: settings.shopName,
  address: settings.address,
  phone: settings.phone,
  receiptFooter: settings.receiptFooter,
  cashierMaxDiscountPct: settings.cashierMaxDiscountPct,
  garageDiscountPct: settings.garageDiscountPct,
  wholesaleDiscountPct: settings.wholesaleDiscountPct,
  invoiceTemplate: settings.invoiceTemplate,
};

async function readSettingsRow(): Promise<SettingsData | null> {
  const [row] = await db.select(settingsColumns).from(settings).where(eq(settings.id, 1));
  return row ? { ...row, invoiceTemplate: parseInvoiceTemplate(row.invoiceTemplate) } : null;
}

export async function getSettingsData(): Promise<SettingsData> {
  await requireOwner();

  const row = await readSettingsRow();
  if (row) return row;

  // Ensure default settings row exists
  await db
    .insert(settings)
    .values({
      id: 1,
      shopName: DEFAULT_SHOP.shopName,
      address: DEFAULT_SHOP.address,
      phone: DEFAULT_SHOP.phone,
      receiptFooter: DEFAULT_SHOP.receiptFooter,
      cashierMaxDiscountPct: DEFAULT_SHOP.cashierMaxDiscountPct,
    })
    .onDuplicateKeyUpdate({ set: { id: sql`${settings.id}` } }); // no-op if another request inserted first

  return (
    (await readSettingsRow()) ?? {
      shopName: DEFAULT_SHOP.shopName,
      address: DEFAULT_SHOP.address,
      phone: DEFAULT_SHOP.phone,
      receiptFooter: DEFAULT_SHOP.receiptFooter,
      cashierMaxDiscountPct: DEFAULT_SHOP.cashierMaxDiscountPct,
      garageDiscountPct: '0.00',
      wholesaleDiscountPct: '0.00',
      invoiceTemplate: DEFAULT_INVOICE_TEMPLATE,
    }
  );
}

export async function updateSettings(rawInput: UpdateSettingsInput): Promise<{
  success: boolean;
  data?: SettingsData;
  error?: string;
  fieldErrors?: Record<string, string>;
  message?: string;
}> {
  const { user: me } = await requireOwner();

  const parsed = updateSettingsSchema.safeParse(rawInput);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0]?.toString() || 'form';
      fieldErrors[field] = issue.message;
    }
    return {
      success: false,
      error: parsed.error.issues[0]?.message || 'Validation failed',
      fieldErrors,
    };
  }

  const data = parsed.data;
  // Leave the stored template alone when the caller didn't send one
  const template = data.invoiceTemplate ? { invoiceTemplate: data.invoiceTemplate } : {};
  const levels = {
    ...(data.garageDiscountPct !== undefined && { garageDiscountPct: parseFloat(data.garageDiscountPct).toFixed(2) }),
    ...(data.wholesaleDiscountPct !== undefined && {
      wholesaleDiscountPct: parseFloat(data.wholesaleDiscountPct).toFixed(2),
    }),
  };

  const before = await readSettingsRow();
  try {
    await db
      .insert(settings)
      .values({
        id: 1,
        shopName: data.shopName,
        address: data.address || null,
        phone: data.phone || null,
        receiptFooter: data.receiptFooter || null,
        cashierMaxDiscountPct: parseFloat(data.cashierMaxDiscountPct).toFixed(2),
        ...template,
        ...levels,
      })
      .onDuplicateKeyUpdate({
        set: {
          shopName: data.shopName,
          address: data.address || null,
          phone: data.phone || null,
          receiptFooter: data.receiptFooter || null,
          cashierMaxDiscountPct: parseFloat(data.cashierMaxDiscountPct).toFixed(2),
          ...template,
          ...levels,
        },
      });

    const updated = (await readSettingsRow()) ?? undefined;
    const changes = diffFields(before ?? {}, updated ?? {}, {
      shopName: 'Shop name',
      address: 'Address',
      phone: 'Phone',
      receiptFooter: 'Bill footer',
      cashierMaxDiscountPct: 'Cashier max discount %',
      garageDiscountPct: 'Garage discount %',
      wholesaleDiscountPct: 'Wholesale discount %',
    });
    if (JSON.stringify(before?.invoiceTemplate ?? null) !== JSON.stringify(updated?.invoiceTemplate ?? null)) {
      changes.push({ field: 'Bill layout', from: 'previous layout', to: 'changed' });
    }
    if (changes.length > 0) {
      await logActivity(me, { action: 'settings.update', area: 'settings', summary: 'Changed shop settings', changes });
    }

    revalidatePath('/', 'layout'); // shop name is in every page's sidebar, header and title

    return {
      success: true,
      data: updated,
      message: 'Store settings updated successfully.',
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: mapDatabaseError(err, 'Failed to update store settings.'),
    };
  }
}

const MAX_LOGO_BYTES = 1024 * 1024;

type SimpleResult = { success: boolean; error?: string; message?: string };

function revalidateLogo() {
  // The logo is in the sidebar and header of every page
  revalidatePath('/', 'layout');
}

export async function uploadLogo(formData: FormData): Promise<SimpleResult> {
  const { user: me } = await requireOwner();

  const file = formData.get('logo');
  if (!(file instanceof File) || file.size === 0) {
    return { success: false, error: 'Choose an image file to upload.' };
  }
  if (file.size > MAX_LOGO_BYTES) {
    return { success: false, error: 'The logo must be 1 MB or smaller.' };
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  // PNG/JPEG only: the PDF report can't embed other formats, and SVG could carry scripts
  const type = detectLogoType(bytes);
  if (!type) {
    return { success: false, error: 'The logo must be a PNG or JPEG image.' };
  }

  try {
    await getSettingsData(); // makes sure the settings row exists
    await db.update(settings).set({ logo: bytes, logoType: type }).where(eq(settings.id, 1));
    await logActivity(me, { action: 'settings.logo_upload', area: 'settings', summary: 'Uploaded a new shop logo' });
    revalidateLogo();
    return { success: true, message: 'Company logo updated.' };
  } catch (err: unknown) {
    return { success: false, error: mapDatabaseError(err, 'Failed to save the logo.') };
  }
}

export async function removeLogo(): Promise<SimpleResult> {
  const { user: me } = await requireOwner();

  try {
    await db.update(settings).set({ logo: null, logoType: null }).where(eq(settings.id, 1));
    await logActivity(me, { action: 'settings.logo_remove', area: 'settings', summary: 'Removed the shop logo' });
    revalidateLogo();
    return { success: true, message: 'Logo removed. The default logo is shown again.' };
  } catch (err: unknown) {
    return { success: false, error: mapDatabaseError(err, 'Failed to remove the logo.') };
  }
}

/** Sets the number the next online bill gets (to carry on from the shop's old system). */
export async function saveNextBillNumber(next: number): Promise<SimpleResult> {
  const { user: me } = await requireOwner();
  try {
    const res = await setNextBillNumber(next);
    if (!res.success) return { success: false, error: res.error };
    await logActivity(me, {
      action: 'settings.bill_number',
      area: 'settings',
      summary: `Set the next bill number to ${formatBillNumber(next)}`,
      changes: [{ field: 'Next bill', from: formatBillNumber(res.previousNext ?? 1), to: formatBillNumber(next) }],
    });
    revalidatePath('/settings');
    return { success: true, message: `The next bill will be ${formatBillNumber(next)}.` };
  } catch (err: unknown) {
    return { success: false, error: mapDatabaseError(err, 'Could not save the bill number.') };
  }
}

/** Saves the roll barcode-label size used by the Labels page. */
export async function saveLabelSize(input: LabelSize): Promise<SimpleResult> {
  const { user: me } = await requireOwner();

  const parsed = labelSizeSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || 'Invalid label size' };
  }

  try {
    await getSettingsData(); // makes sure the settings row exists
    const [prev] = await db.select({ labelSize: settings.labelSize }).from(settings).where(eq(settings.id, 1));
    await db.update(settings).set({ labelSize: parsed.data }).where(eq(settings.id, 1));
    const size = (v: unknown) => {
      const l = v as { widthMm?: number; heightMm?: number } | null;
      return l?.widthMm ? `${l.widthMm} × ${l.heightMm} mm` : '(default)';
    };
    if (size(prev?.labelSize) !== size(parsed.data)) {
      await logActivity(me, {
        action: 'settings.label_size',
        area: 'settings',
        summary: 'Changed the barcode label size',
        changes: [{ field: 'Label size', from: size(prev?.labelSize), to: size(parsed.data) }],
      });
    }
    revalidatePath('/labels');
    return { success: true, message: 'Label size saved.' };
  } catch (err: unknown) {
    return { success: false, error: mapDatabaseError(err, 'Failed to save the label size.') };
  }
}
