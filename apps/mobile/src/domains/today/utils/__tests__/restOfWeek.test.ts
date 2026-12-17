import { describe, expect, it } from 'bun:test';
import { NO_COVER } from '@/src/domains/schedule/utils/coverDays';
import { buildRestOfWeekRows, remainingWeekDates } from '../restOfWeek';

const DATES = ['2026-12-18', '2026-12-19', '2026-12-20'];

function shift(over: Record<string, unknown>) {
  return {
    id: 's1',
    kind: 'regular',
    carer_id: 'c1',
    status: 'confirmed',
    local_date: '2026-12-18',
    starts_at: '2026-12-18T18:00:00.000Z',
    ends_at: '2026-12-18T21:00:00.000Z',
    ...over,
  } as never;
}

const GAP = {
  childId: 'k1',
  commitmentId: 'cm1',
  startsAt: '2026-12-18T09:00:00.000Z',
  endsAt: '2026-12-18T13:00:00.000Z',
  cause: 'nothingScheduled',
} as never;

describe('remainingWeekDates', () => {
  it('is tomorrow through the last day of the household week', () => {
    // Thu 17 Dec 2026, Monday-start week → Fri, Sat, Sun.
    expect(
      remainingWeekDates('UTC', 1, Date.parse('2026-12-17T10:00:00Z'))
    ).toEqual(DATES);
  });

  it('is empty on the last day of the week', () => {
    expect(
      remainingWeekDates('UTC', 1, Date.parse('2026-12-20T10:00:00Z'))
    ).toEqual([]);
  });
});

describe('buildRestOfWeekRows', () => {
  it('orders a day’s gap and shifts by start, and folds empty days into one range', () => {
    const rows = buildRestOfWeekRows({
      dates: DATES,
      shifts: [shift({ status: 'pending' })],
      cover: { ...NO_COVER, byDay: { '2026-12-18': [GAP] } },
    });
    expect(rows.map(r => r.kind)).toEqual(['gap', 'shift', 'empty']);
    expect(rows[1]).toMatchObject({ kind: 'shift', asked: true });
    expect(rows[2]).toMatchObject({
      kind: 'empty',
      fromDate: '2026-12-19',
      toDate: '2026-12-20',
    });
  });

  it('never lists a cancelled or declined shift, nor one outside the dates', () => {
    const rows = buildRestOfWeekRows({
      dates: DATES,
      shifts: [
        shift({ id: 'a', status: 'cancelled' }),
        shift({ id: 'b', status: 'declined' }),
        shift({ id: 'c', local_date: '2026-12-17' }),
      ],
      cover: NO_COVER,
    });
    expect(rows).toEqual([
      { kind: 'empty', fromDate: '2026-12-18', toDate: '2026-12-20' },
    ]);
  });

  it('shows a pending usual-week slice as asked, not as not booked', () => {
    const rows = buildRestOfWeekRows({
      dates: ['2026-12-18'],
      shifts: [],
      cover: { ...NO_COVER, awaitingByDay: { '2026-12-18': [GAP] } },
    });
    expect(rows).toEqual([
      { kind: 'awaiting', date: '2026-12-18', window: GAP },
    ]);
  });
});
