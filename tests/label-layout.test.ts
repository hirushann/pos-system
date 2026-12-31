import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GAP_MM,
  TWO_UP_PRESETS,
  describeLabelTotal,
  alignmentTestSize,
  expandQueue,
  groupLabelRows,
  offsetSchema,
  parseLabelPrefs,
  rollLayoutError,
  rollPageSize,
} from '@/src/lib/label-layout';
import { DEFAULT_LABEL_SIZE, labelSizeSchema } from '@/src/lib/label-size';

const queue = (...items: Array<[string, number]>) => expandQueue(items.map(([product, count]) => ({ product, count })));

describe('roll page size', () => {
  it('is one row of stickers plus the gaps between them', () => {
    expect(rollPageSize({ widthMm: 50, heightMm: 24 }, 2, 2.5)).toEqual({ widthMm: 102.5, heightMm: 24 });
    expect(rollPageSize({ widthMm: 38, heightMm: 25 }, 2, 0)).toEqual({ widthMm: 76, heightMm: 25 });
  });

  it('ignores the gap with 1 label per row', () => {
    expect(rollPageSize({ widthMm: 50, heightMm: 25 }, 1, 2.5)).toEqual({ widthMm: 50, heightMm: 25 });
  });

  it('offers the 50 x 24 mm 2-across preset as 102.5 x 24 mm', () => {
    const [p] = TWO_UP_PRESETS;
    expect(p).toEqual({ widthMm: 50, heightMm: 24, perRow: 2, gapMm: 2.5 });
    expect(labelSizeSchema.safeParse(p).success).toBe(true);
    expect(rollPageSize(p, p.perRow, p.gapMm)).toEqual({ widthMm: 102.5, heightMm: 24 });
    expect(rollLayoutError(p, p.perRow, p.gapMm)).toBeNull();
  });

  it('refuses 2 across wider than the printer', () => {
    expect(rollLayoutError({ widthMm: 60, heightMm: 40 }, 2, 2.5)).toMatch(/122\.5 mm, wider than 110 mm/);
    expect(rollLayoutError({ widthMm: 100, heightMm: 50 }, 1, 2.5)).toBeNull();
  });
});

describe('alignment test', () => {
  it('draws a 46 x 20 mm box and a 40 mm ruler on a 50 x 24 mm sticker', () => {
    expect(alignmentTestSize({ widthMm: 50, heightMm: 24 })).toEqual({ boxW: 46, boxH: 20, ruler: 40 });
  });

  it('keeps the ruler inside the box on narrow stickers', () => {
    expect(alignmentTestSize({ widthMm: 30, heightMm: 20 })).toEqual({ boxW: 26, boxH: 16, ruler: 20 });
  });
});

describe('2 labels per row', () => {
  const pages = (rows: string[][]) => rows.map((r) => r.join(' '));

  it('1 label prints 2 on 1 page', () => {
    const r = groupLabelRows(queue(['A', 1]), 2);
    expect(r).toMatchObject({ requested: 1, extra: 1, total: 2 });
    expect(pages(r.rows)).toEqual(['A A']);
  });

  it('2 labels print 2 on 1 page', () => {
    const r = groupLabelRows(queue(['A', 2]), 2);
    expect(r).toMatchObject({ requested: 2, extra: 0, total: 2 });
    expect(pages(r.rows)).toEqual(['A A']);
  });

  it('3 of A + 1 of B prints 4 on 2 pages, filling across products', () => {
    const r = groupLabelRows(queue(['A', 3], ['B', 1]), 2);
    expect(r).toMatchObject({ requested: 4, extra: 0, total: 4 });
    expect(pages(r.rows)).toEqual(['A A', 'A B']);
  });

  it('3 of A + 2 of B prints 6 on 3 pages, the last B copied once', () => {
    const r = groupLabelRows(queue(['A', 3], ['B', 2]), 2);
    expect(r).toMatchObject({ requested: 5, extra: 1, total: 6 });
    expect(pages(r.rows)).toEqual(['A A', 'A B', 'B B']);
  });

  it('20 labels print 20 on 10 pages', () => {
    const r = groupLabelRows(queue(['A', 7], ['B', 13]), 2);
    expect(r).toMatchObject({ requested: 20, extra: 0, total: 20 });
    expect(r.rows).toHaveLength(10);
    expect(r.rows.every((row) => row.length === 2)).toBe(true);
  });

  it('does not change the queue counts it was given', () => {
    const items = [{ product: 'A', count: 3 }];
    const labels = expandQueue(items);
    groupLabelRows(labels, 2);
    expect(items).toEqual([{ product: 'A', count: 3 }]);
    expect(labels).toEqual(['A', 'A', 'A']);
  });

  it('describes the real total', () => {
    expect(describeLabelTotal(groupLabelRows(queue(['A', 3]), 2))).toBe('3 labels + 1 extra to fill the row = 4');
    expect(describeLabelTotal(groupLabelRows(queue(['A', 4]), 2))).toBe('4 labels');
    expect(describeLabelTotal(groupLabelRows(queue(['A', 1]), 2))).toBe('1 label + 1 extra to fill the row = 2');
  });

  it('prints nothing for an empty queue', () => {
    expect(groupLabelRows([], 2)).toEqual({ rows: [], requested: 0, extra: 0, total: 0 });
  });
});

