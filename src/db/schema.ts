import { sql, defineRelations } from 'drizzle-orm';
import {
  mysqlTable,
  bigint,
  text,
  varchar,
  decimal,
  int,
  boolean,
  check,
  index,
  unique,
  uniqueIndex,
  date,
  mediumblob,
  json,
  type AnyMySqlColumn,
} from 'drizzle-orm/mysql-core';
import { ts, nowSql } from './columns';
import { user } from './auth-schema';

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------
export const categories = mysqlTable('categories', {
  id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
  name: varchar('name', { length: 255 }).notNull().unique(),
  createdAt: ts('created_at').notNull().default(nowSql),
});

// ---------------------------------------------------------------------------
// Brands (Part manufacturers, e.g. Toyota Genuine, Denso, NGK, Bosch)
// ---------------------------------------------------------------------------
export const brands = mysqlTable('brands', {
  id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
  name: varchar('name', { length: 255 }).notNull().unique(),
  createdAt: ts('created_at').notNull().default(nowSql),
});

// ---------------------------------------------------------------------------
// Vehicle Makes & Models
// ---------------------------------------------------------------------------
export const vehicleMakes = mysqlTable('vehicle_makes', {
  id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
  name: varchar('name', { length: 255 }).notNull().unique(),
  createdAt: ts('created_at').notNull().default(nowSql),
});

export const vehicleModels = mysqlTable(
  'vehicle_models',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    makeId: bigint('make_id', { mode: 'number' })
      .notNull()
      .references(() => vehicleMakes.id),
    name: varchar('name', { length: 255 }).notNull(),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    unique('vehicle_models_make_id_name_unique').on(t.makeId, t.name),
    index('vehicle_models_make_id_idx').on(t.makeId),
  ],
);

// ---------------------------------------------------------------------------
// Products (Catalog parts)
// ---------------------------------------------------------------------------
export const products = mysqlTable(
  'products',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    sku: varchar('sku', { length: 255 }).notNull().unique(),
    name: varchar('name', { length: 255 }).notNull(),
    partNumber: varchar('part_number', { length: 255 }).notNull(),
    categoryId: bigint('category_id', { mode: 'number' })
      .notNull()
      .references(() => categories.id),
    brandId: bigint('brand_id', { mode: 'number' }).references(() => brands.id),
    /** The supplier this part is usually bought from. Information only; any supplier can still be used. */
    preferredSupplierId: bigint('preferred_supplier_id', { mode: 'number' }).references(
      () => suppliers.id,
      { onDelete: 'set null' },
    ),
    description: text('description'),
    unit: varchar('unit', { length: 255 }).notNull().default('pcs'),
    binLocation: varchar('bin_location', { length: 255 }),
    costPrice: decimal('cost_price', { precision: 12, scale: 2 }).notNull().default('0'),
    price: decimal('price', { precision: 10, scale: 2 }).notNull(),
    /** Own garage / wholesale price. NULL = retail less the shop's default % for that level. */
    garagePrice: decimal('garage_price', { precision: 10, scale: 2 }),
    wholesalePrice: decimal('wholesale_price', { precision: 10, scale: 2 }),
    stockQty: int('stock_qty').notNull().default(0),
    reorderLevel: int('reorder_level').notNull().default(0),
    /** Genuine (original manufacturer) part, as opposed to non-genuine / aftermarket. */
    isGenuine: boolean('is_genuine').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: ts('created_at').notNull().default(nowSql),
    updatedAt: ts('updated_at')
      .notNull()
      .default(nowSql)
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check('products_price_check', sql`${t.price} >= 0`),
    check(
      'products_level_prices_check',
      sql`(${t.garagePrice} IS NULL OR ${t.garagePrice} >= 0) AND (${t.wholesalePrice} IS NULL OR ${t.wholesalePrice} >= 0)`,
    ),
    check('products_cost_price_check', sql`${t.costPrice} >= 0`),
    // No stock >= 0 check: bills made while the till was offline are recorded as sold even when
    // that takes stock below zero (flagged for the owner). Online sales still refuse to oversell.
    check('products_reorder_level_check', sql`${t.reorderLevel} >= 0`),
    index('products_part_number_idx').on(t.partNumber),
    index('products_name_idx').on(t.name),
    index('products_category_id_idx').on(t.categoryId),
    index('products_brand_id_idx').on(t.brandId),
    index('products_preferred_supplier_idx').on(t.preferredSupplierId),
  ],
);

// ---------------------------------------------------------------------------
// Product Fitments (Which vehicle models & years a part fits)
// ---------------------------------------------------------------------------
export const productFitments = mysqlTable(
  'product_fitments',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    productId: bigint('product_id', { mode: 'number' })
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    vehicleModelId: bigint('vehicle_model_id', { mode: 'number' })
      .notNull()
      .references(() => vehicleModels.id),
    yearFrom: int('year_from'),
    yearTo: int('year_to'),
  },
  (t) => [
    check(
      'product_fitments_year_range_check',
      sql`${t.yearFrom} IS NULL OR ${t.yearTo} IS NULL OR ${t.yearFrom} <= ${t.yearTo}`,
    ),
    unique('product_fitments_unique').on(
      t.productId,
      t.vehicleModelId,
      t.yearFrom,
      t.yearTo,
    ),
    index('product_fitments_product_id_idx').on(t.productId),
    index('product_fitments_vehicle_model_id_idx').on(t.vehicleModelId),
  ],
);

