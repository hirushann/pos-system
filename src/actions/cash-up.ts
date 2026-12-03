'use server';

import * as ops from '@/src/lib/cash-up-ops';

// Only this function is a public server action. The logic lives in src/lib/cash-up-ops.ts.
export async function closeCashUp(...args: Parameters<typeof ops.closeCashUp>): ReturnType<typeof ops.closeCashUp> {
  return ops.closeCashUp(...args);
}
