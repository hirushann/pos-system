'use client';

import * as React from 'react';
import { generateBarcodeSvg } from '@/src/lib/barcode';
import { formatLKR } from '@/src/lib/money';
import { DEFAULT_LABEL_SIZE, type LabelSize } from '@/src/lib/label-size';
import { TWO_UP_INSET_MM, alignmentTestSize } from '@/src/lib/label-layout';

export interface LabelProductData {
  id: number;
  name: string;
  partNumber: string;
  price: string;
  internalBarcode: string;
  /** The product's preferred supplier, printed on the label when enabled. */
  supplierName?: string | null;
}

interface BarcodeLabelItemProps {
  product: LabelProductData;
  shopName: string;
  showPrice: boolean;
  showSupplier?: boolean;
  layout: 'thermal' | 'a4';
  /** Roll label size (thermal layout only). */
  size?: LabelSize;
  /**
   * Printing 2 across (thermal only): content kept 2 mm inside every edge of the sticker, all
   * text pure black with a bolder shop and supplier name, and the whole label nudged by the
   * offsets. Left out, the 1-across label prints exactly as before.
   */
  twoUp?: { offsetXMm: number; offsetYMm: number };
}

export function BarcodeLabelItem({
  product,
  shopName,
  showPrice,
  showSupplier = false,
  layout,
  size = DEFAULT_LABEL_SIZE,
  twoUp,
}: BarcodeLabelItemProps) {
  // The roll layout was designed at 50 x 25 mm; text scales with the label, never past the short side
  const scale = Math.min(size.widthMm / 50, size.heightMm / 25);
  // A supplier line takes a little room, so the barcode is a touch shorter when it is shown
  const supplier = showSupplier ? product.supplierName?.trim() || null : null;
  const svgString = React.useMemo(() => {
    if (!product.internalBarcode) return '';
    // Generate Code 128 with guaranteed quiet zone padding
    const height = layout === 'thermal' ? (supplier ? 7.5 : 9) * scale : supplier ? 5.5 : 7;
    return generateBarcodeSvg(product.internalBarcode, {
      height,
      paddingwidth: 10,
    });
  }, [product.internalBarcode, layout, supplier, scale]);

  if (layout === 'thermal') {
    // Font sizes are in em of a 1px-per-scale base, so 7em = 7px on a 50 x 25 mm label
    const rows = (
      <>
        {/* Row 1: Shop Name */}
        <div
          className={
            twoUp
              ? 'w-full shrink-0 text-center text-[8em] font-bold uppercase tracking-wider text-black truncate px-1 pt-0.5 leading-tight'
              : 'w-full shrink-0 text-center text-[7em] font-semibold uppercase tracking-wider text-black/70 truncate px-1 pt-0.5'
          }
        >
          {shopName}
        </div>

        {/* Row 2: Part Name */}
        <div className="w-full shrink-0 text-center text-[8.5em] font-bold text-black truncate px-1 leading-tight">
          {product.name}
        </div>

        {/* Row 3: Part Number & Optional Selling Price */}
        <div
          className={`w-full shrink-0 flex items-center justify-between px-1.5 text-[8em] font-mono leading-none${twoUp ? ' gap-1 text-black' : ''}`}
        >
          <span className={`font-bold text-black truncate${twoUp ? ' min-w-0' : ''}`}>{product.partNumber}</span>
          {showPrice && (
            <span className="font-bold text-black whitespace-nowrap pl-1">
              {formatLKR(product.price)}
            </span>
          )}
        </div>

        {/* Supplier */}
        {supplier && (
          <div
            className={
              twoUp
                ? 'w-full shrink-0 text-center text-[8em] font-bold text-black truncate px-1.5 leading-none'
                : 'w-full shrink-0 text-center text-[7em] font-semibold text-black truncate px-1.5 leading-none'
            }
          >
            {supplier}
          </div>
        )}

        {/* Row 4: Barcode fills the space left on taller labels, quiet zones intact */}
        <div className="w-full min-h-0 flex-1 flex flex-col items-center justify-end px-1 pt-[0.5mm]">
          <div
            className="w-full min-h-0 flex-1 overflow-hidden"
            style={{ minHeight: `${(supplier ? 7.5 : 9) * Math.min(scale, 1)}mm` }}
            dangerouslySetInnerHTML={{ __html: svgString }}
          />
          {/* Row 5: Digits */}
          <span className="shrink-0 font-mono text-[7.5em] tracking-widest text-black font-semibold leading-none pt-0.5">
            {product.internalBarcode}
          </span>
        </div>
      </>
    );

    if (twoUp) {
      // Exactly one sticker wide; the content box sits 2 mm inside it, moved by the offsets.
      // The sticker clips anything nudged past its edge, so an offset never grows the page.
      return (
        <div
          className="label-thermal-card label-two-up relative text-black bg-white select-none overflow-hidden"
          style={{
            width: `${size.widthMm}mm`,
            minWidth: `${size.widthMm}mm`,
            maxWidth: `${size.widthMm}mm`,
            height: `${size.heightMm}mm`,
            boxSizing: 'border-box',
            fontSize: `${scale}px`,
            color: '#000',
          }}
        >
          <div
            className="absolute flex flex-col justify-between items-center"
            style={{
              left: `${TWO_UP_INSET_MM + twoUp.offsetXMm}mm`,
              right: `${TWO_UP_INSET_MM - twoUp.offsetXMm}mm`,
              top: `${TWO_UP_INSET_MM + twoUp.offsetYMm}mm`,
              bottom: `${TWO_UP_INSET_MM - twoUp.offsetYMm}mm`,
            }}
          >
            {rows}
          </div>
        </div>
      );
    }

    return (
      <div
        className="label-thermal-card flex flex-col justify-between items-center text-black bg-white select-none overflow-hidden"
        style={{
          width: `${size.widthMm}mm`,
          height: `${size.heightMm}mm`,
          padding: `${1.5 * scale}mm ${2 * scale}mm`,
          boxSizing: 'border-box',
          fontSize: `${scale}px`,
        }}
      >
        {rows}
      </div>
    );
  }

  // A4 sheet: 38.1 x 21.2 mm
  return (
    <div
      className="label-a4-card flex flex-col justify-between items-center text-black bg-white select-none overflow-hidden"
      style={{ width: '38.1mm', height: '21.2mm', padding: '1mm 1.2mm', boxSizing: 'border-box' }}
    >
      {/* Row 1: Shop Name */}
      <div className="w-full text-center text-[6px] font-semibold uppercase tracking-wider text-black/70 truncate px-0.5 pt-0.5 leading-none">
        {shopName}
      </div>

      {/* Row 2: Part Name */}
      <div className="w-full text-center text-[7px] font-bold text-black truncate px-0.5 leading-tight">
        {product.name}
      </div>

      {/* Row 3: Part Number & Optional Selling Price */}
      <div className="w-full flex items-center justify-between px-1 text-[6.5px] font-mono leading-none">
        <span className="font-bold text-black truncate">{product.partNumber}</span>
        {showPrice && (
          <span className="font-bold text-black whitespace-nowrap pl-0.5">
            {formatLKR(product.price)}
          </span>
        )}
      </div>

      {/* Supplier */}
      {supplier && (
        <div className="w-full text-center text-[6px] font-semibold text-black truncate px-1 leading-none">
          Supplier: {supplier}
        </div>
      )}

      {/* Row 4: Barcode SVG */}
      <div className="w-full flex flex-col items-center justify-center px-0.5 pb-0.5">
        <div
          className="w-full overflow-hidden"
          style={{ height: supplier ? '5.5mm' : '7mm' }}
          dangerouslySetInnerHTML={{ __html: svgString }}
        />
        {/* Row 5: Digits */}
        <span className="font-mono text-[6px] tracking-widest text-black font-semibold leading-none">
          {product.internalBarcode}
        </span>
      </div>
    </div>
  );
}