// ---------------------------------------------------------------------------
// Product Part Numbers (Alternate / OEM cross-references)
// ---------------------------------------------------------------------------
export const productPartNumbers = mysqlTable(
  'product_part_numbers',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    productId: bigint('product_id', { mode: 'number' })
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    partNumber: varchar('part_number', { length: 255 }).notNull(),
    kind: varchar('kind', { length: 255 }).notNull(),
  },
  (t) => [
    check('product_part_numbers_kind_check', sql`${t.kind} IN ('oem', 'alternate')`),
    unique('product_part_numbers_product_id_part_number_unique').on(
      t.productId,
      t.partNumber,
    ),
    index('product_part_numbers_product_id_idx').on(t.productId),
    index('product_part_numbers_part_number_idx').on(t.partNumber),
  ],
);

// ---------------------------------------------------------------------------
// Product Barcodes (Internal & Manufacturer Barcodes)
// ---------------------------------------------------------------------------
export const productBarcodes = mysqlTable(
  'product_barcodes',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    productId: bigint('product_id', { mode: 'number' })
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 255 }).notNull().unique(),
    kind: varchar('kind', { length: 255 }).notNull(),
    // MySQL has no partial indexes: this column is the product_id for internal
    // barcodes and NULL otherwise, so a UNIQUE index on it allows at most one
    // internal barcode per product (NULLs never collide).
    internalProductId: bigint('internal_product_id', { mode: 'number' }).generatedAlwaysAs(
      sql`IF(kind = 'internal', product_id, NULL)`,
      { mode: 'virtual' },
    ),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    check('product_barcodes_kind_check', sql`${t.kind} IN ('internal', 'manufacturer')`),
    // Internal = the product's SKU: a generated '20' + 8 digits, or a code kept from the shop's
    // old system. Either way plain printable characters, since it is printed as a Code 128 barcode.
    check('product_barcodes_code_check', sql`${t.kind} <> 'internal' OR ${t.code} REGEXP '^[ -~]{1,64}$'`),
    index('product_barcodes_product_id_idx').on(t.productId),
    uniqueIndex('product_barcodes_product_id_internal_idx').on(t.internalProductId),
  ],
);

// ---------------------------------------------------------------------------
// Sales (Orders / Receipts)
// ---------------------------------------------------------------------------
export const sales = mysqlTable(
  'sales',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    receiptNumber: varchar('receipt_number', { length: 255 }).notNull().unique(),
    // Set by the register once per cart, so a retried request can't record the sale twice
    clientSaleId: varchar('client_sale_id', { length: 36 }).unique(),
    cashierId: varchar('cashier_id', { length: 255 })
      .notNull()
      .references(() => user.id),
    status: varchar('status', { length: 255 }).notNull().default('completed'),
    voidedAt: ts('voided_at'),
    voidedBy: varchar('voided_by', { length: 255 }).references(() => user.id),
    voidReason: text('void_reason'),
    subtotal: decimal('subtotal', { precision: 12, scale: 2 }).notNull(),
    discount: decimal('discount', { precision: 12, scale: 2 }).notNull().default('0'),
    total: decimal('total', { precision: 12, scale: 2 }).notNull(),
    amountTendered: decimal('amount_tendered', { precision: 12, scale: 2 }),
    changeGiven: decimal('change_given', { precision: 12, scale: 2 }),
    /** cash | card | cheque | credit. (Used to be inferred from amount_tendered, which cheques also leave empty.) */
    paymentMethod: varchar('payment_method', { length: 16 }).notNull().default('cash'),
    chequeNumber: varchar('cheque_number', { length: 64 }),
    chequeBank: varchar('cheque_bank', { length: 255 }),
    chequeDate: date('cheque_date', { mode: 'string' }),
    /** pending | cleared | bounced; only set for cheque sales. */
    chequeStatus: varchar('cheque_status', { length: 16 }),
    /** Credit sales: the date the customer should have paid by (Colombo date). */
    dueDate: date('due_date', { mode: 'string' }),
    customerName: varchar('customer_name', { length: 255 }),
    customerPhone: varchar('customer_phone', { length: 255 }),
    vehicleNo: varchar('vehicle_no', { length: 255 }),
    /** Registered customer, if one was picked. Required for credit sales. */
    customerId: bigint('customer_id', { mode: 'number' }).references((): AnyMySqlColumn => customers.id),
    /** retail | garage | wholesale: which price list the lines were charged at. */
    priceLevel: varchar('price_level', { length: 16 }).notNull().default('retail'),
    /** Billed on a till while it had no internet; recorded later by sync with its offline number. */
    offline: boolean('offline').notNull().default(false),
    tillId: bigint('till_id', { mode: 'number' }).references((): AnyMySqlColumn => tills.id),
    syncedAt: ts('synced_at'),
    syncedBy: varchar('synced_by', { length: 255 }).references(() => user.id),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    index('sales_till_id_idx').on(t.tillId),
    check('sales_price_level_check', sql`${t.priceLevel} IN ('retail', 'garage', 'wholesale')`),
    check('sales_credit_customer_check', sql`${t.paymentMethod} <> 'credit' OR ${t.customerId} IS NOT NULL`),
    check('sales_due_date_check', sql`${t.paymentMethod} = 'credit' OR ${t.dueDate} IS NULL`),
    index('sales_due_date_idx').on(t.dueDate),
    index('sales_customer_id_idx').on(t.customerId),
    check('sales_status_check', sql`${t.status} IN ('completed', 'voided')`),
    check(
      'sales_voided_check',
      sql`(${t.status} = 'voided') = (${t.voidedAt} IS NOT NULL)`,
    ),
    check('sales_discount_check', sql`${t.discount} >= 0 AND ${t.discount} <= ${t.subtotal}`),
    check('sales_total_check', sql`${t.total} = ${t.subtotal} - ${t.discount}`),
    check('sales_payment_method_check', sql`${t.paymentMethod} IN ('cash', 'card', 'cheque', 'credit')`),
    check(
      'sales_cheque_check',
      sql`(${t.paymentMethod} = 'cheque') = (${t.chequeStatus} IS NOT NULL) AND (${t.chequeStatus} IS NULL OR ${t.chequeStatus} IN ('pending', 'cleared', 'bounced'))`,
    ),
    index('sales_cashier_id_idx').on(t.cashierId),
    index('sales_voided_by_idx').on(t.voidedBy),
    index('sales_created_at_idx').on(t.createdAt),
    index('sales_status_created_at_idx').on(t.status, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Sale Items (Line items for each sale)
// ---------------------------------------------------------------------------
export const saleItems = mysqlTable(
  'sale_items',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    saleId: bigint('sale_id', { mode: 'number' })
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    productId: bigint('product_id', { mode: 'number' })
      .notNull()
      .references(() => products.id),
    productName: varchar('product_name', { length: 255 }).notNull(),
    partNumber: varchar('part_number', { length: 255 }).notNull(),
    quantity: int('quantity').notNull(),
    unitPrice: decimal('unit_price', { precision: 12, scale: 2 }).notNull(),
    unitCost: decimal('unit_cost', { precision: 12, scale: 2 }).notNull().default('0'),
    lineTotal: decimal('line_total', { precision: 12, scale: 2 }).notNull(),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    check('sale_items_quantity_check', sql`${t.quantity} > 0`),
    check('sale_items_unit_price_check', sql`${t.unitPrice} >= 0`),
    check('sale_items_unit_cost_check', sql`${t.unitCost} >= 0`),
    check('sale_items_line_total_check', sql`${t.lineTotal} = (${t.quantity} * ${t.unitPrice})`),
    index('sale_items_sale_id_idx').on(t.saleId),
    index('sale_items_product_id_idx').on(t.productId),
  ],
);

// ---------------------------------------------------------------------------
// Sale returns (customer brings items back; money refunded on the day of the return)
// ---------------------------------------------------------------------------
export const saleReturns = mysqlTable(
  'sale_returns',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    saleId: bigint('sale_id', { mode: 'number' })
      .notNull()
      .references(() => sales.id),
    /** cash | card | credit: how the money went back (credit = off the customer's balance). */
    refundMethod: varchar('refund_method', { length: 16 }).notNull(),
    refundAmount: decimal('refund_amount', { precision: 12, scale: 2 }).notNull(),
    reason: text('reason').notNull(),
    createdBy: varchar('created_by', { length: 255 })
      .notNull()
      .references(() => user.id),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    check('sale_returns_refund_method_check', sql`${t.refundMethod} IN ('cash', 'card', 'credit')`),
    check('sale_returns_refund_amount_check', sql`${t.refundAmount} >= 0`),
    index('sale_returns_sale_id_idx').on(t.saleId),
    index('sale_returns_created_at_idx').on(t.createdAt),
  ],
);

