/**
 * @module domains/timesheet/utils/collapseEmptyDays
 * Folds each maximal run of consecutive not-shown days into one `empty`
 * item. The caller decides what "shown" means (entries, today, unlogged-shift
 * prompt) so those days never collapse.
 */
export type DayListItem =
  | { kind: 'day'; date: string }
  | { kind: 'empty'; from: string; to: string; dates: string[] };

export function collapseEmptyDays({
  weekDates,
  isShown,
}: {
  weekDates: string[];
  isShown: (date: string) => boolean;
}): DayListItem[] {
  const items: DayListItem[] = [];
  let run: string[] = [];
  const flush = () => {
    const from = run[0];
    const to = run[run.length - 1];
    if (from !== undefined && to !== undefined) {
      items.push({ kind: 'empty', from, to, dates: run });
    }
    run = [];
  };
  for (const date of weekDates) {
    if (isShown(date)) {
      flush();
      items.push({ kind: 'day', date });
    } else {
      run.push(date);
    }
  }
  flush();
  return items;
}
