import { cache } from 'react';
import { eq } from 'drizzle-orm';
import { connection } from 'next/server';
import { db } from '@/src/db';
import { settings } from '@/src/db/schema';
import { DEFAULT_SHOP } from '@/src/lib/shop-defaults';
import { parseInvoiceTemplate, type InvoiceTemplate } from '@/src/lib/invoice-template';

export interface ShopProfile {
  shopName: string;
  address: string | null;
  phone: string | null;
  receiptFooter: string | null;
}

/** Shop name, address, phone and footer for printed documents (any signed-in role). */
export const getShopProfile = cache(async (): Promise<ShopProfile> => {
  await connection(); // read at request time, never baked into a build
  const [row] = await db
    .select({
      shopName: settings.shopName,
      address: settings.address,
      phone: settings.phone,
      receiptFooter: settings.receiptFooter,
    })
    .from(settings)
    .where(eq(settings.id, 1));

  return (
    row ?? {
      shopName: DEFAULT_SHOP.shopName,
      address: DEFAULT_SHOP.address,
      phone: DEFAULT_SHOP.phone,
      receiptFooter: DEFAULT_SHOP.receiptFooter,
    }
  );
});

export interface StoredLogo {
  bytes: Buffer;
  type: string;
  updatedAt: Date;
}

/** The uploaded company logo, or null when the built-in logo should be used. */
export async function getStoredLogo(): Promise<StoredLogo | null> {
  const [row] = await db
    .select({ bytes: settings.logo, type: settings.logoType, updatedAt: settings.updatedAt })
    .from(settings)
    .where(eq(settings.id, 1));

  if (!row?.bytes || !row.type) return null;
  return { bytes: row.bytes, type: row.type, updatedAt: row.updatedAt };
}

/** The invoice paper size and print options from Settings (defaults when never saved). */
export const getInvoiceTemplate = cache(async (): Promise<InvoiceTemplate> => {
  const [row] = await db
    .select({ invoiceTemplate: settings.invoiceTemplate })
    .from(settings)
    .where(eq(settings.id, 1));
  return parseInvoiceTemplate(row?.invoiceTemplate);
});