export const saleReturnItems = mysqlTable(
  'sale_return_items',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    returnId: bigint('return_id', { mode: 'number' })
      .notNull()
      .references(() => saleReturns.id, { onDelete: 'cascade' }),
    saleItemId: bigint('sale_item_id', { mode: 'number' })
      .notNull()
      .references(() => saleItems.id),
    productId: bigint('product_id', { mode: 'number' })
      .notNull()
      .references(() => products.id),
    quantity: int('quantity').notNull(),
    /** This line's share of the refund (its price less its share of the sale discount). */
    refundAmount: decimal('refund_amount', { precision: 12, scale: 2 }).notNull(),
    /** Cost per unit at the time of sale, for profit reports. */
    unitCost: decimal('unit_cost', { precision: 12, scale: 2 }).notNull().default('0'),
    /** False when the item was damaged and not put back on the shelf. */
    restocked: boolean('restocked').notNull().default(true),
  },
  (t) => [
    check('sale_return_items_quantity_check', sql`${t.quantity} > 0`),
    index('sale_return_items_return_id_idx').on(t.returnId),
    index('sale_return_items_sale_item_id_idx').on(t.saleItemId),
  ],
);

// ---------------------------------------------------------------------------
// End-of-day cash-up (one per shop per day, single shared drawer)
// ---------------------------------------------------------------------------
export const cashUps = mysqlTable(
  'cash_ups',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    /** Colombo calendar day being closed. */
    businessDate: date('business_date', { mode: 'string' }).notNull().unique(),
    openingFloat: decimal('opening_float', { precision: 12, scale: 2 }).notNull(),
    // Figures as they were when the day was closed (later sales don't change them)
    cashSales: decimal('cash_sales', { precision: 12, scale: 2 }).notNull(),
    cashRefunds: decimal('cash_refunds', { precision: 12, scale: 2 }).notNull(),
    /** Cash credit customers paid in towards what they owe. */
    cashReceived: decimal('cash_received', { precision: 12, scale: 2 }).notNull().default('0.00'),
    expectedCash: decimal('expected_cash', { precision: 12, scale: 2 }).notNull(),
    countedCash: decimal('counted_cash', { precision: 12, scale: 2 }).notNull(),
    /** counted - expected: negative = short, positive = over. */
    difference: decimal('difference', { precision: 12, scale: 2 }).notNull(),
    cashSalesCount: int('cash_sales_count').notNull().default(0),
    notes: text('notes'),
    closedBy: varchar('closed_by', { length: 255 })
      .notNull()
      .references(() => user.id),
    closedAt: ts('closed_at').notNull().default(nowSql),
  },
  (t) => [
    check('cash_ups_opening_float_check', sql`${t.openingFloat} >= 0`),
    check('cash_ups_counted_cash_check', sql`${t.countedCash} >= 0`),
  ],
);

