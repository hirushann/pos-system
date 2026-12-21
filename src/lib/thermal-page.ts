/*
 * Browser-only: sizes the printed page to the 80 mm bill, so the thermal printer gets one page
 * exactly as long as the bill (cut right under it, no blank roll, nothing shrunk onto A4).
 * CSS can't say "80 mm wide, as long as the content" (`size: 80mm auto` is invalid and is
 * dropped), so the bill is measured and the page size is set just before printing.
 */

const STYLE_ID = 'thermal-page-size';
const PX_PER_MM = 96 / 25.4;

/** Sets the print page to 80 mm × the height of the `[data-thermal-bill]` inside `root`. */
export function fitPageToBill(root: ParentNode = document): void {
  const bill = root.querySelector<HTMLElement>('[data-thermal-bill]');
  if (!bill) return;
  const heightPx = bill.getBoundingClientRect().height;
  if (!heightPx) return;
  // A little extra so the last line is never pushed onto a second page
  const heightMm = Math.ceil(heightPx / PX_PER_MM) + 4;
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }
  style.textContent = `@media print { @page { size: 80mm ${heightMm}mm; margin: 0; } }`;
}
