/*
 * Shapes shared by the server (snapshot + sync) and the offline till in the browser.
 * No database or browser imports here.
 */
import type { InvoiceTemplate } from '@/src/lib/invoice-template';
import type { PriceLevel } from '@/src/lib/price-levels';

export interface SnapshotProduct {
  id: number;
  sku: string;
  name: string;
  partNumber: string;
  brandName: string | null;
  binLocation: string | null;
  unit: string;
  price: string;
  garagePrice: string | null;
  wholesalePrice: string | null;
  stockQty: number;
  alternateNumbers: string[];
  /** Genuine (original manufacturer) part. */
  isGenuine: boolean;
  /** Filled in by the local search: the other kind of the same part. */
  counterparts?: SnapshotProduct[];
  barcodes: string[];
  /** Vehicle models this part fits, with the optional year range. */
  fitments: Array<{ modelId: number; yearFrom: number | null; yearTo: number | null }>;
}

export interface SnapshotCustomer {
  id: number;
  name: string;
  phone: string | null;
  priceLevel: PriceLevel;
  /** null = no limit; '0.00' = no credit allowed. */
  creditLimit: string | null;
  /** Days a credit bill may stay unpaid (older copies of the till data don't have it). */
  creditDays?: number;
  /** What they owed when the copy was taken. */
  balance: string;
}

export interface SnapshotVehicleMake {
  id: number;
  name: string;
  models: Array<{ id: number; name: string }>;
}

export interface SnapshotTill {
  id: number;
  code: string;
  name: string;
  /** Highest offline bill number the server has from this till. */
  lastOfflineSeq: number;
}

/** Everything the register needs to keep billing with no internet. */
export interface OfflineSnapshot {
  version: 1;
  /** ISO time the server built this copy. */
  takenAt: string;
  shop: {
    shopName: string;
    address: string | null;
    phone: string | null;
    receiptFooter: string | null;
  };
  template: InvoiceTemplate;
  settings: {
    cashierMaxDiscountPct: string;
    garageDiscountPct: string;
    wholesaleDiscountPct: string;
  };
  user: { id: string; name: string; role: 'owner' | 'cashier' };
  till: SnapshotTill | null;
  vehicleMakes: SnapshotVehicleMake[];
  products: SnapshotProduct[];
  customers: SnapshotCustomer[];
}

export type PaymentMethod = 'cash' | 'card' | 'cheque' | 'credit';
export type DiscountType = 'none' | 'amount' | 'percent';

export interface OfflineSaleItem {
  productId: number;
  productName: string;
  partNumber: string;
  unit: string;
  quantity: number;
  /** Price the customer was charged (from the till's copy). */
  unitPrice: string;
  lineTotal: string;
}

/** A bill made on a till with no internet, waiting in the outbox until it syncs. */
export interface OfflineSale {
  clientSaleId: string;
  tillId: number;
  offlineSeq: number;
  receiptNumber: string;
  /** ISO time the bill was made. */
  createdAt: string;
  cashierId: string;
  cashierName: string;
  priceLevel: PriceLevel;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  vehicleNo: string | null;
  paymentMethod: PaymentMethod;
  amountTendered: string | null;
  changeGiven: string | null;
  chequeNumber: string | null;
  chequeBank: string | null;
  chequeDate: string | null;
  discountType: DiscountType;
  discountValue: string;
  subtotal: string;
  discount: string;
  total: string;
  /** Credit sales: what the customer owed right after this bill, as the till worked it out. */
  customerBalanceAfter: string | null;
  /** Credit sales: when it should be paid by (YYYY-MM-DD). Bills queued before due dates existed have none. */
  dueDate?: string | null;
  items: OfflineSaleItem[];
}

/** One outbox row: the bill plus how its sync is going. */
export interface OutboxEntry {
  sale: OfflineSale;
  attempts: number;
  lastError: string | null;
  lastTriedAt: string | null;
}

export interface SyncResult {
  ok: boolean;
  /** The bill was already on the server (sent before); nothing was recorded twice. */
  duplicate?: boolean;
  saleId?: number;
  receiptNumber?: string;
  error?: string;
  /** Errors that will never succeed by retrying (bad data). */
  permanent?: boolean;
  /** A permanent refusal the server kept for the owner to deal with; the till may drop the bill. */
  kept?: boolean;
}