// ---------------------------------------------------------------------------
// Start of the day: the cash put in the drawer before the first sale
// ---------------------------------------------------------------------------
export const dayOpenings = mysqlTable(
  'day_openings',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    /** Colombo calendar day being opened. */
    businessDate: date('business_date', { mode: 'string' }).notNull().unique(),
    openingFloat: decimal('opening_float', { precision: 12, scale: 2 }).notNull(),
    openedBy: varchar('opened_by', { length: 255 })
      .notNull()
      .references(() => user.id),
    openedAt: ts('opened_at').notNull().default(nowSql),
  },
  (t) => [check('day_openings_opening_float_check', sql`${t.openingFloat} >= 0`)],
);

// ---------------------------------------------------------------------------
// Stock Movements (Ledger of all stock changes)
// ---------------------------------------------------------------------------
export const stockMovements = mysqlTable(
  'stock_movements',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    productId: bigint('product_id', { mode: 'number' })
      .notNull()
      .references(() => products.id),
    changeQty: int('change_qty').notNull(),
    qtyAfter: int('qty_after').notNull(),
    reason: varchar('reason', { length: 255 }).notNull(),
    saleId: bigint('sale_id', { mode: 'number' }).references(() => sales.id),
    note: text('note'),
    createdBy: varchar('created_by', { length: 255 })
      .notNull()
      .references(() => user.id),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    check('stock_movements_change_qty_check', sql`${t.changeQty} <> 0`),
    check(
      'stock_movements_reason_check',
      sql`${t.reason} IN ('opening', 'sale', 'void', 'return', 'received', 'adjustment', 'supplier_return', 'stocktake')`,
    ),
    index('stock_movements_product_id_idx').on(t.productId),
    index('stock_movements_sale_id_idx').on(t.saleId),
    index('stock_movements_created_by_idx').on(t.createdBy),
    index('stock_movements_created_at_idx').on(t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Receipt Counters (Gap-free receipt numbering per year)
// ---------------------------------------------------------------------------
export const receiptCounters = mysqlTable('receipt_counters', {
  year: int('year').primaryKey(),
  lastNumber: int('last_number').notNull().default(0),
});

// ---------------------------------------------------------------------------
// Settings (Single-row store settings)
// ---------------------------------------------------------------------------
export const settings = mysqlTable(
  'settings',
  {
    id: int('id').primaryKey().default(1),
    shopName: varchar('shop_name', { length: 255 }).notNull().default('Colombo Auto Spares & Parts'),
    address: text('address'),
    phone: varchar('phone', { length: 255 }),
    receiptFooter: text('receipt_footer'),
    cashierMaxDiscountPct: decimal('cashier_max_discount_pct', { precision: 5, scale: 2 })
      .notNull()
      .default('5.00'),
    /** Default % off retail for garage / wholesale customers when a product has no own price for that level. */
    garageDiscountPct: decimal('garage_discount_pct', { precision: 5, scale: 2 }).notNull().default('0.00'),
    wholesaleDiscountPct: decimal('wholesale_discount_pct', { precision: 5, scale: 2 }).notNull().default('0.00'),
    // Company logo (PNG/JPEG bytes), served by /api/logo; null = the built-in logo
    logo: mediumblob('logo', { mode: 'buffer' }),
    logoType: varchar('logo_type', { length: 32 }),
    // Invoice paper size and what prints; read with parseInvoiceTemplate (null = defaults)
    invoiceTemplate: json('invoice_template'),
    // Roll barcode-label size in mm; read with parseLabelSize (null = 50 x 25)
    labelSize: json('label_size'),
    updatedAt: ts('updated_at')
      .notNull()
      .default(nowSql)
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check('settings_id_check', sql`${t.id} = 1`),
    check(
      'settings_cashier_max_discount_pct_check',
      sql`${t.cashierMaxDiscountPct} >= 0 AND ${t.cashierMaxDiscountPct} <= 100`,
    ),
    check(
      'settings_level_discount_pct_check',
      sql`${t.garageDiscountPct} BETWEEN 0 AND 100 AND ${t.wholesaleDiscountPct} BETWEEN 0 AND 100`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Customers: garages, wholesale buyers and regulars. They get a price level and can buy on credit.
// ---------------------------------------------------------------------------
export const customers = mysqlTable(
  'customers',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    name: varchar('name', { length: 255 }).notNull(),
    phone: varchar('phone', { length: 30 }),
    /** retail | garage | wholesale */
    priceLevel: varchar('price_level', { length: 16 }).notNull().default('retail'),
    /** Most this customer may owe. NULL = no limit; 0 = no credit allowed. */
    creditLimit: decimal('credit_limit', { precision: 12, scale: 2 }),
    /** Days a credit bill may stay unpaid: fills in each credit bill's due date. */
    creditDays: int('credit_days').notNull().default(30),
    address: varchar('address', { length: 255 }),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: ts('created_at').notNull().default(nowSql),
    updatedAt: ts('updated_at')
      .notNull()
      .default(nowSql)
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check('customers_price_level_check', sql`${t.priceLevel} IN ('retail', 'garage', 'wholesale')`),
    check('customers_credit_limit_check', sql`${t.creditLimit} IS NULL OR ${t.creditLimit} >= 0`),
    check('customers_credit_days_check', sql`${t.creditDays} BETWEEN 0 AND 365`),
    index('customers_name_idx').on(t.name),
    index('customers_phone_idx').on(t.phone),
  ],
);

/** Money a customer paid towards what they owe from credit sales. */
export const customerPayments = mysqlTable(
  'customer_payments',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    customerId: bigint('customer_id', { mode: 'number' })
      .notNull()
      .references(() => customers.id),
    amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
    /** cash | card | cheque | bank_transfer */
    method: varchar('method', { length: 16 }).notNull(),
    reference: varchar('reference', { length: 255 }),
    note: text('note'),
    /**
     * The credit bill this was paid against, when it was taken from that bill's page. It clears
     * that bill first; anything over goes to the oldest bills. Empty = oldest bills first.
     */
    saleId: bigint('sale_id', { mode: 'number' }).references(() => sales.id, { onDelete: 'set null' }),
    receivedBy: varchar('received_by', { length: 255 })
      .notNull()
      .references(() => user.id),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    index('customer_payments_sale_idx').on(t.saleId),
    check('customer_payments_amount_check', sql`${t.amount} > 0`),
    check('customer_payments_method_check', sql`${t.method} IN ('cash', 'card', 'cheque', 'bank_transfer')`),
    index('customer_payments_customer_idx').on(t.customerId),
    index('customer_payments_created_at_idx').on(t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Suppliers, their invoices (what the shop owes), payments and price lists
// ---------------------------------------------------------------------------
export const suppliers = mysqlTable(
  'suppliers',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    name: varchar('name', { length: 255 }).notNull().unique(),
    contactPerson: varchar('contact_person', { length: 255 }),
    phone: varchar('phone', { length: 255 }),
    email: varchar('email', { length: 255 }),
    address: varchar('address', { length: 500 }),
    /** Default credit period in days; pre-fills the due date of new invoices. */
    paymentTermsDays: int('payment_terms_days').notNull().default(0),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [check('suppliers_terms_check', sql`${t.paymentTermsDays} >= 0`)],
);

export const supplierInvoices = mysqlTable(
  'supplier_invoices',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    supplierId: bigint('supplier_id', { mode: 'number' })
      .notNull()
      .references(() => suppliers.id),
    invoiceNumber: varchar('invoice_number', { length: 255 }).notNull(),
    invoiceDate: date('invoice_date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }),
    amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
    notes: text('notes'),
    createdBy: varchar('created_by', { length: 255 }).references(() => user.id),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    unique('supplier_invoices_supplier_number_unique').on(t.supplierId, t.invoiceNumber),
    check('supplier_invoices_amount_check', sql`${t.amount} > 0`),
    index('supplier_invoices_supplier_id_idx').on(t.supplierId),
    index('supplier_invoices_due_date_idx').on(t.dueDate),
  ],
);

export const supplierPayments = mysqlTable(
  'supplier_payments',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    invoiceId: bigint('invoice_id', { mode: 'number' })
      .notNull()
      .references(() => supplierInvoices.id),
    paymentDate: date('payment_date', { mode: 'string' }).notNull(),
    amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
    method: varchar('method', { length: 32 }).notNull(), // cash | bank_transfer | cheque
    /** Bank transfer reference / receipt number. */
    reference: varchar('reference', { length: 255 }),
    chequeNumber: varchar('cheque_number', { length: 64 }),
    chequeBank: varchar('cheque_bank', { length: 255 }),
    /** Date written on the cheque (may be post-dated). */
    chequeDate: date('cheque_date', { mode: 'string' }),
    /** pending | cleared | bounced. A bounced cheque no longer counts as paid. */
    chequeStatus: varchar('cheque_status', { length: 16 }),
    /** For method 'credit': the invoice whose refundable credit pays this one. */
    creditFromInvoiceId: bigint('credit_from_invoice_id', { mode: 'number' }).references(
      (): AnyMySqlColumn => supplierInvoices.id,
    ),
    notes: text('notes'),
    createdBy: varchar('created_by', { length: 255 }).references(() => user.id),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    check('supplier_payments_amount_check', sql`${t.amount} > 0`),
    check('supplier_payments_method_check', sql`${t.method} IN ('cash', 'bank_transfer', 'cheque', 'credit')`),
    check(
      'supplier_payments_cheque_check',
      sql`(${t.method} = 'cheque') = (${t.chequeStatus} IS NOT NULL) AND (${t.chequeStatus} IS NULL OR ${t.chequeStatus} IN ('pending', 'cleared', 'bounced'))`,
    ),
    check('supplier_payments_credit_check', sql`(${t.method} = 'credit') = (${t.creditFromInvoiceId} IS NOT NULL)`),
    index('supplier_payments_invoice_id_idx').on(t.invoiceId),
    index('supplier_payments_credit_from_idx').on(t.creditFromInvoiceId),
    index('supplier_payments_date_idx').on(t.paymentDate),
  ],
);

// Products received on a supplier invoice (optional: an invoice can also be amount-only).
export const supplierInvoiceItems = mysqlTable(
  'supplier_invoice_items',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    invoiceId: bigint('invoice_id', { mode: 'number' })
      .notNull()
      .references(() => supplierInvoices.id, { onDelete: 'cascade' }),
    productId: bigint('product_id', { mode: 'number' })
      .notNull()
      .references(() => products.id),
    quantity: int('quantity').notNull(),
    unitCost: decimal('unit_cost', { precision: 12, scale: 2 }).notNull(),
    lineTotal: decimal('line_total', { precision: 12, scale: 2 }).notNull(),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    check('supplier_invoice_items_quantity_check', sql`${t.quantity} > 0`),
    check('supplier_invoice_items_unit_cost_check', sql`${t.unitCost} >= 0`),
    check('supplier_invoice_items_line_total_check', sql`${t.lineTotal} = (${t.quantity} * ${t.unitCost})`),
    index('supplier_invoice_items_invoice_id_idx').on(t.invoiceId),
    index('supplier_invoice_items_product_id_idx').on(t.productId),
  ],
);

// Products sent back to a supplier. Gives the shop a credit against that invoice.
export const supplierReturns = mysqlTable(
  'supplier_returns',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    supplierId: bigint('supplier_id', { mode: 'number' })
      .notNull()
      .references(() => suppliers.id),
    invoiceId: bigint('invoice_id', { mode: 'number' })
      .notNull()
      .references(() => supplierInvoices.id),
    returnDate: date('return_date', { mode: 'string' }).notNull(),
    /** The supplier's own credit note number, if they gave one. */
    creditNoteNumber: varchar('credit_note_number', { length: 255 }),
    reason: text('reason'),
    total: decimal('total', { precision: 12, scale: 2 }).notNull(),
    createdBy: varchar('created_by', { length: 255 }).references(() => user.id),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    check('supplier_returns_total_check', sql`${t.total} > 0`),
    index('supplier_returns_supplier_id_idx').on(t.supplierId),
    index('supplier_returns_invoice_id_idx').on(t.invoiceId),
  ],
);

export const supplierReturnItems = mysqlTable(
  'supplier_return_items',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    returnId: bigint('return_id', { mode: 'number' })
      .notNull()
      .references(() => supplierReturns.id, { onDelete: 'cascade' }),
    invoiceItemId: bigint('invoice_item_id', { mode: 'number' })
      .notNull()
      .references(() => supplierInvoiceItems.id),
    productId: bigint('product_id', { mode: 'number' })
      .notNull()
      .references(() => products.id),
    quantity: int('quantity').notNull(),
    unitCost: decimal('unit_cost', { precision: 12, scale: 2 }).notNull(),
    lineTotal: decimal('line_total', { precision: 12, scale: 2 }).notNull(),
  },
  (t) => [
    check('supplier_return_items_quantity_check', sql`${t.quantity} > 0`),
    check('supplier_return_items_line_total_check', sql`${t.lineTotal} = (${t.quantity} * ${t.unitCost})`),
    index('supplier_return_items_return_id_idx').on(t.returnId),
    index('supplier_return_items_invoice_item_idx').on(t.invoiceItemId),
  ],
);

// Money the supplier actually paid back (or credit is applied to another invoice via a
// 'credit' payment on that invoice, see supplier_payments.credit_from_invoice_id).
export const supplierRefunds = mysqlTable(
  'supplier_refunds',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    invoiceId: bigint('invoice_id', { mode: 'number' })
      .notNull()
      .references(() => supplierInvoices.id),
    refundDate: date('refund_date', { mode: 'string' }).notNull(),
    amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
    method: varchar('method', { length: 32 }).notNull(), // cash | bank_transfer | cheque
    reference: varchar('reference', { length: 255 }),
    notes: text('notes'),
    createdBy: varchar('created_by', { length: 255 }).references(() => user.id),
    createdAt: ts('created_at').notNull().default(nowSql),
  },
  (t) => [
    check('supplier_refunds_amount_check', sql`${t.amount} > 0`),
    check('supplier_refunds_method_check', sql`${t.method} IN ('cash', 'bank_transfer', 'cheque')`),
    index('supplier_refunds_invoice_id_idx').on(t.invoiceId),
  ],
);

export const supplierPriceItems = mysqlTable(
  'supplier_price_items',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    supplierId: bigint('supplier_id', { mode: 'number' })
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    itemName: varchar('item_name', { length: 255 }).notNull(),
    partNumber: varchar('part_number', { length: 255 }),
    unitPrice: decimal('unit_price', { precision: 12, scale: 2 }).notNull(),
    /** The day the supplier quoted this price. */
    priceDate: date('price_date', { mode: 'string' }).notNull(),
    notes: varchar('notes', { length: 500 }),
    updatedAt: ts('updated_at').notNull().default(nowSql),
  },
  (t) => [
    check('supplier_price_items_price_check', sql`${t.unitPrice} >= 0`),
    index('supplier_price_items_supplier_id_idx').on(t.supplierId),
  ],
);

