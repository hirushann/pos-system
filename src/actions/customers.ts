'use server';

import { revalidatePath } from 'next/cache';
import { requireUser } from '@/src/lib/auth-guards';
import {
  createCustomerOp,
  updateCustomerOp,
  recordCustomerPaymentOp,
  deleteCustomerPaymentOp,
  deleteCustomerOp,
  listCustomers,
  type OpResult,
} from '@/src/lib/customer-ops';

// Thin wrappers: authenticate, then call the op. Logic and tests live in src/lib/customer-ops.ts.

function refresh<T>(res: OpResult<T>): OpResult<T> {
  if (res.success) {
    revalidatePath('/customers', 'layout');
    // A payment can be taken against a bill on its sale page.
    revalidatePath('/sales', 'layout');
  }
  return res;
}

export async function createCustomer(input: unknown) {
  const { user } = await requireUser();
  return refresh(await createCustomerOp(input, user));
}

export async function updateCustomer(customerId: number, input: unknown) {
  const { user } = await requireUser();
  return refresh(await updateCustomerOp(customerId, input, user));
}

export async function recordCustomerPayment(input: unknown) {
  const { user } = await requireUser();
  return refresh(await recordCustomerPaymentOp(input, user));
}

export async function deleteCustomerPayment(paymentId: number) {
  const { user } = await requireUser();
  return refresh(await deleteCustomerPaymentOp(paymentId, user));
}

export async function deleteCustomer(customerId: number) {
  const { user } = await requireUser();
  return refresh(await deleteCustomerOp(customerId, user));
}

/** Customer picker on the checkout screen. */
export async function searchCustomersForCheckout(query: string) {
  await requireUser();
  return listCustomers({ search: String(query ?? '').slice(0, 100), activeOnly: true, limit: 8 });
}
