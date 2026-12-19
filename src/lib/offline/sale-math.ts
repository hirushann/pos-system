/*
 * Offline bill numbers and the sale arithmetic a till does with no internet. Mirrors the
 * rules in executeCompleteSale (cashier discount cap, cash tendered, cheque number, credit
 * limit) except that stock is not checked: offline bills may sell past the till's copy.
 */
import Decimal from 'decimal.js';
import { priceForLevel, type LevelDefaults, type PriceLevel } from '@/src/lib/price-levels';
import type { DiscountType, OfflineSaleItem, PaymentMethod, SnapshotCustomer, SnapshotProduct } from './types';

export const OFFLINE_RECEIPT_PATTERN = /^(T\d+)-(\d{6})$/;

/** "T1-000123". */
export function formatOfflineReceipt(tillCode: string, seq: number): string {
  return `${tillCode}-${String(seq).padStart(6, '0')}`;
}

/** The next number to use: past both this browser's last number and the server's. */
export function nextOfflineSeq(localLast: number, serverLast: number): number {
  return Math.max(localLast || 0, serverLast || 0) + 1;
}

/** What a bill line needs to know about the part. */
export type PricedPart = Pick<SnapshotProduct, 'id' | 'name' | 'partNumber' | 'unit' | 'price' | 'garagePrice' | 'wholesalePrice'>;

export interface OfflineSaleInput {
  lines: Array<{ product: PricedPart; quantity: number }>;
  priceLevel: PriceLevel;
  levelDefaults: LevelDefaults;
  discountType: DiscountType;
  discountValue: string;
  role: 'owner' | 'cashier';
  cashierMaxDiscountPct: string;
  payment: {
    method: PaymentMethod;
    amountTendered?: string;
    chequeNumber?: string;
  };
  /** Credit sales: the customer, with `balance` already including this till's unsynced credit bills. */
  customer: SnapshotCustomer | null;
}

export type OfflineSaleMath =
  | {
      ok: true;
      items: OfflineSaleItem[];
      subtotal: string;
      discount: string;
      total: string;
      amountTendered: string | null;
      changeGiven: string | null;
      customerBalanceAfter: string | null;
    }
  | { ok: false; error: string };

export function computeOfflineSale(input: OfflineSaleInput): OfflineSaleMath {
  if (input.lines.length === 0) return { ok: false, error: 'Cart cannot be empty' };
  if (input.lines.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1)) {
    return { ok: false, error: 'Quantity must be at least 1' };
  }

  let subtotal = new Decimal(0);
  const items: OfflineSaleItem[] = input.lines.map(({ product, quantity }) => {
    const unit = new Decimal(priceForLevel(product, input.priceLevel, input.levelDefaults));
    const line = unit.times(quantity);
    subtotal = subtotal.plus(line);
    return {
      productId: product.id,
      productName: product.name,
      partNumber: product.partNumber,
      unit: product.unit,
      quantity,
      unitPrice: unit.toFixed(2),
      lineTotal: line.toFixed(2),
    };
  });

  const maxPct = new Decimal(input.cashierMaxDiscountPct || '5');
  const value = new Decimal(input.discountValue || '0');
  let discount = new Decimal(0);
  if (input.discountType === 'percent') {
    if (value.isNegative() || value.greaterThan(100)) {
      return { ok: false, error: 'Discount percentage must be between 0% and 100%.' };
    }
    if (input.role === 'cashier' && value.greaterThan(maxPct)) {
      return { ok: false, error: `Cashiers cannot give more than ${maxPct.toString()}% discount.` };
    }
    discount = subtotal.times(value).dividedBy(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  } else if (input.discountType === 'amount') {
    if (value.isNegative()) return { ok: false, error: 'Discount amount cannot be negative.' };
    if (value.greaterThan(subtotal)) return { ok: false, error: 'Discount amount cannot exceed the subtotal.' };
    if (input.role === 'cashier') {
      const cap = subtotal.times(maxPct).dividedBy(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (value.greaterThan(cap)) {
        return {
          ok: false,
          error: `Cashiers cannot give more than ${maxPct.toString()}% discount (maximum Rs. ${cap.toFixed(2)}).`,
        };
      }
    }
    discount = value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }
  if (discount.greaterThan(subtotal)) return { ok: false, error: 'Discount cannot exceed the subtotal.' };
  const total = subtotal.minus(discount);

  let amountTendered: string | null = null;
  let changeGiven: string | null = null;
  if (input.payment.method === 'cash') {
    const raw = input.payment.amountTendered?.trim();
    if (!raw) return { ok: false, error: 'Amount tendered is required for cash payment.' };
    let tendered: Decimal;
    try {
      tendered = new Decimal(raw);
    } catch {
      return { ok: false, error: 'Enter the cash given as a number.' };
    }
    if (tendered.lessThan(total)) {
      return {
        ok: false,
        error: `Amount tendered (Rs. ${tendered.toFixed(2)}) must be greater than or equal to total (Rs. ${total.toFixed(2)}).`,
      };
    }
    amountTendered = tendered.toFixed(2);
    changeGiven = tendered.minus(total).toFixed(2);
  }

  if (input.payment.method === 'cheque' && !input.payment.chequeNumber?.trim()) {
    return { ok: false, error: 'Enter the cheque number for a cheque payment.' };
  }

  let customerBalanceAfter: string | null = null;
  if (input.payment.method === 'credit') {
    const c = input.customer;
    if (!c) return { ok: false, error: 'Choose a registered customer to sell on credit.' };
    const owed = new Decimal(c.balance);
    const after = owed.plus(total);
    if (c.creditLimit !== null && after.greaterThan(c.creditLimit)) {
      const limit = new Decimal(c.creditLimit);
      const room = Decimal.max(limit.minus(owed), 0);
      return {
        ok: false,
        error: limit.isZero()
          ? `${c.name} is not allowed credit.`
          : `Over ${c.name}'s credit limit of Rs. ${limit.toFixed(2)}. As far as this till knows they owe Rs. ${owed.toFixed(2)}, so at most Rs. ${room.toFixed(2)} more can go on credit.`,
      };
    }
    customerBalanceAfter = after.toFixed(2);
  }

  return {
    ok: true,
    items,
    subtotal: subtotal.toFixed(2),
    discount: discount.toFixed(2),
    total: total.toFixed(2),
    amountTendered,
    changeGiven,
    customerBalanceAfter,
  };
}
