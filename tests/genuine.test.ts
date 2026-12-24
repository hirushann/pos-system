import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/src/db';
import { brands, productPartNumbers, products } from '@/src/db/schema';
import { searchCheckoutParts } from '@/src/data/checkout';
import { getProductById } from '@/src/data/products';
import { buildOfflineSnapshot } from '@/src/lib/offline-ops';
import { searchLocalParts } from '@/src/lib/offline/search';
import { brandSuggestsGenuine, counterpartsOf, indexByPartNumber, partKeys } from '@/src/lib/genuine';
import { parseProductCsv } from '@/src/lib/product-csv';
import { resetTestDatabase, TEST_CASHIER, type TestSeedData } from './test-helper';

describe('genuine matching (pure)', () => {
  const part = (id: number, partNumber: string, isGenuine: boolean, stockQty = 1, alternateNumbers: string[] = []) => ({
    id,
    name: `P${id}`,
    partNumber,
    alternateNumbers,
    isGenuine,
    stockQty,
  });

  it('matches the other kind on any shared number, ignoring case and spaces', () => {
    const genuine = part(1, '04465-12610', true);
    const a = part(2, 'FDB1617', false, 5, [' 04465-12610 ']);
    const b = part(3, 'fdb1617', false, 0);
    const sameKind = part(4, '04465-12610', true, 9);
    const unrelated = part(5, 'XYZ', false, 9);
    const index = indexByPartNumber([genuine, a, b, sameKind, unrelated]);
    expect(counterpartsOf(genuine, index).map((p) => p.id)).toEqual([2]);
    // b shares FDB1617 with a, but both are non-genuine: no match
    expect(counterpartsOf(b, index)).toEqual([]);
    expect(counterpartsOf(a, index).map((p) => p.id)).toEqual([4, 1]); // more stock first
    expect(partKeys(a)).toEqual(['fdb1617', '04465-12610']);
  });

  it('puts in-stock parts first and caps the list', () => {
    const g = part(1, 'N1', true);
    const others = [part(2, 'N1', false, 0), part(3, 'N1', false, 2), part(4, 'N1', false, 7), part(5, 'N1', false, 1)];
    const index = indexByPartNumber([g, ...others]);
    expect(counterpartsOf(g, index).map((p) => p.id)).toEqual([4, 3, 5]);
  });

  it('reads the brand name', () => {
    expect(brandSuggestsGenuine('Toyota Genuine')).toBe(true);
    expect(brandSuggestsGenuine('Honda OEM')).toBe(true);
    expect(brandSuggestsGenuine('Bosch')).toBe(false);
    expect(brandSuggestsGenuine(null)).toBe(false);
  });

  it('reads the genuine column in a CSV', () => {
    const csv = [
      'name,part_number,category,cost_price,selling_price,genuine',
      'A,P1,Brakes,1,2,yes',
      'B,P2,Brakes,1,2,non-genuine',
      'C,P3,Brakes,1,2,',
      'D,P4,Brakes,1,2,maybe',
    ].join('\n');
    const { rows } = parseProductCsv(csv);
    expect(rows.map((r) => r.isGenuine)).toEqual([true, false, null, null]);
    expect(rows[3].errors.join(' ')).toMatch(/Genuine must be yes or no/);
  });
});

describe('genuine vs non-genuine at checkout (pos_test)', () => {
  let seed: TestSeedData;
  beforeEach(async () => {
    seed = await resetTestDatabase();
  });

  it('shows the other kind of the same part, online and offline alike', async () => {
    const [{ id: toyota }] = await db.insert(brands).values({ name: 'Toyota Genuine' }).$returningId();
    // product1 (04465-TEST1) is the genuine pad; product2 is a non-genuine pad with the OEM number as a cross-reference
    await db.update(products).set({ isGenuine: true, brandId: toyota }).where(eq(products.id, seed.product1Id));
    await db.insert(productPartNumbers).values({ productId: seed.product2Id, partNumber: '04465-test1', kind: 'oem' });

    const rows = await searchCheckoutParts({ query: '04465-TEST1' });
    const genuine = rows.find((r) => r.id === seed.product1Id)!;
    expect(genuine.isGenuine).toBe(true);
    expect(genuine.counterparts?.map((c) => c.id)).toEqual([seed.product2Id]);
    expect(genuine.counterparts?.[0].price).toBe('7000.00');
    const copy = rows.find((r) => r.id === seed.product2Id)!;
    expect(copy.counterparts?.map((c) => c.id)).toEqual([seed.product1Id]);
    // Cost price goes to the owner only, for the part and its counterpart
    expect(genuine.costPrice).toBeUndefined();
    expect(genuine.counterparts?.[0].costPrice).toBeUndefined();
    const forOwner = (await searchCheckoutParts({ query: '04465-TEST1' }, { withCost: true })).find((r) => r.id === seed.product1Id)!;
    expect(forOwner.costPrice).toMatch(/^\d+\.\d{2}$/);
    expect(forOwner.counterparts?.[0].costPrice).toMatch(/^\d+\.\d{2}$/);

    // product3 shares no number: nothing to compare
    const plain = await searchCheckoutParts({ query: '04465-TEST3' });
    expect(plain[0].counterparts).toBeUndefined();

    // The till's local copy finds the same pairs
    const snap = await buildOfflineSnapshot({ ...TEST_CASHIER, role: 'cashier' }, null);
    for (const query of ['04465-TEST1', '04465', 'brake', 'toyota']) {
      const server = (await searchCheckoutParts({ query })).map((p) => [p.id, (p.counterparts ?? []).map((c) => c.id)]);
      const local = searchLocalParts(snap.products, snap.vehicleMakes, { query }).map((p) => [
        p.id,
        (p.counterparts ?? []).map((c) => c.id),
      ]);
      expect(local, query).toEqual(server);
    }

    // The product page lists them too; an inactive part is left out
    const page = await getProductById(seed.product1Id);
    expect(page?.isGenuine).toBe(true);
    expect(page?.counterparts?.map((c) => c.id)).toEqual([seed.product2Id]);
    await db.update(products).set({ isActive: false }).where(eq(products.id, seed.product2Id));
    expect((await getProductById(seed.product1Id))?.counterparts).toEqual([]);
  });
});