/**
 * One sticker of the alignment test: a box 2 mm inside every edge (46 x 20 mm on 50 x 24 mm)
 * with a 40 mm ruler in it. If the box edges are cut off or touch the gap the row is off; if
 * the ruler measures short, the print dialog is shrinking the page.
 */
export function AlignmentTestLabel({
  size,
  side,
  offsetXMm,
  offsetYMm,
}: {
  size: LabelSize;
  side: 'Left' | 'Right';
  offsetXMm: number;
  offsetYMm: number;
}) {
  const { boxW, boxH, ruler } = alignmentTestSize(size);
  const ticks = Array.from({ length: Math.floor(ruler / 5) + 1 }, (_, i) => i * 5);
  return (
    <div
      className="label-thermal-card label-two-up relative bg-white text-black select-none overflow-hidden"
      style={{ width: `${size.widthMm}mm`, minWidth: `${size.widthMm}mm`, maxWidth: `${size.widthMm}mm`, height: `${size.heightMm}mm`, color: '#000' }}
    >
      <div
        className="absolute flex flex-col items-center justify-center"
        style={{
          left: `${(size.widthMm - boxW) / 2 + offsetXMm}mm`,
          top: `${(size.heightMm - boxH) / 2 + offsetYMm}mm`,
          width: `${boxW}mm`,
          height: `${boxH}mm`,
          border: '0.3mm solid #000',
          boxSizing: 'border-box',
          fontFamily: 'Arial, Helvetica, sans-serif',
        }}
      >
        <div style={{ fontSize: '2.4mm', fontWeight: 700, lineHeight: 1 }}>
          {side} · {boxW} × {boxH} mm box
        </div>
        {/* Ruler: drawn as vectors so its length is exact; ticks every 5 mm, longer every 10 mm */}
        <svg
          width={`${ruler + 0.4}mm`}
          height="4mm"
          viewBox={`-0.2 0 ${ruler + 0.4} 4`}
          style={{ display: 'block', marginTop: '1.2mm' }}
          aria-hidden="true"
        >
          <line x1={0} y1={1.75} x2={ruler} y2={1.75} stroke="#000" strokeWidth={0.3} />
          {ticks.map((t) => (
            <line
              key={t}
              x1={t}
              x2={t}
              y1={t % 10 === 0 ? 0 : 0.8}
              y2={t % 10 === 0 ? 3.5 : 2.7}
              stroke="#000"
              strokeWidth={0.3}
            />
          ))}
        </svg>
        <div style={{ fontSize: '2mm', fontWeight: 700, lineHeight: 1, marginTop: '0.6mm' }}>
          Line = {ruler} mm
        </div>
      </div>
    </div>
  );
}
