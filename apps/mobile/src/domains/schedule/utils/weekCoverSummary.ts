/**
 * @module domains/schedule/utils/weekCoverSummary
 *
 * The Schedule summary ("36h confirmed · 3h asked · 4h not booked") and the
 * day-strip dot per day, from the week's shifts and `buildCoverDays` output.
 * Pure, minutes from real instants (a DST day is as long as it really is).
 *
 * - confirmed: `confirmed`/`completed` shifts, summed (two carers at once is
 *   two people's hours — the same sum the week total uses).
 * - asked: pending shifts (incl. cover asks) ∪ awaiting pending-usual-week
 *   slices, as an interval union so an overlap is counted once.
 * - not booked: the union of the day's unbooked windows (two children
 *   uncovered at once is one gap, not two). `buildCoverDays` already drops a
 *   pending shift's slice from these, so asked and not booked never overlap.
 *   `null` when the viewer may not see cover (the nanny — NEED-COVERAGE §7).
 */
import type { Shift } from '@steadily-nanny/shared-types/schemas/shift.schema';
import type { CoverDays } from '@/src/domains/schedule/utils/coverDays';
import { shiftMinutes } from '@/src/domains/schedule/utils/shiftGrouping';

export type DayCoverStatus = 'covered' | 'attention' | 'none';

export interface CoverMinutes {
  confirmedMin: number;
  askedMin: number;
  /** `null` = not the viewer's to know (never render as 0). */
  notBookedMin: number | null;
}

export interface DayCoverSummary extends CoverMinutes {
  date: string;
  /** attention = something asked or not booked; covered = confirmed time
   * and nothing open; none = nothing planned. */
  dayStatus: DayCoverStatus;
}

export interface WeekCoverSummary {
  days: DayCoverSummary[];
  week: CoverMinutes;
}

const CONFIRMED = new Set<Shift['status']>(['confirmed', 'completed']);

type Interval = { startsAt: string; endsAt: string };

/** Whole minutes covered by the union of `intervals`. */
function unionMinutes(intervals: readonly Interval[]): number {
  const spans = intervals
    .map(i => [Date.parse(i.startsAt), Date.parse(i.endsAt)] as const)
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curStart = Number.NaN;
  let curEnd = Number.NaN;
  for (const [s, e] of spans) {
    if (Number.isNaN(curEnd) || s > curEnd) {
      if (!Number.isNaN(curEnd)) total += curEnd - curStart;
      curStart = s;
      curEnd = e;
    } else {
      curEnd = Math.max(curEnd, e);
    }
  }
  if (!Number.isNaN(curEnd)) total += curEnd - curStart;
  return Math.round(total / 60000);
}

export function weekCoverSummary(args: {
  dates: readonly string[];
  shifts: readonly Shift[];
  cover: CoverDays;
  /** `canViewParentSchedule(role)` — false gets `notBookedMin: null`. */
  canViewCover: boolean;
}): WeekCoverSummary {
  const days = args.dates.map((date): DayCoverSummary => {
    const dayShifts = args.shifts.filter(s => s.local_date === date);
    const confirmedMin = dayShifts
      .filter(s => CONFIRMED.has(s.status))
      .reduce((sum, s) => sum + shiftMinutes(s), 0);
    const askedMin = unionMinutes([
      ...dayShifts
        .filter(s => s.status === 'pending')
        .map(s => ({ startsAt: s.starts_at, endsAt: s.ends_at })),
      ...(args.cover.awaitingByDay[date] ?? []),
    ]);
    const notBookedMin = args.canViewCover
      ? unionMinutes(args.cover.byDay[date] ?? [])
      : null;
    const dayStatus: DayCoverStatus =
      askedMin > 0 || (notBookedMin ?? 0) > 0
        ? 'attention'
        : confirmedMin > 0
          ? 'covered'
          : 'none';
    return { date, confirmedMin, askedMin, notBookedMin, dayStatus };
  });
  const sum = (pick: (d: DayCoverSummary) => number) =>
    days.reduce((total, d) => total + pick(d), 0);
  return {
    days,
    week: {
      confirmedMin: sum(d => d.confirmedMin),
      askedMin: sum(d => d.askedMin),
      notBookedMin: args.canViewCover ? sum(d => d.notBookedMin ?? 0) : null,
    },
  };
}
