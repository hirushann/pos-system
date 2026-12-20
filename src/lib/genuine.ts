/*
 * Genuine vs non-genuine: the same part is often stocked twice, as the original
 * manufacturer's (genuine) part and a cheaper non-genuine one. Two products are treated as
 * the same part when they share a part number: the main number or any OEM / alternate
 * number, ignoring case and surrounding spaces. Used by the server search and by the
 * offline till's search alike, so both show the same pairs.
 */

export interface PartIdentity {
  id: number;
  name: string;
  partNumber: string;
  alternateNumbers: string[];
  isGenuine: boolean;
  stockQty: number;
}

/** How many of the other kind to show under a part. */
export const MAX_COUNTERPARTS = 3;

/** The part numbers that identify a product, normalised for matching. */
export function partKeys(p: Pick<PartIdentity, 'partNumber' | 'alternateNumbers'>): string[] {
  const keys = new Set<string>();
  for (const n of [p.partNumber, ...p.alternateNumbers]) {
    const k = n.trim().toLowerCase();
    if (k) keys.add(k);
  }
  return [...keys];
}

/** Best first: in stock first, then more stock, then by name, then id (stable everywhere). */
export function compareCounterparts(a: PartIdentity, b: PartIdentity): number {
  if (a.stockQty > 0 !== b.stockQty > 0) return a.stockQty > 0 ? -1 : 1;
  if (a.stockQty !== b.stockQty) return b.stockQty - a.stockQty;
  const an = a.name.toLowerCase();
  const bn = b.name.toLowerCase();
  if (an !== bn) return an < bn ? -1 : 1;
  return a.id - b.id;
}

/** Index of candidates by part number, built once per search. */
export function indexByPartNumber<T extends PartIdentity>(candidates: T[]): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (const c of candidates) {
    for (const k of partKeys(c)) {
      const list = index.get(k);
      if (list) list.push(c);
      else index.set(k, [c]);
    }
  }
  return index;
}

/** The other kind of the same part: genuine ones for a non-genuine part, and the reverse. */
export function counterpartsOf<T extends PartIdentity>(
  item: PartIdentity,
  index: Map<string, T[]>,
  limit = MAX_COUNTERPARTS,
): T[] {
  const found = new Map<number, T>();
  for (const k of partKeys(item)) {
    for (const c of index.get(k) ?? []) {
      if (c.id !== item.id && c.isGenuine !== item.isGenuine) found.set(c.id, c);
    }
  }
  return [...found.values()].sort(compareCounterparts).slice(0, limit);
}

/** A brand whose name says it is genuine (e.g. "Toyota Genuine") suggests a genuine part. */
export function brandSuggestsGenuine(brandName: string | null | undefined): boolean {
  return !!brandName && /\bgenuine\b|\boem\b/i.test(brandName);
}
