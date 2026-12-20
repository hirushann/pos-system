'use server';

import { revalidatePath } from 'next/cache';
import { requireUser } from '@/src/lib/auth-guards';
import { cancelStockTakeOp, completeStockTakeOp, saveCountOp, startStockTakeOp } from '@/src/lib/stocktake-ops';

/** Any signed-in staff member may count; starting, cancelling and applying check for the owner. */
const requireStocktakeAccess = requireUser;

export async function startStockTake(note?: string | null) {
  const { user } = await requireStocktakeAccess();
  const res = await startStockTakeOp(user, note ? String(note) : null);
  if (res.success) revalidatePath('/inventory/stock-take');
  return res;
}

export async function saveCount(takeId: number, productId: number, countedQty: number | null) {
  const { user } = await requireStocktakeAccess();
  return saveCountOp(user, Number(takeId), Number(productId), countedQty === null ? null : Number(countedQty));
}

export async function cancelStockTake(takeId: number) {
  const { user } = await requireStocktakeAccess();
  const res = await cancelStockTakeOp(user, Number(takeId));
  if (res.success) revalidatePath('/inventory/stock-take', 'layout');
  return res;
}

export async function completeStockTake(takeId: number) {
  const { user } = await requireStocktakeAccess();
  const res = await completeStockTakeOp(user, Number(takeId));
  if (res.success) {
    revalidatePath('/inventory', 'layout');
    revalidatePath('/products');
    revalidatePath('/dashboard');
  }
  return res;
}
