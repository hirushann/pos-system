import { NextRequest, NextResponse } from 'next/server';
import { buildOfflineSnapshot } from '@/src/lib/offline-ops';
import { noStore, offlineApiUser } from '@/src/lib/offline-api';

export const runtime = 'nodejs';

/** The till's local copy: products, prices, customers and settings for offline billing. */
export async function GET(request: NextRequest) {
  const user = await offlineApiUser();
  if (user instanceof NextResponse) return user;
  const raw = Number(request.nextUrl.searchParams.get('till'));
  const tillId = Number.isInteger(raw) && raw > 0 ? raw : null;
  const snapshot = await buildOfflineSnapshot({ id: user.id, name: user.name, role: user.role }, tillId);
  return NextResponse.json(snapshot, { headers: noStore });
}
