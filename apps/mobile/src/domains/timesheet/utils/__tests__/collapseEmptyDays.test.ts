import { describe, expect, it } from 'bun:test';
import { collapseEmptyDays } from '../collapseEmptyDays';

const week: string[] = [
  '2026-08-03',
  '2026-08-04',
  '2026-08-05',
  '2026-08-06',
  '2026-08-07',
  '2026-08-08',
  '2026-08-09',
];
const shownSet =
  (...d: string[]) =>
  (date: string) =>
    d.includes(date);

describe('collapseEmptyDays', () => {
  it('collapses a trailing run (the mock week)', () => {
    const out = collapseEmptyDays({
      weekDates: week,
      isShown: shownSet(...week.slice(0, 4)),
    });
    expect(out).toHaveLength(5);
    expect(out[4]).toEqual({
      kind: 'empty',
      from: '2026-08-07',
      to: '2026-08-09',
      dates: week.slice(4),
    });
    expect(out[0]).toEqual({ kind: 'day', date: '2026-08-03' });
  });

  it('collapses an all-empty week into one run', () => {
    const out = collapseEmptyDays({ weekDates: week, isShown: () => false });
    expect(out).toEqual([
      {
        kind: 'empty',
        from: String(week[0]),
        to: String(week[6]),
        dates: week,
      },
    ]);
  });

  it('handles leading and middle runs; a shown day splits runs', () => {
    const out = collapseEmptyDays({
      weekDates: week,
      isShown: shownSet(String(week[2]), String(week[5])),
    });
    expect(out.map(i => i.kind)).toEqual([
      'empty',
      'day',
      'empty',
      'day',
      'empty',
    ]);
    expect(out[2]).toMatchObject({ from: week[3], to: week[4] });
  });

  it('a run of one has from === to', () => {
    const out = collapseEmptyDays({
      weekDates: week,
      isShown: (d: string) => d !== week[3],
    });
    expect(out[3]).toEqual({
      kind: 'empty',
      from: String(week[3]),
      to: String(week[3]),
      dates: [String(week[3])],
    });
  });
});
