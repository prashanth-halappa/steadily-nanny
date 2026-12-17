/**
 * @module domains/schedule/utils/__tests__/weekCoverSummary.test
 *
 * The Schedule summary line ("36h confirmed · 3h asked · 4h not booked") and
 * the day-strip dots, from shifts + `buildCoverDays` output.
 */
import { describe, expect, it } from 'bun:test';
import type { Shift } from '@steadily-nanny/shared-types/schemas/shift.schema';
import { type CoverDays, NO_COVER } from '../coverDays';
import type { UncoveredWindowDisplay } from '../uncoveredDisplay';
import { weekCoverSummary } from '../weekCoverSummary';

const MON = '2026-08-03';
const TUE = '2026-08-04';
const WED = '2026-08-05';
const DATES = [MON, TUE, WED];

const iso = (date: string, h: number, m = 0) =>
  `${date}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;

let n = 0;
function shift(
  status: Shift['status'],
  date: string,
  startH: number,
  endH: number,
  overrides: Partial<Shift> = {}
): Shift {
  n += 1;
  return {
    id: `shift-${n}`,
    carer_id: 'carer',
    kind: 'extra',
    status,
    starts_at: iso(date, startH),
    ends_at: iso(date, endH),
    local_date: date,
    shift_children: [],
    ...overrides,
  } as unknown as Shift;
}

function win(
  date: string,
  startH: number,
  endH: number,
  childId = 'child-a'
): UncoveredWindowDisplay {
  return {
    childId,
    commitmentId: 'c',
    startsAt: iso(date, startH),
    endsAt: iso(date, endH),
    cause: 'none',
  } as unknown as UncoveredWindowDisplay;
}

function cover(partial: Partial<CoverDays>): CoverDays {
  return { ...NO_COVER, ...partial };
}

describe('weekCoverSummary', () => {
  it('confirmed and completed count as confirmed; cancelled/declined/draft count as nothing', () => {
    const s = weekCoverSummary({
      dates: DATES,
      shifts: [
        shift('confirmed', MON, 8, 12),
        shift('completed', MON, 13, 15),
        shift('cancelled', TUE, 8, 12),
        shift('declined', TUE, 8, 12),
        shift('draft', TUE, 8, 12),
      ],
      cover: NO_COVER,
      canViewCover: true,
    });
    expect(s.week).toEqual({ confirmedMin: 360, askedMin: 0, notBookedMin: 0 });
    expect(s.days.map(d => d.dayStatus)).toEqual(['covered', 'none', 'none']);
  });

  it('a pending shift or cover ask counts as asked', () => {
    const s = weekCoverSummary({
      dates: DATES,
      shifts: [
        shift('pending', MON, 8, 10),
        shift('pending', TUE, 8, 9, {
          kind: 'cover',
          cover_ask_expires_at: iso(TUE, 7),
        }),
      ],
      cover: NO_COVER,
      canViewCover: true,
    });
    expect(s.week.askedMin).toBe(180);
    expect(s.days[0]?.dayStatus).toBe('attention');
  });

  it('an awaiting (pending usual week) slice counts as asked', () => {
    const s = weekCoverSummary({
      dates: DATES,
      shifts: [],
      cover: cover({ awaitingByDay: { [WED]: [win(WED, 9, 12)] } }),
      canViewCover: true,
    });
    expect(s.days[2]).toMatchObject({ askedMin: 180, dayStatus: 'attention' });
  });

  it('a pending shift overlapping an awaiting slice is not double-counted', () => {
    const s = weekCoverSummary({
      dates: DATES,
      shifts: [shift('pending', MON, 8, 11)],
      cover: cover({ awaitingByDay: { [MON]: [win(MON, 10, 12)] } }),
      canViewCover: true,
    });
    expect(s.days[0]?.askedMin).toBe(240);
  });

  it('not booked is the union of unbooked windows (two children at once = one gap)', () => {
    const s = weekCoverSummary({
      dates: DATES,
      shifts: [shift('confirmed', TUE, 8, 9)],
      cover: cover({
        byDay: {
          [TUE]: [win(TUE, 9, 12, 'child-a'), win(TUE, 10, 13, 'child-b')],
        },
      }),
      canViewCover: true,
    });
    expect(s.days[1]).toMatchObject({
      confirmedMin: 60,
      notBookedMin: 240,
      dayStatus: 'attention',
    });
    expect(s.week.notBookedMin).toBe(240);
  });

  it('the nanny never gets a not-booked figure', () => {
    const s = weekCoverSummary({
      dates: DATES,
      shifts: [shift('confirmed', MON, 8, 12)],
      cover: cover({ byDay: { [TUE]: [win(TUE, 9, 12)] } }),
      canViewCover: false,
    });
    expect(s.week.notBookedMin).toBeNull();
    expect(s.days.every(d => d.notBookedMin === null)).toBe(true);
    expect(s.days[1]?.dayStatus).toBe('none');
  });

  it('a shift outside the dates is ignored', () => {
    const s = weekCoverSummary({
      dates: DATES,
      shifts: [shift('confirmed', '2026-08-10', 8, 12)],
      cover: NO_COVER,
      canViewCover: true,
    });
    expect(s.week.confirmedMin).toBe(0);
  });

  it('DST: minutes come from real instants (London spring-forward night is 3h not 4h)', () => {
    // 29 Mar 2026 Europe/London: local 00:00–04:00 = 00:00Z–03:00Z.
    const date = '2026-03-29';
    const s = weekCoverSummary({
      dates: [date],
      shifts: [
        {
          ...shift('confirmed', date, 0, 3),
        },
      ],
      cover: cover({ byDay: { [date]: [win(date, 3, 5)] } }),
      canViewCover: true,
    });
    expect(s.days[0]).toMatchObject({ confirmedMin: 180, notBookedMin: 120 });
  });
});
