'use server';

import * as ops from '@/src/lib/cash-up-ops';

// Only these functions are public server actions. The logic lives in src/lib/cash-up-ops.ts.
export async function closeCashUp(...args: Parameters<typeof ops.closeCashUp>): ReturnType<typeof ops.closeCashUp> {
  return ops.closeCashUp(...args);
}

export async function openDay(...args: Parameters<typeof ops.openDay>): ReturnType<typeof ops.openDay> {
  return ops.openDay(...args);
}
