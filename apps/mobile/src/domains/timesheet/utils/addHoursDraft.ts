/**
 * @module domains/timesheet/utils/addHoursDraft
 * Default for the Hours screen's standing "Add hours you worked" action.
 * Never a future time: the sheet's date field is capped at today and a
 * forward-dated entry would be a claim about hours not yet worked.
 */
export interface AddHoursDraft {
  date: string;
  start: string;
  end: string;
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const toHHMM = (min: number) => {
  const c = Math.max(0, min);
  return `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`;
};

/** `null` for a wholly future week (the action is hidden). */
export function defaultAddHoursDraft(
  weekDates: readonly string[],
  todayISO: string,
  nowLocalHHMM: string
): AddHoursDraft | null {
  const first = weekDates[0];
  if (!first || first > todayISO) return null;
  const nowMin = toMin(nowLocalHHMM);
  const inWeek = weekDates.includes(todayISO);
  if (inWeek && nowMin >= 17 * 60) {
    return { date: todayISO, start: '09:00', end: '17:00' };
  }
  const past = weekDates.filter(d => d < todayISO);
  const latest = past[past.length - 1];
  if (latest) return { date: latest, start: '09:00', end: '17:00' };
  // Today is the week's first day, before 17:00.
  const end = nowMin - (nowMin % 15);
  // ponytail: at 00:0x this is an empty range; the sheet's isEndAfterStart disables submit.
  const start = nowMin < 9 * 60 + 15 ? end - 15 : 9 * 60;
  return { date: todayISO, start: toHHMM(start), end: toHHMM(end) };
}
