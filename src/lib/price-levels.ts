// No database imports here: the checkout screen uses this too, so its prices match the server's.
import Decimal from 'decimal.js';

export const PRICE_LEVELS = ['retail', 'garage', 'wholesale'] as const;
export type PriceLevel = (typeof PRICE_LEVELS)[number];

export const PRICE_LEVEL_LABELS: Record<PriceLevel, string> = {
  retail: 'Retail',
  garage: 'Garage',
  wholesale: 'Wholesale',
};

export interface LevelDefaults {
  garageDiscountPct: string;
  wholesaleDiscountPct: string;
}

export interface LevelPrices {
  price: string;
  garagePrice: string | null;
  wholesalePrice: string | null;
}

/**
 * Unit price for a price level: the product's own price for that level if it has one,
 * otherwise retail less the shop's default % for the level (rounded to cents).
 */
export function priceForLevel(p: LevelPrices, level: PriceLevel, defaults: LevelDefaults): string {
  if (level === 'retail') return new Decimal(p.price).toFixed(2);
  const own = level === 'garage' ? p.garagePrice : p.wholesalePrice;
  if (own !== null && own !== undefined && own !== '') return new Decimal(own).toFixed(2);
  const pct = new Decimal(level === 'garage' ? defaults.garageDiscountPct : defaults.wholesaleDiscountPct);
  return new Decimal(p.price)
    .times(new Decimal(100).minus(pct))
    .dividedBy(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toFixed(2);
}

export function isPriceLevel(v: unknown): v is PriceLevel {
  return typeof v === 'string' && (PRICE_LEVELS as readonly string[]).includes(v);
}
