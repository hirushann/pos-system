import type { Metadata } from 'next';
import { requireUser } from '@/src/lib/auth-guards';
import {
  getLowStockProducts,
  getProductStockHistory,
  getProductsForPicker,
} from '@/src/data/inventory';
import { InventoryView } from '@/components/inventory/inventory-view';
import { getShopProfile } from '@/src/data/shop';

export const metadata: Metadata = {
  title: 'Inventory & Stock Tracking',
};

interface InventoryPageProps {
  searchParams: Promise<{
    productId?: string;
  }>;
}

export default async function InventoryPage({ searchParams }: InventoryPageProps) {
  const { user } = await requireUser();
  const isOwner = user.role === 'owner';

  const params = await searchParams;
  const productId = params.productId ? parseInt(params.productId, 10) : undefined;

  const [rawLowStock, productsForPicker, shop] = await Promise.all([
    getLowStockProducts(),
    getProductsForPicker(),
    getShopProfile(),
  ]);
  // Supplier details are for the owner only
  const lowStockItems = isOwner ? rawLowStock : rawLowStock.map((i) => ({ ...i, supplierId: null, supplierName: null }));

  // If productId is provided, load its history; otherwise if none provided and there are products,
  // we can load movements for productId if defined
  const movements = productId ? await getProductStockHistory(productId) : [];

  return (
    <InventoryView
      isOwner={isOwner}
      shopName={shop.shopName}
      lowStockItems={lowStockItems}
      productsForPicker={productsForPicker}
      selectedProductId={productId}
      movements={movements}
    />
  );
}
