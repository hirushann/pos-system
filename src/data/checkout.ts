import { DEFAULT_SHOP } from '@/src/lib/shop-defaults';
import { db } from '@/src/db';
import {
  products,
  brands,
  productFitments,
  productPartNumbers,
  settings,
  vehicleMakes,
  vehicleModels,
} from '@/src/db/schema';
import { eq, sql, and, asc, desc, inArray, or } from 'drizzle-orm';
import { counterpartsOf, indexByPartNumber, partKeys } from '@/src/lib/genuine';

export interface CheckoutPartItem {
  id: number;
  sku: string;
  name: string;
  partNumber: string;
  brandName: string | null;
  binLocation: string | null;
  unit: string;
  price: string;
  /** Own garage / wholesale prices (null = retail less the shop's default %). */
  garagePrice: string | null;
  wholesalePrice: string | null;
  stockQty: number;
  alternateNumbers: string[];
  /** Genuine (original manufacturer) part. */
  isGenuine: boolean;
  /** Cost price, sent to the owner only (left out for cashiers). */
  costPrice?: string;
  /** The other kind of the same part (shares a part number), best first. */
  counterparts?: CheckoutPartItem[];
}

/** Removes cost prices, so a cashier's browser never receives them. */
function dropCost(items: CheckoutPartItem[]): void {
  for (const item of items) {
    delete item.costPrice;
    if (item.counterparts) dropCost(item.counterparts);
  }
}

export interface VehicleMakeOption {
  id: number;
  name: string;
  models: Array<{
    id: number;
    name: string;
  }>;
}

export interface CheckoutInitialData {
  settings: {
    shopName: string;
    address: string | null;
    phone: string | null;
    cashierMaxDiscountPct: string;
    receiptFooter: string | null;
    garageDiscountPct: string;
    wholesaleDiscountPct: string;
  };
  vehicleMakes: VehicleMakeOption[];
  initialProducts: CheckoutPartItem[];
}

/**
 * Loads shop settings, vehicle makes/models for fitment filtering,
 * and the first 20 active products for the checkout terminal.
 */
export async function getCheckoutInitialData(opts: { withCost?: boolean } = {}): Promise<CheckoutInitialData> {
  // 1. Fetch store settings
  const [storeSettings] = await db
    .select({
      shopName: settings.shopName,
      address: settings.address,
      phone: settings.phone,
      cashierMaxDiscountPct: settings.cashierMaxDiscountPct,
      receiptFooter: settings.receiptFooter,
      garageDiscountPct: settings.garageDiscountPct,
      wholesaleDiscountPct: settings.wholesaleDiscountPct,
    })
    .from(settings)
    .where(eq(settings.id, 1));

  // 2. Fetch vehicle makes and models
  const makes = await db
    .select({
      id: vehicleMakes.id,
      name: vehicleMakes.name,
    })
    .from(vehicleMakes)
    .orderBy(asc(vehicleMakes.name));

  const models = await db
    .select({
      id: vehicleModels.id,
      makeId: vehicleModels.makeId,
      name: vehicleModels.name,
    })
    .from(vehicleModels)
    .orderBy(asc(vehicleModels.name));

  const makeOptions: VehicleMakeOption[] = makes.map((m) => ({
    id: m.id,
    name: m.name,
    models: models
      .filter((mod) => mod.makeId === m.id)
      .map((mod) => ({ id: mod.id, name: mod.name })),
  }));

  // 3. Initial top 20 active products
  const initialProducts = await searchCheckoutParts({ limit: 20 }, opts);

  return {
    settings: storeSettings ?? {
      shopName: DEFAULT_SHOP.shopName,
      address: DEFAULT_SHOP.address,
      phone: DEFAULT_SHOP.phone,
      cashierMaxDiscountPct: DEFAULT_SHOP.cashierMaxDiscountPct,
      receiptFooter: DEFAULT_SHOP.receiptFooter,
      garageDiscountPct: '0.00',
      wholesaleDiscountPct: '0.00',
    },
    vehicleMakes: makeOptions,
    initialProducts,
  };
}

export interface SearchCheckoutPartsParams {
  query?: string;
  makeId?: number;
  modelId?: number;
  year?: number;
  limit?: number;
}

/**
 * Searches active products for the POS terminal by part number, alternate numbers,
 * SKU, name, brand or rack/bin location, optionally narrowed by vehicle make, model,
 * and year fitments.
 */
