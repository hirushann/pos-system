import { spawnSync } from 'child_process';
import path from 'path';
import { sql } from 'drizzle-orm';
import { db, closeDb } from '../db';
import {
  brands,
  cashUps,
  dayOpenings,
  categories,
  customerPayments,
  customers,
  offlineRejectedBills,
  offlineSaleFlags,
  productBarcodes,
  productFitments,
  productPartNumbers,
  products,
  receiptCounters,
  saleItems,
  saleReturnItems,
  saleReturns,
  sales,
  stockMovements,
  stockTakeItems,
  stockTakes,
  supplierInvoiceItems,
  supplierInvoices,
  supplierPayments,
  supplierPriceItems,
  supplierRefunds,
  supplierReturnItems,
  supplierReturns,
  suppliers,
} from '../db/schema';

/*
 * Empties a shop of its trading data, e.g. test data before the shop goes live:
 * products (with their barcodes, part numbers, fitments, categories and brands), sales,
 * returns, offline bills, customers and their payments, suppliers with their invoices,
 * payments and returns, stock history, stock-takes and cash-ups. Bill numbers start
 * again at 000001.
 *
 * Kept: users and logins, shop settings (name, logo, bill layout, label size), tills and
 * the vehicle makes / models list.
 *
 * Takes a backup first (npm run db:backup) and stops if that fails.
 *
 *   npm run db:clear-shop-data            shows what would be deleted
 *   npm run db:clear-shop-data -- --yes   deletes it
 */

// Every table emptied. Kept tables (users, settings, tills, vehicle makes/models) never
// point at these, so they can be emptied in any order with foreign key checks paused.
const TABLES = [
  ['sale lines', saleItems],
  ['returns', saleReturns],
  ['returned lines', saleReturnItems],
  ['sales', sales],
  ['offline bill checks', offlineSaleFlags],
  ['refused offline bills', offlineRejectedBills],
  ['customer payments', customerPayments],
  ['customers', customers],
  ['cash-ups', cashUps],
  ['day openings', dayOpenings],
  ['stock movements', stockMovements],
  ['stock-take lines', stockTakeItems],
  ['stock-takes', stockTakes],
  ['supplier invoice lines', supplierInvoiceItems],
  ['supplier invoices', supplierInvoices],
  ['supplier payments', supplierPayments],
  ['supplier return lines', supplierReturnItems],
  ['supplier returns', supplierReturns],
  ['supplier refunds', supplierRefunds],
  ['supplier price lists', supplierPriceItems],
  ['suppliers', suppliers],
  ['product barcodes', productBarcodes],
  ['product part numbers', productPartNumbers],
  ['vehicle fitments', productFitments],
  ['products', products],
  ['categories', categories],
  ['brands', brands],
  ['bill number counters', receiptCounters],
] as const;

async function counts(): Promise<Array<[string, number]>> {
  const out: Array<[string, number]> = [];
  for (const [label, table] of TABLES) {
    const [row] = await db.select({ n: sql<number>`COUNT(*)` }).from(table);
    out.push([label, Number(row?.n ?? 0)]);
  }
  return out;
}

async function main() {
  const confirmed = process.argv.includes('--yes');
  const [dbRow] = (await db.execute(sql`SELECT DATABASE() AS name`)) as unknown as [Array<{ name: string }>, unknown];
  const dbName = dbRow[0]?.name ?? '(unknown)';

  const before = await counts();
  console.log(`Database: ${dbName}`);
  console.log('Would delete:');
  for (const [label, n] of before) if (n > 0) console.log(`  ${String(n).padStart(6)}  ${label}`);
  if (before.every(([, n]) => n === 0)) {
    console.log('  nothing: the shop is already empty.');
    return;
  }
  console.log('Keeps: users and logins, shop settings, tills, vehicle makes and models.');

  if (!confirmed) {
    console.log('\nNothing deleted. Run again with --yes to delete it:  npm run db:clear-shop-data -- --yes');
    return;
  }

  console.log('\nTaking a backup first...');
  const backup = spawnSync('bash', [path.join(process.cwd(), 'scripts', 'backup.sh')], { stdio: 'inherit' });
  if (backup.status !== 0) {
    console.error('The backup failed, so nothing was deleted.');
    process.exitCode = 1;
    return;
  }

  await db.transaction(async (tx) => {
    await tx.execute(sql`SET FOREIGN_KEY_CHECKS = 0`);
    try {
      for (const [, table] of TABLES) await tx.delete(table);
    } finally {
      await tx.execute(sql`SET FOREIGN_KEY_CHECKS = 1`);
    }
  });

  const after = await counts();
  const left = after.filter(([, n]) => n > 0);
  if (left.length > 0) {
    console.error('Some data is still there:', left);
    process.exitCode = 1;
    return;
  }
  console.log('Done. The shop data is cleared; the next bill will be INV-1.');
  console.log('To carry on from your old system, set the next bill number in Settings > Bill numbers.');
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
