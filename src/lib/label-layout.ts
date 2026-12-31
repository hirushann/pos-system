import { z } from 'zod';
import { LABEL_LIMITS, labelSizeSchema, type LabelSize } from './label-size';

/*
 * Roll labels can sit 1 or 2 across the roll. With 2 across, the printer driver's paper is
 * one row: both stickers and the gap between them (e.g. 50 + 2.5 + 50 = 102.5 mm wide).
 * Width and height always mean ONE sticker; the page size is worked out from them.
 */

export type LabelsPerRow = 1 | 2;
export type LabelFormat = 'thermal' | 'a4';

export const DEFAULT_GAP_MM = 2.5;
export const GAP_LIMITS = { min: 0, max: 10 } as const;
/** Widest page a desktop label printer takes (the XP-T451B prints up to 108 mm). */
export const MAX_ROLL_PAGE_WIDTH_MM = LABEL_LIMITS.maxWidth;
/** Each printed row is a hair shorter than the sticker, so rounding never spills onto a blank page. */
export const ROW_HEIGHT_TRIM_MM = 0.2;
/** Content stays this far inside each sticker when printing 2 across. */
export const TWO_UP_INSET_MM = 2;
/** Nudges for a printer that prints a little off; kept small so nothing spills off the sticker. */
export const OFFSET_LIMITS = { min: -5, max: 5 } as const;
/** Longest ruler line on the alignment test. */
export const ALIGNMENT_RULER_MM = 40;

/**
 * The alignment test draws a box TWO_UP_INSET_MM inside each sticker (46 x 20 mm on 50 x 24 mm)
 * and a ruler line inside it (40 mm), so a misplaced or shrunk print shows up at once.
 */
export function alignmentTestSize(size: LabelSize) {
  const boxW = Math.max(size.widthMm - 2 * TWO_UP_INSET_MM, 1);
  const boxH = Math.max(size.heightMm - 2 * TWO_UP_INSET_MM, 1);
  const ruler = Math.max(Math.min(ALIGNMENT_RULER_MM, Math.floor(boxW - 6)), 5);
  return { boxW, boxH, ruler };
}

export interface RollPreset extends LabelSize {
  perRow: LabelsPerRow;
  gapMm: number;
}

export const TWO_UP_PRESETS: RollPreset[] = [{ widthMm: 50, heightMm: 24, perRow: 2, gapMm: DEFAULT_GAP_MM }];

export const formatMm = (v: number) => String(Math.round(v * 100) / 100);

/** Page (driver paper) size for one row of stickers. */
export function rollPageSize(size: LabelSize, perRow: LabelsPerRow, gapMm: number): LabelSize {
  const gap = perRow > 1 ? gapMm : 0;
  return {
    widthMm: Math.round((size.widthMm * perRow + gap * (perRow - 1)) * 100) / 100,
    heightMm: size.heightMm,
  };
}

export interface LabelRows<T> {
  rows: T[][];
  /** Labels asked for. */
  requested: number;
  /** Copies of the last label added so the last row has no blank sticker. */
  extra: number;
  /** Labels that come out of the printer (requested + extra). */
  total: number;
}

/**
 * Groups the labels into printed rows, filling left then right across products. With 2 across
 * and an odd total, the last label is printed once more so no sticker is left blank.
 */
export function groupLabelRows<T>(labels: readonly T[], perRow: LabelsPerRow): LabelRows<T> {
  const rows: T[][] = [];
  for (let i = 0; i < labels.length; i += perRow) rows.push(labels.slice(i, i + perRow));
  let extra = 0;
  const last = rows[rows.length - 1];
  if (last) {
    while (last.length < perRow) {
      last.push(last[last.length - 1]);
      extra++;
    }
  }
  return { rows, requested: labels.length, extra, total: labels.length + extra };
}

/** One entry per label, in queue order (a count of 3 gives the product three times). */
export function expandQueue<T>(queue: ReadonlyArray<{ product: T; count: number }>): T[] {
  const list: T[] = [];
  for (const item of queue) for (let i = 0; i < item.count; i++) list.push(item.product);
  return list;
}

/** "3 labels + 1 extra to fill the row = 4", or "3 labels" when nothing is added. */
export function describeLabelTotal(r: Pick<LabelRows<unknown>, 'requested' | 'extra' | 'total'>): string {
  const n = (v: number) => `${v} label${v === 1 ? '' : 's'}`;
  return r.extra > 0 ? `${n(r.requested)} + ${r.extra} extra to fill the row = ${r.total}` : n(r.requested);
}

export const gapSchema = z
  .number({ error: 'Gap must be a number' })
  .min(GAP_LIMITS.min, `Gap must be at least ${GAP_LIMITS.min} mm`)
  .max(GAP_LIMITS.max, `Gap cannot exceed ${GAP_LIMITS.max} mm`)
  .transform((v) => Math.round(v * 10) / 10);

/** Checks a 2-across setup fits the printer; returns the problem, or null when it is fine. */
export function rollLayoutError(size: LabelSize, perRow: LabelsPerRow, gapMm: number): string | null {
  if (perRow === 1) return null;
  const page = rollPageSize(size, perRow, gapMm);
  if (page.widthMm > MAX_ROLL_PAGE_WIDTH_MM) {
    return `${perRow} labels of ${formatMm(size.widthMm)} mm plus the gap make ${formatMm(page.widthMm)} mm, wider than ${MAX_ROLL_PAGE_WIDTH_MM} mm`;
  }
  return null;
}

export const offsetSchema = z
  .number({ error: 'Offset must be a number' })
  .min(OFFSET_LIMITS.min, `Offset must be at least ${OFFSET_LIMITS.min} mm`)
  .max(OFFSET_LIMITS.max, `Offset cannot exceed ${OFFSET_LIMITS.max} mm`)
  .transform((v) => Math.round(v * 10) / 10);

/** Label print settings remembered on this computer. */
export interface LabelPrintPrefs {
  layout: LabelFormat;
  size: LabelSize;
  perRow: LabelsPerRow;
  gapMm: number;
  /** Moves everything printed 2 across right (+) or left (−), in mm. */
  offsetXMm: number;
  /** Moves everything printed 2 across down (+) or up (−), in mm. */
  offsetYMm: number;
}

export const LABEL_PREFS_STORAGE_KEY = 'pos_label_print_prefs';

/**
 * Reads remembered settings, keeping each part that is valid and falling back to the shop's
 * saved label size, 1 across and a 2.5 mm gap for anything missing or broken.
 */
export function parseLabelPrefs(raw: unknown, fallbackSize: LabelSize): LabelPrintPrefs {
  let data: unknown = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }
  const obj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const size = labelSizeSchema.safeParse(obj.size);
  const gap = gapSchema.safeParse(obj.gapMm);
  const offsetX = offsetSchema.safeParse(obj.offsetXMm);
  const offsetY = offsetSchema.safeParse(obj.offsetYMm);
  const prefs: LabelPrintPrefs = {
    layout: obj.layout === 'a4' ? 'a4' : 'thermal',
    size: size.success ? size.data : fallbackSize,
    perRow: obj.perRow === 2 ? 2 : 1,
    gapMm: gap.success ? gap.data : DEFAULT_GAP_MM,
    offsetXMm: offsetX.success ? offsetX.data : 0,
    offsetYMm: offsetY.success ? offsetY.data : 0,
  };
  // A remembered 2-across setup that no longer fits drops back to 1 across
  if (rollLayoutError(prefs.size, prefs.perRow, prefs.gapMm)) prefs.perRow = 1;
  return prefs;
}