export async function searchCheckoutParts(
  params: SearchCheckoutPartsParams,
  opts: { withCost?: boolean } = {},
): Promise<CheckoutPartItem[]> {
  const limit = Math.max(1, Math.min(params.limit || 20, 50));
  const conditions = [eq(products.isActive, true)];

  const rawQuery = params.query?.trim();

  // Search filter across part number, SKU, name, brand, rack/bin, or alternate numbers
  if (rawQuery && rawQuery.length > 0) {
    const pattern = `%${rawQuery.toLowerCase()}%`;
    conditions.push(
      sql`(${products.name} LIKE ${pattern} OR ${products.sku} LIKE ${pattern} OR ${products.partNumber} LIKE ${pattern} OR ${brands.name} LIKE ${pattern} OR ${products.binLocation} LIKE ${pattern} OR EXISTS (
        SELECT 1 FROM ${productPartNumbers}
        WHERE ${productPartNumbers.productId} = ${products.id}
        AND ${productPartNumbers.partNumber} LIKE ${pattern}
      ))`,
    );
  }

  // Vehicle fitment filters
  if (params.modelId && params.modelId > 0) {
    if (params.year && params.year > 0) {
      const year = params.year;
      conditions.push(
        sql`EXISTS (
          SELECT 1 FROM ${productFitments}
          WHERE ${productFitments.productId} = ${products.id}
          AND ${productFitments.vehicleModelId} = ${params.modelId}
          AND (${productFitments.yearFrom} IS NULL OR ${productFitments.yearFrom} <= ${year})
          AND (${productFitments.yearTo} IS NULL OR ${productFitments.yearTo} >= ${year})
        )`,
      );
    } else {
      conditions.push(
        sql`EXISTS (
          SELECT 1 FROM ${productFitments}
          WHERE ${productFitments.productId} = ${products.id}
          AND ${productFitments.vehicleModelId} = ${params.modelId}
        )`,
      );
    }
  } else if (params.makeId && params.makeId > 0) {
    conditions.push(
      sql`EXISTS (
        SELECT 1 FROM ${productFitments}
        JOIN ${vehicleModels} ON ${productFitments.vehicleModelId} = ${vehicleModels.id}
        WHERE ${productFitments.productId} = ${products.id}
        AND ${vehicleModels.makeId} = ${params.makeId}
      )`,
    );
  }

  const whereClause = and(...conditions);

  // If there's an exact search query, score exact part number / SKU matches first
  const orderClause = rawQuery && rawQuery.length > 0
    ? [
        sql`CASE 
          WHEN lower(${products.partNumber}) = lower(${rawQuery}) THEN 1
          WHEN lower(${products.sku}) = lower(${rawQuery}) THEN 2
          WHEN lower(${products.partNumber}) LIKE lower(${rawQuery + '%'}) THEN 3
          WHEN lower(${products.name}) LIKE lower(${rawQuery + '%'}) THEN 4
          ELSE 5
        END ASC`,
        desc(products.stockQty),
        asc(products.name),
      ]
    : [desc(products.stockQty), asc(products.name)];

  const rows = await db
    .select({
      id: products.id,
      sku: products.sku,
      name: products.name,
      partNumber: products.partNumber,
      brandName: brands.name,
      binLocation: products.binLocation,
      unit: products.unit,
      price: products.price,
      garagePrice: products.garagePrice,
      wholesalePrice: products.wholesalePrice,
      stockQty: products.stockQty,
      isGenuine: products.isGenuine,
      costPrice: products.costPrice,
    })
    .from(products)
    .leftJoin(brands, eq(products.brandId, brands.id))
    .where(whereClause)
    .orderBy(...orderClause)
    .limit(limit);

  if (rows.length === 0) {
    return [];
  }

  const altMap = await alternateNumbersOf(rows.map((r) => r.id));
  const results: CheckoutPartItem[] = rows.map((r) => ({ ...r, alternateNumbers: altMap.get(r.id) || [] }));
  await attachCounterparts(results);
  if (!opts.withCost) dropCost(results);
  return results;
}

async function alternateNumbersOf(productIds: number[]): Promise<Map<number, string[]>> {
  const altMap = new Map<number, string[]>();
  if (productIds.length === 0) return altMap;
  const altRows = await db
    .select({ productId: productPartNumbers.productId, partNumber: productPartNumbers.partNumber })
    .from(productPartNumbers)
    .where(inArray(productPartNumbers.productId, productIds));
  for (const alt of altRows) {
    const list = altMap.get(alt.productId) || [];
    list.push(alt.partNumber);
    altMap.set(alt.productId, list);
  }
  return altMap;
}

/** The other kind of one part (genuine vs non-genuine), best first. */
export async function findCounterparts(item: CheckoutPartItem): Promise<CheckoutPartItem[]> {
  const copy = { ...item, counterparts: undefined };
  await attachCounterparts([copy]);
  const found = copy.counterparts ?? [];
  dropCost(found);
  return found;
}

/**
 * Adds to each result the other kind of the same part (genuine vs non-genuine): active
 * products that share a part number with it. Matching is in src/lib/genuine.ts, the same
 * code the offline till uses.
 */
async function attachCounterparts(results: CheckoutPartItem[]): Promise<void> {
  const keys = [...new Set(results.flatMap((r) => partKeys(r)))];
  if (keys.length === 0) return;
  // The column collation ignores case, so the lower-case keys match any spelling
  const candidates = await db
    .select({
      id: products.id,
      sku: products.sku,
      name: products.name,
      partNumber: products.partNumber,
      brandName: brands.name,
      binLocation: products.binLocation,
      unit: products.unit,
      price: products.price,
      garagePrice: products.garagePrice,
      wholesalePrice: products.wholesalePrice,
      stockQty: products.stockQty,
      isGenuine: products.isGenuine,
      costPrice: products.costPrice,
    })
    .from(products)
    .leftJoin(brands, eq(products.brandId, brands.id))
    .where(
      and(
        eq(products.isActive, true),
        or(
          inArray(products.partNumber, keys),
          inArray(
            products.id,
            db
              .select({ id: productPartNumbers.productId })
              .from(productPartNumbers)
              .where(inArray(productPartNumbers.partNumber, keys)),
          ),
        ),
      ),
    );
  if (candidates.length === 0) return;
  const altMap = await alternateNumbersOf(candidates.map((c) => c.id));
  const index = indexByPartNumber(
    candidates.map((c) => ({ ...c, alternateNumbers: altMap.get(c.id) || [] }) as CheckoutPartItem),
  );
  for (const r of results) {
    const found = counterpartsOf(r, index);
    if (found.length > 0) r.counterparts = found;
  }
}
