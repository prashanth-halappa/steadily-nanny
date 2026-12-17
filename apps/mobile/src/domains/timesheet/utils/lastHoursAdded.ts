/**
 * @module domains/timesheet/utils/lastHoursAdded
 *
 * "Last hours added Fri 11 Dec, 18:04" on the Hours status card. There is no
 * "Sent" stamp (no submit step), so the honest fact is the newest
 * non-voided entry's `created_at`. Compared as instants: the wire spells the
 * same instant more than one way ("Z" vs "+00:00").
 */
export function lastHoursAddedAt(
  entries: readonly { created_at: string; status: string }[]
): string | null {
  let best: string | null = null;
  for (const entry of entries) {
    if (entry.status === 'voided') continue;
    if (best === null || Date.parse(entry.created_at) > Date.parse(best)) {
      best = entry.created_at;
    }
  }
  return best;
}
