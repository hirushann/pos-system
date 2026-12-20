/*
 * How a return may be refunded, from how the sale was paid. Shared by the server (which
 * enforces it) and the return dialog (which only offers what is allowed).
 *   cash   -> cash back from the drawer
 *   card   -> card reversal (not cash: that would turn a card payment into cash in hand)
 *   credit -> off what the customer owes
 *   cheque -> owner only, cash; if the cheque bounced no money came in, so it comes off
 *             what the customer owes instead
 */
export type RefundMethod = 'cash' | 'card' | 'credit';

export function allowedRefundMethods(
  paymentMethod: string,
  chequeStatus: string | null | undefined,
  opts: { isOwner: boolean; hasCustomer: boolean },
): { methods: RefundMethod[]; reason?: string } {
  switch (paymentMethod.toLowerCase()) {
    case 'cash':
      return { methods: ['cash'] };
    case 'card':
      return { methods: ['card'] };
    case 'credit':
      return { methods: ['credit'] };
    case 'cheque':
      if (chequeStatus === 'bounced') {
        return opts.hasCustomer
          ? { methods: ['credit'] }
          : { methods: [], reason: 'The cheque bounced, so no money came in: there is nothing to refund.' };
      }
      return opts.isOwner
        ? { methods: ['cash'] }
        : { methods: [], reason: 'This sale was paid by cheque. Only the owner can refund it.' };
    default:
      return { methods: [], reason: 'This sale cannot be refunded.' };
  }
}

export const REFUND_LABEL: Record<RefundMethod, string> = {
  cash: 'Cash from the drawer',
  card: 'Card reversal',
  credit: 'Off what the customer owes',
};
