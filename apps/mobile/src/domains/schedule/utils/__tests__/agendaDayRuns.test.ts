import { describe, expect, it } from 'bun:test';
import { agendaDayRuns } from '../agendaDayRuns';

const day = (
  date: string,
  signature: string | null,
  empty = false
): { date: string; signature: string | null; empty: boolean } => ({
  date,
  signature,
  empty,
});

describe('agendaDayRuns', () => {
  it('groups two or more consecutive days with the same signature', () => {
    expect(
      agendaDayRuns([
        day('2026-12-14', 'a'),
        day('2026-12-15', 'a'),
        day('2026-12-16', 'a'),
        day('2026-12-17', null),
      ])
    ).toEqual([
      { kind: 'group', dates: ['2026-12-14', '2026-12-15', '2026-12-16'] },
      { kind: 'day', date: '2026-12-17' },
    ]);
  });

  it('never groups a single day, or days with different signatures', () => {
    expect(
      agendaDayRuns([
        day('2026-12-14', 'a'),
        day('2026-12-15', 'b'),
        day('2026-12-16', 'b'),
      ])
    ).toEqual([
      { kind: 'day', date: '2026-12-14' },
      { kind: 'group', dates: ['2026-12-15', '2026-12-16'] },
    ]);
  });

  it('never groups across a calendar gap', () => {
    expect(
      agendaDayRuns([day('2026-12-14', 'a'), day('2026-12-16', 'a')])
    ).toEqual([
      { kind: 'day', date: '2026-12-14' },
      { kind: 'day', date: '2026-12-16' },
    ]);
  });

  it('collapses consecutive empty days into one run, even a single one', () => {
    expect(
      agendaDayRuns([
        day('2026-12-18', null),
        day('2026-12-19', null, true),
        day('2026-12-20', null, true),
        day('2026-12-21', 'a'),
        day('2026-12-22', null, true),
      ])
    ).toEqual([
      { kind: 'day', date: '2026-12-18' },
      { kind: 'empty', dates: ['2026-12-19', '2026-12-20'] },
      { kind: 'day', date: '2026-12-21' },
      { kind: 'empty', dates: ['2026-12-22'] },
    ]);
  });

  it('handles a month boundary as consecutive', () => {
    expect(
      agendaDayRuns([day('2026-11-30', 'a'), day('2026-12-01', 'a')])
    ).toEqual([{ kind: 'group', dates: ['2026-11-30', '2026-12-01'] }]);
  });
});
