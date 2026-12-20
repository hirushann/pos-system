/*
 * The checkout part search run on the till's local copy. It mirrors searchCheckoutParts in
 * src/data/checkout.ts (same fields, same filters, same ranking) so offline results match.
 */
import type { SnapshotProduct, SnapshotVehicleMake } from './types';
import { looksLikePhone, phoneKey } from '@/src/lib/phone';
import { counterpartsOf, indexByPartNumber } from '@/src/lib/genuine';

export interface LocalSearchParams {
  query?: string;
  makeId?: number;
  modelId?: number;
  year?: number;
  limit?: number;
}

const has = (value: string | null | undefined, needle: string) =>
  value !== null && value !== undefined && value.toLowerCase().includes(needle);

/** Same order as the server: exact part # 1, exact SKU 2, part # prefix 3, name prefix 4, else 5. */
function rank(p: SnapshotProduct, q: string): number {
  const part = p.partNumber.toLowerCase();
  if (part === q) return 1;
  if (p.sku.toLowerCase() === q) return 2;
  if (part.startsWith(q)) return 3;
  if (p.name.toLowerCase().startsWith(q)) return 4;
  return 5;
}

function fitsVehicle(
  p: SnapshotProduct,
  params: LocalSearchParams,
  modelMake: Map<number, number>,
): boolean {
  if (params.modelId && params.modelId > 0) {
    return p.fitments.some(
      (f) =>
        f.modelId === params.modelId &&
        (!params.year ||
          params.year <= 0 ||
          ((f.yearFrom === null || f.yearFrom <= params.year) && (f.yearTo === null || f.yearTo >= params.year))),
    );
  }
  if (params.makeId && params.makeId > 0) {
    return p.fitments.some((f) => modelMake.get(f.modelId) === params.makeId);
  }
  return true;
}

export function searchLocalParts(
  productsList: SnapshotProduct[],
  makes: SnapshotVehicleMake[],
  params: LocalSearchParams,
): SnapshotProduct[] {
  const limit = Math.max(1, Math.min(params.limit || 20, 50));
  const q = params.query?.trim().toLowerCase() ?? '';
  const modelMake = new Map<number, number>();
  for (const m of makes) for (const mod of m.models) modelMake.set(mod.id, m.id);

  const matches = productsList.filter(
    (p) =>
      (q === '' ||
        has(p.name, q) ||
        has(p.sku, q) ||
        has(p.partNumber, q) ||
        has(p.brandName, q) ||
        has(p.binLocation, q) ||
        p.alternateNumbers.some((a) => has(a, q))) &&
      fitsVehicle(p, params, modelMake),
  );

  matches.sort((a, b) => {
    if (q !== '') {
      const r = rank(a, q) - rank(b, q);
      if (r !== 0) return r;
    }
    if (a.stockQty !== b.stockQty) return b.stockQty - a.stockQty;
    const an = a.name.toLowerCase();
    const bn = b.name.toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : 0;
  });

  // The other kind of the same part (genuine vs non-genuine), as the server search adds it
  const results = matches.slice(0, limit);
  const index = indexByPartNumber(productsList);
  return results.map((p) => {
    const found = counterpartsOf(p, index);
    return found.length > 0 ? { ...p, counterparts: found } : p;
  });
}

/** Exact barcode match on the local copy (case-insensitive, like the database). */
export function lookupLocalBarcode(productsList: SnapshotProduct[], rawCode: string): SnapshotProduct | null {
  const code = rawCode.trim().toLowerCase();
  if (!code) return null;
  return productsList.find((p) => p.barcodes.some((b) => b.toLowerCase() === code)) ?? null;
}

/** Registered customers on the local copy, like the checkout customer search (name or phone, 8 max). */
export function searchLocalCustomers<T extends { name: string; phone: string | null }>(list: T[], rawQuery: string, limit = 8): T[] {
  const q = rawQuery.trim().toLowerCase();
  const key = looksLikePhone(q) ? phoneKey(q) : null;
  const hits = q
    ? list.filter((c) => c.name.toLowerCase().includes(q) || has(c.phone, q) || (key !== null && phoneKey(c.phone).includes(key)))
    : list;
  return [...hits].sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
}
