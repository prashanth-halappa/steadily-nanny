/**
 * @module domains/today/utils/restOfWeek
 *
 * Direction C's parent "Rest of the week" rows: tomorrow through the end of
 * the household's week, one row per shift ("Asked" when pending), per
 * unbooked window ("Not booked"), per pending usual-week slice ("Asked"),
 * and consecutive empty days folded into one "No care planned" row.
 *
 * Gaps come from `buildCoverDays` (docs/12-NEED-COVERAGE.md) — never
 * recomputed here — so Today and Schedule can never disagree about a gap.
 */
import type { Shift } from '@steadily-nanny/shared-types/schemas/shift.schema';
import { SCHEDULED_SHIFT_STATUSES } from '@steadily-nanny/shared-types/uncoveredCare';
import type { CoverDays } from '@/src/domains/schedule/utils/coverDays';
import type { UncoveredWindowDisplay } from '@/src/domains/schedule/utils/uncoveredDisplay';
import {
  getWeekDates,
  getWeekStartISO,
} from '@/src/domains/timesheet/utils/week';
import { localDateInZone } from '@/src/lib/localDate';

const SCHEDULED = new Set<string>(SCHEDULED_SHIFT_STATUSES);

export type RestOfWeekRow =
  | { kind: 'shift'; date: string; shift: Shift; asked: boolean }
  | { kind: 'gap'; date: string; window: UncoveredWindowDisplay }
  | { kind: 'awaiting'; date: string; window: UncoveredWindowDisplay }
  | { kind: 'empty'; fromDate: string; toDate: string };

/** Tomorrow → last day of the current household week (empty on that day). */
export function remainingWeekDates(
  timeZone: string,
  weekStartsOn: number,
  nowMs: number
): string[] {
  const now = new Date(nowMs);
  const today = localDateInZone(timeZone, now);
  return getWeekDates(getWeekStartISO(now, timeZone, weekStartsOn)).filter(
    date => date > today
  );
}

function startOf(row: RestOfWeekRow): string {
  if (row.kind === 'shift') return row.shift.starts_at;
  if (row.kind === 'empty') return '';
  return row.window.startsAt;
}

export function buildRestOfWeekRows(args: {
  dates: readonly string[];
  shifts: readonly Shift[];
  cover: CoverDays;
}): RestOfWeekRow[] {
  const rows: RestOfWeekRow[] = [];
  let emptyFrom: string | null = null;
  let emptyTo: string | null = null;
  const flushEmpty = () => {
    if (emptyFrom && emptyTo) {
      rows.push({ kind: 'empty', fromDate: emptyFrom, toDate: emptyTo });
    }
    emptyFrom = null;
    emptyTo = null;
  };

  for (const date of args.dates) {
    const day: RestOfWeekRow[] = [
      ...args.shifts
        .filter(s => s.local_date === date && SCHEDULED.has(s.status))
        .map(shift => ({
          kind: 'shift' as const,
          date,
          shift,
          asked: shift.status === 'pending',
        })),
      ...(args.cover.byDay[date] ?? []).map(window => ({
        kind: 'gap' as const,
        date,
        window,
      })),
      ...(args.cover.awaitingByDay[date] ?? []).map(window => ({
        kind: 'awaiting' as const,
        date,
        window,
      })),
    ].sort((a, b) => startOf(a).localeCompare(startOf(b)));

    if (day.length === 0) {
      emptyFrom = emptyFrom ?? date;
      emptyTo = date;
      continue;
    }
    flushEmpty();
    rows.push(...day);
  }
  flushEmpty();
  return rows;
}
