'use server';

import { revalidatePath } from 'next/cache';
import { requireUser } from '@/src/lib/auth-guards';
import { renameTill, resolveOfflineFlag, resolveRejectedBill } from '@/src/lib/offline-ops';

// Thin wrappers: authenticate, then call the op. Logic and tests live in src/lib/offline-ops.ts.

export async function resolveOfflineFlagAction(flagId: number) {
  const { user } = await requireUser();
  const res = await resolveOfflineFlag(Number(flagId), user);
  if (res.success) revalidatePath('/', 'layout');
  return res;
}

export async function renameTillAction(tillId: number, name: string) {
  const { user } = await requireUser();
  const res = await renameTill(Number(tillId), name, user);
  if (res.success) revalidatePath('/offline-sales');
  return res;
}

export async function resolveRejectedBillAction(id: number) {
  const { user } = await requireUser();
  const res = await resolveRejectedBill(Number(id), user);
  if (res.success) revalidatePath('/', 'layout');
  return res;
}
