/**
 * @module domains/timesheet/utils/unloggedShifts
 * Past scheduled shifts of one carer that no time entry covers. The
 * "covered" rule is `ClockInCard.shiftIsCovered`'s: any live entry of hers
 * overlapping the shift window; a running entry counts through to now.
 */
import type { Shift } from '@steadily-nanny/shared-types/schemas/shift.schema';
import type { TimeEntry } from '@steadily-nanny/shared-types/schemas/timesheet.schema';
import { COVERING_SHIFT_STATUSES } from '@steadily-nanny/shared-types/uncoveredCare';

/** Default statuses: a claim "not logged yet" must be about a shift that is really booked. */
const DEFAULT_STATUSES: readonly string[] = COVERING_SHIFT_STATUSES;

const liveEntriesOf = (entries: readonly TimeEntry[], carerId: string) =>
  entries.filter(e => e.carer_id === carerId && e.status !== 'voided');

function isCovered(shift: Shift, live: readonly TimeEntry[], nowMs: number) {
  const s = Date.parse(shift.starts_at);
  const en = Date.parse(shift.ends_at);
  return live.some(e => {
    if (e.clock_in_at === null) return false;
    const eIn = Date.parse(e.clock_in_at);
    const eOut = e.clock_out_at ? Date.parse(e.clock_out_at) : nowMs;
    return eIn < en && eOut > s;
  });
}

const byStart = (a: Shift, b: Shift) =>
  Date.parse(a.starts_at) - Date.parse(b.starts_at);

/** Ended, uncovered shifts of hers (per-shift; what Today needs). */
export function unloggedShifts(
  shifts: readonly Shift[],
  entries: readonly TimeEntry[],
  carerId: string,
  nowMs: number,
  statuses: readonly string[] = DEFAULT_STATUSES
): Shift[] {
  const live = liveEntriesOf(entries, carerId);
  return shifts
    .filter(
      s =>
        s.carer_id === carerId &&
        statuses.includes(s.status) &&
        Date.parse(s.ends_at) <= nowMs &&
        !isCovered(s, live, nowMs)
    )
    .sort(byStart);
}

/**
 * The above, limited to days with no live entry of hers: the only claim that
 * is never false on the ledger (an off-schedule entry must not sit under a
 * "not logged yet" line).
 */
export function shiftsOnEmptyDays(
  shifts: readonly Shift[],
  entries: readonly TimeEntry[],
  carerId: string,
  nowMs: number,
  statuses: readonly string[] = DEFAULT_STATUSES
): Shift[] {
  const days = new Set(liveEntriesOf(entries, carerId).map(e => e.local_date));
  return unloggedShifts(shifts, entries, carerId, nowMs, statuses).filter(
    s => !days.has(s.local_date)
  );
}

/** Deep-link lookup: one of her uncovered shifts by id, WITHOUT the "ended" test (server already decided). */
export function findUncoveredShiftById(
  shifts: readonly Shift[],
  entries: readonly TimeEntry[],
  carerId: string,
  shiftId: string,
  statuses: readonly string[] = DEFAULT_STATUSES
): Shift | null {
  const live = liveEntriesOf(entries, carerId);
  const s = shifts.find(
    x =>
      x.id === shiftId && x.carer_id === carerId && statuses.includes(x.status)
  );
  // Running entries count to "now"; the deep link has no clock, so use the wall clock.
  return s && !isCovered(s, live, Date.now()) ? s : null;
}
