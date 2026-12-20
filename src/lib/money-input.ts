/** "Rs. 12,500.50" -> "12500.50": people type amounts the way they write them. */
export function normaliseMoneyInput(v: string): string {
  const t = v.trim().replace(/^rs\.?\s*/i, '').replace(/\s+/g, '');
  return /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t) ? t.replace(/,/g, '') : t;
}
