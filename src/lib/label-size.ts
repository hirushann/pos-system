import { z } from 'zod';

/** Roll-label size in millimetres, saved in Settings so every computer prints the same. */
export interface LabelSize {
  widthMm: number;
  heightMm: number;
}

export const DEFAULT_LABEL_SIZE: LabelSize = { widthMm: 50, heightMm: 25 };

/** Common thermal roll label sizes (width × height). */
export const LABEL_PRESETS: LabelSize[] = [
  { widthMm: 30, heightMm: 20 },
  { widthMm: 38, heightMm: 25 },
  { widthMm: 40, heightMm: 30 },
  { widthMm: 50, heightMm: 25 },
  { widthMm: 50, heightMm: 30 },
  { widthMm: 60, heightMm: 40 },
  { widthMm: 100, heightMm: 50 },
];

// Smallest a Code 128 label stays scannable; largest common desktop label printers take
export const LABEL_LIMITS = { minWidth: 20, maxWidth: 110, minHeight: 10, maxHeight: 100 } as const;

const mm = (min: number, max: number, name: string) =>
  z
    .number({ error: `${name} must be a number` })
    .min(min, `${name} must be at least ${min} mm`)
    .max(max, `${name} cannot exceed ${max} mm`)
    .transform((v) => Math.round(v * 10) / 10);

export const labelSizeSchema = z.object({
  widthMm: mm(LABEL_LIMITS.minWidth, LABEL_LIMITS.maxWidth, 'Width'),
  heightMm: mm(LABEL_LIMITS.minHeight, LABEL_LIMITS.maxHeight, 'Height'),
});

/** Reads a stored size, falling back to 50 × 25 mm when missing or invalid. */
export function parseLabelSize(raw: unknown): LabelSize {
  const parsed = labelSizeSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_LABEL_SIZE;
}

export const formatLabelSize = (s: LabelSize) => `${s.widthMm} × ${s.heightMm} mm`;

export const sameLabelSize = (a: LabelSize, b: LabelSize) =>
  a.widthMm === b.widthMm && a.heightMm === b.heightMm;
