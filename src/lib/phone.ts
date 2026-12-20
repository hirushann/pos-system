/*
 * Phone numbers are typed every way: 077-123 4567, 0771234567, +94 77 123 4567. They are kept
 * as typed, but compared by their digits: the last 9 (a Sri Lankan number without its leading
 * 0 or 94), so all of those are the same number.
 */

/** Digits that identify a number: its last 9 digits, or all of them when it is shorter. */
export function phoneKey(phone: string | null | undefined): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length > 9 ? digits.slice(-9) : digits;
}

/** True when a search looks like (part of) a phone number rather than a name. */
export function looksLikePhone(query: string): boolean {
  return /^[\d\s+\-().]+$/.test(query.trim()) && query.replace(/\D/g, '').length >= 6;
}
