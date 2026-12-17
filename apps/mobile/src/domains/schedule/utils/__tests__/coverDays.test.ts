/**
 * @module domains/schedule/utils/__tests__/coverDays.test
 *
 * `buildCoverDays` — extracted from ScheduleShiftsScreen so Today's "Rest of
 * the week" and the Schedule summary read the same split. Unbooked pieces go
 * to `byDay`, pending-pattern slices to `awaitingByDay`, a pending shift's
 * slice drops out of both (the shift row says Pending itself).
 */
import { describe, expect, it } from 'bun:test';
import type { ChildCommitment } from '@steadily-nanny/shared-types/schemas/child.schema';
import type { Shift } from '@steadily-nanny/shared-types/schemas/shift.schema';
import { buildCoverDays, NO_COVER } from '../coverDays';

const CHILD = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const COMMITMENT = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const TZ = 'America/New_York';
// Mon 3 + Tue 4 Aug 2026, New York (UTC-4): local 07:00 = 11:00Z.
const DATES = ['2026-08-03', '2026-08-04'];

const commitment = {
  id: COMMITMENT,
  child_id: CHILD,
  rrule: 'FREQ=WEEKLY;BYDAY=MO,TU',
  start_time: '07:00:00',
  end_time: '13:00:00',
  starts_on: null,
  ends_on: null,
  exdates: [],
} as unknown as ChildCommitment;

function makeShift(
  status: Shift['status'],
  date: string,
  startZ: number,
  endZ: number
): Shift {
  return {
    id: `shift-${date}-${status}`,
    carer_id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
    kind: 'extra',
    status,
    starts_at: `${date}T${String(startZ).padStart(2, '0')}:00:00.000Z`,
    ends_at: `${date}T${String(endZ).padStart(2, '0')}:00:00.000Z`,
    local_date: date,
    shift_children: [],
  } as unknown as Shift;
}

const base = {
  dates: DATES,
  timeZone: TZ,
  commitments: [commitment],
  closures: [],
  pendingPattern: null,
};

describe('buildCoverDays', () => {
  it('NO_COVER is the empty split', () => {
    expect(NO_COVER).toEqual({
      byDay: {},
      awaitingByDay: {},
      totalCount: 0,
      awaitingCount: 0,
    });
  });

  it('with no shifts, every care window is unbooked', () => {
    const cover = buildCoverDays({ ...base, shifts: [] });
    expect(cover.totalCount).toBe(2);
    expect(cover.awaitingCount).toBe(0);
    expect(cover.byDay['2026-08-03']?.[0]?.startsAt).toBe(
      '2026-08-03T11:00:00.000Z'
    );
    expect(cover.byDay['2026-08-03']?.[0]?.cause).toBeDefined();
  });

  it('a confirmed shift covers its day', () => {
    const cover = buildCoverDays({
      ...base,
      shifts: [makeShift('confirmed', '2026-08-03', 11, 17)],
    });
    expect(cover.byDay['2026-08-03'] ?? []).toEqual([]);
    expect(cover.totalCount).toBe(1);
  });

  it("a pending shift's slice is neither unbooked nor awaiting", () => {
    const cover = buildCoverDays({
      ...base,
      shifts: [makeShift('pending', '2026-08-03', 11, 14)],
    });
    expect(cover.byDay['2026-08-03']?.map(w => w.startsAt)).toEqual([
      '2026-08-03T14:00:00.000Z',
    ]);
    expect(cover.awaitingByDay['2026-08-03'] ?? []).toEqual([]);
  });

  it('a pending weekly ask moves its slice to awaiting', () => {
    const cover = buildCoverDays({
      ...base,
      shifts: [],
      pendingPattern: {
        dtstart: '2026-01-01',
        until: null,
        timezone: TZ,
        days: [
          { weekday: 1, start_time: '07:00', end_time: '13:00', children: [] },
        ],
      },
    });
    expect(cover.byDay['2026-08-03'] ?? []).toEqual([]);
    expect(cover.awaitingCount).toBe(1);
    expect(cover.totalCount).toBe(1);
  });
});
