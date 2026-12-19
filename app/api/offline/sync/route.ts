import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { syncOfflineSale } from '@/src/lib/offline-ops';
import { noStore, offlineApiUser } from '@/src/lib/offline-api';

export const runtime = 'nodejs';

/** Records one bill made while the till was offline. Safe to send again: never recorded twice. */
export async function POST(request: NextRequest) {
  const user = await offlineApiUser();
  if (user instanceof NextResponse) return user;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, permanent: true, error: 'Invalid request body' }, { status: 400, headers: noStore });
  }
  const result = await syncOfflineSale(body, { id: user.id, role: user.role });
  if (result.ok && !result.duplicate) {
    for (const p of ['/sales', '/inventory', '/products', '/dashboard', '/customers', '/offline-sales']) {
      try {
        revalidatePath(p);
      } catch {
        // outside a request scope
      }
    }
  }
  return NextResponse.json(result, { status: result.ok ? 200 : result.permanent ? 422 : 500, headers: noStore });
}
