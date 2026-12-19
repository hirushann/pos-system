import { NextResponse } from 'next/server';
import { registerTill } from '@/src/lib/offline-ops';
import { noStore, offlineApiUser } from '@/src/lib/offline-api';

export const runtime = 'nodejs';

/** Gives this browser its own till code (T1, T2, ...) for numbering offline bills. */
export async function POST() {
  const user = await offlineApiUser();
  if (user instanceof NextResponse) return user;
  const till = await registerTill({ id: user.id, role: user.role });
  return NextResponse.json({ ok: true, till }, { headers: noStore });
}
