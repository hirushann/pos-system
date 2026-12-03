import { describe, expect, it } from 'vitest';
import { DEFAULT_LABEL_SIZE, LABEL_PRESETS, labelSizeSchema, parseLabelSize } from '@/src/lib/label-size';

describe('label size', () => {
  it('uses 50 x 25 mm when nothing (or junk) is saved', () => {
    expect(parseLabelSize(null)).toEqual(DEFAULT_LABEL_SIZE);
    expect(parseLabelSize({ widthMm: 'wide' })).toEqual(DEFAULT_LABEL_SIZE);
    expect(parseLabelSize({ widthMm: 5, heightMm: 25 })).toEqual(DEFAULT_LABEL_SIZE);
  });

  it('keeps a valid saved size, rounded to 0.1 mm', () => {
    expect(parseLabelSize({ widthMm: 40, heightMm: 30 })).toEqual({ widthMm: 40, heightMm: 30 });
    expect(labelSizeSchema.parse({ widthMm: 38.123, heightMm: 25.06 })).toEqual({ widthMm: 38.1, heightMm: 25.1 });
  });

  it('refuses sizes outside what a roll label printer takes', () => {
    expect(labelSizeSchema.safeParse({ widthMm: 19, heightMm: 25 }).success).toBe(false);
    expect(labelSizeSchema.safeParse({ widthMm: 50, heightMm: 101 }).success).toBe(false);
    expect(labelSizeSchema.safeParse({ widthMm: Number.NaN, heightMm: 25 }).success).toBe(false);
  });

  it('only offers presets that pass validation', () => {
    for (const p of LABEL_PRESETS) expect(labelSizeSchema.safeParse(p).success).toBe(true);
  });
});