// ---------------------------------------------------------------------------
// Drizzle Relations
// ---------------------------------------------------------------------------
export const relations = defineRelations(
  {
    categories,
    brands,
    vehicleMakes,
    vehicleModels,
    products,
    productFitments,
    productPartNumbers,
    productBarcodes,
    sales,
    saleItems,
    stockMovements,
    user,
  },
  (r) => ({
    categories: {
      products: r.many.products(),
    },
    brands: {
      products: r.many.products(),
    },
    vehicleMakes: {
      models: r.many.vehicleModels(),
    },
    vehicleModels: {
      make: r.one.vehicleMakes({
        from: r.vehicleModels.makeId,
        to: r.vehicleMakes.id,
      }),
      fitments: r.many.productFitments(),
    },
    products: {
      category: r.one.categories({
        from: r.products.categoryId,
        to: r.categories.id,
      }),
      brand: r.one.brands({
        from: r.products.brandId,
        to: r.brands.id,
      }),
      fitments: r.many.productFitments(),
      partNumbers: r.many.productPartNumbers(),
      barcodes: r.many.productBarcodes(),
      stockMovements: r.many.stockMovements(),
      saleItems: r.many.saleItems(),
    },
    productFitments: {
      product: r.one.products({
        from: r.productFitments.productId,
        to: r.products.id,
      }),
      vehicleModel: r.one.vehicleModels({
        from: r.productFitments.vehicleModelId,
        to: r.vehicleModels.id,
      }),
    },
    productPartNumbers: {
      product: r.one.products({
        from: r.productPartNumbers.productId,
        to: r.products.id,
      }),
    },
    productBarcodes: {
      product: r.one.products({
        from: r.productBarcodes.productId,
        to: r.products.id,
      }),
    },
    sales: {
      cashier: r.one.user({
        from: r.sales.cashierId,
        to: r.user.id,
      }),
      voidedByUser: r.one.user({
        from: r.sales.voidedBy,
        to: r.user.id,
      }),
      items: r.many.saleItems(),
      stockMovements: r.many.stockMovements(),
    },
    saleItems: {
      sale: r.one.sales({
        from: r.saleItems.saleId,
        to: r.sales.id,
      }),
      product: r.one.products({
        from: r.saleItems.productId,
        to: r.products.id,
      }),
    },
    stockMovements: {
      product: r.one.products({
        from: r.stockMovements.productId,
        to: r.products.id,
      }),
      sale: r.one.sales({
        from: r.stockMovements.saleId,
        to: r.sales.id,
      }),
      creator: r.one.user({
        from: r.stockMovements.createdBy,
        to: r.user.id,
      }),
    },
  }),
);