describe('1 label per row (unchanged)', () => {
  it('puts each label on its own page with nothing added', () => {
    const r = groupLabelRows(queue(['A', 3], ['B', 2]), 1);
    expect(r).toMatchObject({ requested: 5, extra: 0, total: 5 });
    expect(r.rows).toEqual([['A'], ['A'], ['A'], ['B'], ['B']]);
  });
});

describe('remembered print settings', () => {
  const shopSize = { widthMm: 50, heightMm: 25 };

  it('come back the same after a reload', () => {
    const prefs = {
      layout: 'thermal',
      size: { widthMm: 50, heightMm: 24 },
      perRow: 2,
      gapMm: 2.5,
      offsetXMm: 1.5,
      offsetYMm: -0.5,
    } as const;
    expect(parseLabelPrefs(JSON.stringify(prefs), shopSize)).toEqual(prefs);
    expect(parseLabelPrefs(JSON.stringify({ ...prefs, layout: 'a4' }), shopSize).layout).toBe('a4');
  });

  it('fall back safely when missing or broken', () => {
    const fallback = { layout: 'thermal', size: shopSize, perRow: 1, gapMm: DEFAULT_GAP_MM, offsetXMm: 0, offsetYMm: 0 };
    expect(parseLabelPrefs(null, shopSize)).toEqual(fallback);
    expect(parseLabelPrefs('not json{', shopSize)).toEqual(fallback);
    expect(
      parseLabelPrefs({ layout: 'roll', size: { widthMm: 5 }, perRow: 3, gapMm: -1, offsetXMm: 9, offsetYMm: 'up' }, shopSize),
    ).toEqual(fallback);
    expect(parseLabelPrefs(undefined, DEFAULT_LABEL_SIZE).size).toEqual(DEFAULT_LABEL_SIZE);
  });

  it('keep the valid parts of a partly broken save', () => {
    expect(parseLabelPrefs({ perRow: 2, gapMm: 'x', size: { widthMm: 50, heightMm: 24 } }, shopSize)).toEqual({
      layout: 'thermal',
      size: { widthMm: 50, heightMm: 24 },
      perRow: 2,
      gapMm: DEFAULT_GAP_MM,
      offsetXMm: 0,
      offsetYMm: 0,
    });
  });

  it('round offsets to 0.1 mm and refuse more than 5 mm', () => {
    expect(parseLabelPrefs({ offsetXMm: -1.26, offsetYMm: 0.04 }, shopSize)).toMatchObject({ offsetXMm: -1.3, offsetYMm: 0 });
    expect(offsetSchema.safeParse(5.1).success).toBe(false);
    expect(offsetSchema.safeParse(-5).success).toBe(true);
  });

  it('drop back to 1 across when a saved 2-across setup is too wide', () => {
    expect(parseLabelPrefs({ size: { widthMm: 60, heightMm: 40 }, perRow: 2, gapMm: 2.5 }, shopSize).perRow).toBe(1);
  });
});
