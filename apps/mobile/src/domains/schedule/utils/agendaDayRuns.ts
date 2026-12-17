/**
 * @module domains/schedule/utils/agendaDayRuns
 *
 * Direction C's Agenda folds runs of days into one line:
 * - 2+ consecutive days with the same non-null `signature` (one plain,
 *   pill-free shift, identical carer/times/status/children) → a `group`,
 *   which the Agenda expands on tap back into per-day rows;
 * - consecutive days with nothing on them → one `empty` line.
 * The caller decides what is groupable (signature null = never) and what is
 * empty; today is always passed as neither, so it keeps its own header.
 */

export type AgendaDayRun =
  | { kind: 'day'; date: string }
  | { kind: 'group'; dates: string[] }
  | { kind: 'empty'; dates: string[] };

const DAY_MS = 86_400_000;

function isNextDay(prev: string, next: string): boolean {
  return (
    Date.parse(`${next}T00:00:00Z`) - Date.parse(`${prev}T00:00:00Z`) === DAY_MS
  );
}

export function agendaDayRuns(
  days: readonly { date: string; signature: string | null; empty: boolean }[]
): AgendaDayRun[] {
  const runs: AgendaDayRun[] = [];
  let i = 0;
  while (i < days.length) {
    const first = days[i];
    if (!first) break;
    let j = i + 1;
    const joins = (k: number) => {
      const prev = days[k - 1];
      const cur = days[k];
      if (!prev || !cur || !isNextDay(prev.date, cur.date)) return false;
      return first.empty
        ? cur.empty
        : first.signature !== null && cur.signature === first.signature;
    };
    while (j < days.length && joins(j)) j++;
    const dates = days.slice(i, j).map(d => d.date);
    if (first.empty) {
      runs.push({ kind: 'empty', dates });
    } else if (dates.length >= 2) {
      runs.push({ kind: 'group', dates });
    } else {
      runs.push({ kind: 'day', date: first.date });
    }
    i = j;
  }
  return runs;
}