// ---------------------------------------------------------------------------
// Export Inferred Types
// ---------------------------------------------------------------------------
export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;

export type Brand = typeof brands.$inferSelect;
export type NewBrand = typeof brands.$inferInsert;

export type VehicleMake = typeof vehicleMakes.$inferSelect;
export type NewVehicleMake = typeof vehicleMakes.$inferInsert;

export type VehicleModel = typeof vehicleModels.$inferSelect;
export type NewVehicleModel = typeof vehicleModels.$inferInsert;

export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;

export type ProductFitment = typeof productFitments.$inferSelect;
export type NewProductFitment = typeof productFitments.$inferInsert;

export type ProductPartNumber = typeof productPartNumbers.$inferSelect;
export type NewProductPartNumber = typeof productPartNumbers.$inferInsert;

export type ProductBarcode = typeof productBarcodes.$inferSelect;
export type NewProductBarcode = typeof productBarcodes.$inferInsert;

export type Till = typeof tills.$inferSelect;
export type OfflineSaleFlag = typeof offlineSaleFlags.$inferSelect;

export type Sale = typeof sales.$inferSelect;
export type NewSale = typeof sales.$inferInsert;

export type SaleItem = typeof saleItems.$inferSelect;
export type NewSaleItem = typeof saleItems.$inferInsert;

