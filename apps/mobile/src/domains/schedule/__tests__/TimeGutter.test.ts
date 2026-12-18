/**
 * The agenda gutter must never wrap "3:00 PM" onto two lines ("3:00P" / "M"):
 * wide enough for a 12-hour label and single-line.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(
  join(__dirname, '../components/TimeGutter.tsx'),
  'utf8'
);

describe('TimeGutter', () => {
  it('is wide enough for a 12-hour time label', () => {
    const width = Number(/TIME_GUTTER_WIDTH = (\d+)/.exec(src)?.[1]);
    expect(width).toBeGreaterThanOrEqual(64);
  });

  it('keeps each time on one line', () => {
    expect(src.match(/numberOfLines=\{1\}/g)?.length).toBe(2);
  });
});
