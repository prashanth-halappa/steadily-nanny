/**
 * @module domains/schedule/utils/coverDays
 *
 * The display split of a span of days' uncovered care, shared by the
 * Schedule screen (agenda rows, summary, first-gap jump) and Today's "Rest of
 * the week". Pure: feed it the same query data and both read the same gaps.
 */
import type { HouseholdClosure } from '@steadily-nanny/shared-types/schemas/availability.schema';
import type { ChildCommitment } from '@steadily-nanny/shared-types/schemas/child.schema';
import type { Shift } from '@steadily-nanny/shared-types/schemas/shift.schema';
import {
  type AwaitingPattern,
  splitAwaiting,
  type UncoveredWindowDisplay,
  withCauses,
} from '@/src/domains/schedule/utils/uncoveredDisplay';
import { computeUncoveredWeek } from '@/src/domains/schedule/utils/uncoveredWeek';

export type CoverDays = {
  byDay: Record<string, UncoveredWindowDisplay[]>;
  awaitingByDay: Record<string, UncoveredWindowDisplay[]>;
  totalCount: number;
  awaitingCount: number;
};

export const NO_COVER: CoverDays = {
  byDay: {},
  awaitingByDay: {},
  totalCount: 0,
  awaitingCount: 0,
};

/**
 * `byDay`/`totalCount` are the UNBOOKED pieces only — the summary count,
 * first-gap jump and empty-state fold all speak about those. The slices a
 * pending ask covers drop out (a partial ask leaves its edges unbooked);
 * pending-PATTERN slices go to `awaitingByDay` and render as Pending, while
 * a pending SHIFT's slice is shown by the shift itself. Display only: the
 * server alarm still counts the whole window (S1).
 */
export function buildCoverDays(args: {
  dates: readonly string[];
  timeZone: string;
  commitments: readonly ChildCommitment[];
  shifts: readonly Shift[];
  closures: readonly HouseholdClosure[];
  pendingPattern: AwaitingPattern | null;
}): CoverDays {
  const shifts = [...args.shifts];
  const raw = computeUncoveredWeek({
    weekDates: args.dates,
    timezone: args.timeZone,
    commitments: args.commitments,
    shifts,
    closures: args.closures,
  });
  const result: CoverDays = {
    byDay: {},
    awaitingByDay: {},
    totalCount: 0,
    awaitingCount: 0,
  };
  for (const [date, windows] of Object.entries(raw.byDay)) {
    const { unbooked, awaiting } = splitAwaiting({
      windows,
      localDate: date,
      timezone: args.timeZone,
      commitments: args.commitments,
      shifts: shifts.filter(shift => shift.local_date === date),
      closures: args.closures,
      pendingPattern: args.pendingPattern,
    });
    result.byDay[date] = withCauses(unbooked, shifts);
    result.awaitingByDay[date] = withCauses(awaiting, shifts);
    result.totalCount += unbooked.length;
    result.awaitingCount += awaiting.length;
  }
  return result;
}