export type StockMovement = typeof stockMovements.$inferSelect;
export type NewStockMovement = typeof stockMovements.$inferInsert;

export type ReceiptCounter = typeof receiptCounters.$inferSelect;
export type NewReceiptCounter = typeof receiptCounters.$inferInsert;

export type Customer = typeof customers.$inferSelect;
export type CustomerPayment = typeof customerPayments.$inferSelect;

export type Settings = typeof settings.$inferSelect;
export type NewSettings = typeof settings.$inferInsert;

export * from './auth-schema';
export type Supplier = typeof suppliers.$inferSelect;
export type SupplierInvoice = typeof supplierInvoices.$inferSelect;
export type SupplierPayment = typeof supplierPayments.$inferSelect;
export type SupplierPriceItem = typeof supplierPriceItems.$inferSelect;

export type SupplierInvoiceItem = typeof supplierInvoiceItems.$inferSelect;
export type SupplierReturn = typeof supplierReturns.$inferSelect;
export type SupplierReturnItem = typeof supplierReturnItems.$inferSelect;
export type SupplierRefund = typeof supplierRefunds.$inferSelect;

// ---------------------------------------------------------------------------
// Stock-takes: count the shelves, then set stock to the counted figures and see what is missing.
// ---------------------------------------------------------------------------
export const stockTakes = mysqlTable(
  'stock_takes',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    /** open | completed | cancelled */
    status: varchar('status', { length: 16 }).notNull().default('open'),
    note: varchar('note', { length: 255 }),
    createdBy: varchar('created_by', { length: 255 })
      .notNull()
      .references(() => user.id),
    completedBy: varchar('completed_by', { length: 255 }).references(() => user.id),
    createdAt: ts('created_at').notNull().default(nowSql),
    completedAt: ts('completed_at'),
  },
  (t) => [
    check('stock_takes_status_check', sql`${t.status} IN ('open', 'completed', 'cancelled')`),
    index('stock_takes_status_idx').on(t.status),
  ],
);

