import type { MetadataRoute } from 'next';
import { getShopProfile } from '@/src/data/shop';

/** Lets the till be installed as an app, so it opens even when the internet is down. */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const { shopName } = await getShopProfile();
  return {
    name: `${shopName} POS`,
    short_name: 'POS',
    description: 'Point of Sale & Inventory System. Billing keeps working without internet.',
    start_url: '/checkout',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#1e293b',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/logo.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
}