export const stockTakeItems = mysqlTable(
  'stock_take_items',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    stockTakeId: bigint('stock_take_id', { mode: 'number' })
      .notNull()
      .references(() => stockTakes.id, { onDelete: 'cascade' }),
    productId: bigint('product_id', { mode: 'number' })
      .notNull()
      .references(() => products.id),
    countedQty: int('counted_qty').notNull(),
    /** System stock when the count was saved; the difference from it is what applying changes. */
    expectedQty: int('expected_qty'),
    /** Cost price when applied, to value the difference. */
    unitCost: decimal('unit_cost', { precision: 12, scale: 2 }),
    updatedAt: ts('updated_at')
      .notNull()
      .default(nowSql)
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check('stock_take_items_counted_check', sql`${t.countedQty} >= 0`),
    unique('stock_take_items_take_product_unique').on(t.stockTakeId, t.productId),
  ],
);

// ---------------------------------------------------------------------------
// Tills (browsers that bill) and checks for bills made while offline
// ---------------------------------------------------------------------------

/** A browser that runs the register. Offline bills are numbered `<code>-<6-digit seq>`. */
export const tills = mysqlTable('tills', {
  id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
  /** T1, T2, ...; never reused, so offline numbers stay unique. */
  code: varchar('code', { length: 16 }).notNull().unique(),
  name: varchar('name', { length: 100 }).notNull(),
  /** Highest offline bill number this till has synced; a till never numbers below it. */
  lastOfflineSeq: int('last_offline_seq').notNull().default(0),
  lastSeenAt: ts('last_seen_at'),
  createdBy: varchar('created_by', { length: 255 }).references(() => user.id),
  createdAt: ts('created_at').notNull().default(nowSql),
});

export const OFFLINE_FLAG_KINDS = [
  'stock_negative',
  'over_credit_limit',
  'price_differs',
  'product_inactive',
  'discount_over_limit',
  'printed_number_differs',
  'cashier_changed',
  'price_level',
  'bill_time',
] as const;
export type OfflineFlagKind = (typeof OFFLINE_FLAG_KINDS)[number];

/** Something about a synced offline bill the owner should look at. */
export const offlineSaleFlags = mysqlTable(
  'offline_sale_flags',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    saleId: bigint('sale_id', { mode: 'number' })
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 32 }).notNull(),
    detail: text('detail').notNull(),
    createdAt: ts('created_at').notNull().default(nowSql),
    resolvedAt: ts('resolved_at'),
    resolvedBy: varchar('resolved_by', { length: 255 }).references(() => user.id),
  },
  (t) => [
    check(
      'offline_sale_flags_kind_check',
      sql`${t.kind} IN ('stock_negative', 'over_credit_limit', 'price_differs', 'product_inactive', 'discount_over_limit', 'printed_number_differs', 'cashier_changed', 'price_level', 'bill_time')`,
    ),
    index('offline_sale_flags_sale_idx').on(t.saleId),
    index('offline_sale_flags_resolved_idx').on(t.resolvedAt),
  ],
);

/**
 * An offline bill the server could not record (it will never succeed by sending again). The
 * customer was already billed and charged, so it is kept here for the owner instead of being
 * stuck on the till's PC; the owner enters it by hand if needed and marks it dealt with.
 */
export const offlineRejectedBills = mysqlTable(
  'offline_rejected_bills',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    clientSaleId: varchar('client_sale_id', { length: 64 }).notNull().unique(),
    receiptNumber: varchar('receipt_number', { length: 32 }),
    tillCode: varchar('till_code', { length: 16 }),
    billedAt: ts('billed_at'),
    total: varchar('total', { length: 32 }),
    paymentMethod: varchar('payment_method', { length: 16 }),
    customerName: varchar('customer_name', { length: 255 }),
    cashierName: varchar('cashier_name', { length: 255 }),
    error: text('error').notNull(),
    /** The bill exactly as the till sent it. */
    payload: json('payload').notNull(),
    sentBy: varchar('sent_by', { length: 255 }).references(() => user.id),
    createdAt: ts('created_at').notNull().default(nowSql),
    resolvedAt: ts('resolved_at'),
    resolvedBy: varchar('resolved_by', { length: 255 }).references(() => user.id),
  },
  (t) => [index('offline_rejected_bills_resolved_idx').on(t.resolvedAt)],
);

/**
 * Who did what: one row per change (sale, edit, delete, payment, setting, import) and per
 * sign-in, sign-out or failed sign-in. Only a super admin can read it. No foreign keys, so an
 * entry outlives the user or record it is about; the name and role are copied in for that.
 * Entries older than a year are deleted (src/lib/activity-log.ts).
 */
export const activityLog = mysqlTable(
  'activity_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().autoincrement(),
    createdAt: ts('created_at').notNull().default(nowSql),
    userId: varchar('user_id', { length: 255 }),
    userName: varchar('user_name', { length: 255 }),
    userRole: varchar('user_role', { length: 32 }),
    /** e.g. sale.complete, product.update, auth.sign_in_failed */
    action: varchar('action', { length: 64 }).notNull(),
    /** The page area it belongs to, for filtering: sales, products, customers, ... */
    area: varchar('area', { length: 32 }).notNull(),
    entityId: varchar('entity_id', { length: 64 }),
    summary: varchar('summary', { length: 500 }).notNull(),
    /** For edits: [{ field, from, to }] */
    changes: json('changes'),
    ip: varchar('ip', { length: 64 }),
  },
  (t) => [
    index('activity_log_created_at_idx').on(t.createdAt),
    index('activity_log_user_idx').on(t.userId, t.createdAt),
    index('activity_log_area_idx').on(t.area, t.createdAt),
    index('activity_log_entity_idx').on(t.area, t.entityId),
  ],
);
