/**
 * Missed-hours nudge.
 *
 * One push to the nanny per shift that ended without any hours logged, deep
 * linking to the prefilled add-hours sheet. Registered in `scheduled.ts`
 * `CRON_JOBS` as `17 * * * *` (hourly; Workers has one every-minute trigger
 * and the registry matches each job's own expression); also reachable as
 * POST `/api/jobs/missed-hours-nudge`.
 *
 * WINDOW: `ends_at + 45min <= now < ends_at + 36h`. The lower bound lets her
 * leave and the details stay fresh; the upper bound drops a nudge whose answer
 * stopped being useful. Both are re-applied in-process on top of the query.
 * Instants compare with `julianday()` in SQL, because rows imported at the D1
 * cutover may be spelled `+00:00` and text order is not time order.
 *
 * HOURS FLOOR: only while the HOUSEHOLD-local hour is in `[08:00, 21:00)`. A
 * user with no quiet-hours preference has none, and a 02:45 buzz would be
 * wrong. A suppressed candidate is simply retried on later ticks.
 *
 * WHO: `confirmed` and `completed` shifts with a carer who is an ACTIVE
 * `nanny` member of the household (not a helper, not a removed member).
 *
 * DROPPED when: she has any non-voided time entry on the shift's local date in
 * that household (date-based on purpose, not noShowJob's clock-in
 * tolerance; a `shift_id` link on a different date is not consulted: a nanny who logged 2h of a 9h shift can see
 * and fix it in the app; a split shift day is silenced by one entry, an
 * accepted limit); she has confirmed time off overlapping the shift; or that
 * week's timesheet is already `approved`. A shift whose cancel request was
 * declined IS still nudged: the push goes to her, names no one, and helps her
 * get paid for a shift that stood.
 *
 * CLAIM: `push_reminder_log`, key `missed_hours:<shiftId>`, no date segment,
 * so one push per shift ever. Claim/confirm/release ordering is
 * `reminderJob.claimAndSend`'s.
 *
 * LOOKUPS are batched (a handful of queries per run, not per shift), each
 * `IN (...)` chunked under D1's 100-bound-parameter cap.
 *
 * @module jobs/missedHoursNudgeJob
 */

import { weekStartOfLocalDate } from '@steadily-nanny/shared-types/payPeriod';
import {
  HOUSEHOLD_MEMBER_STATUSES,
  HOUSEHOLD_ROLES,
} from '@steadily-nanny/shared-types/schemas/household.schema';
import { PUSH_NOTIFICATION_TYPES } from '@steadily-nanny/shared-types/schemas/notification.schema';
import { SHIFT_STATUSES } from '@steadily-nanny/shared-types/schemas/shift.schema';
import { and, eq, gte, inArray, isNotNull, lte, ne, sql } from 'drizzle-orm';
import { chunk } from '../db/chunk';
import { db } from '../db/client';
import {
  carerTimeOff,
  householdMembers,
  households,
  shifts,
  timeEntries,
  timesheets,
  userProfiles,
} from '../db/schema';
import { createNotificationI18n } from '../domains/notification/i18n';
import { ReminderLogRepository } from '../domains/notification/repositories/reminderLogRepository';
import { addDays } from '../domains/pay/utils/localDateSpan';
import { DatabaseError } from '../errors';
import { logger } from '../middlewares/logger';
import {
  claimAndSend,
  defaultPushService,
  emptyRuleStats,
  getLocalClock,
  type ReminderJobClock,
  type ReminderLogClaim,
  type ReminderPushService,
  type ReminderRuleStats,
} from './reminderJob';

const NUDGE_DELAY_MS = 45 * 60 * 1000;
const NUDGE_CUTOFF_MS = 36 * 60 * 60 * 1000;
const FLOOR_HOUR = 8;
const CEILING_HOUR = 21;

export interface MissedHoursCandidate {
  id: string;
  household_id: string;
  carer_id: string;
  starts_at: string;
  ends_at: string;
  local_date: string;
  timezone: string;
  /** Household-local week key, same as `timesheets.week_start`. */
  week_start: string;
  /** The carer's `preferred_locale`; unknown values fall back to English. */
  locale: string | null;
}

export interface MissedHoursCandidateSource {
  /** Shifts that pass every drop rule except the in-process clock checks. */
  listCandidates(now: Date): Promise<MissedHoursCandidate[]>;
}

export interface MissedHoursNudgeResult {
  nudge: ReminderRuleStats;
  errorCount: number;
  message: string;
}

export function buildMissedHoursKey(shiftId: string): string {
  return `missed_hours:${shiftId}`;
}

function dbError(what: string, error: unknown): DatabaseError {
  return new DatabaseError(what, 'DATABASE_ERROR', {
    details: error instanceof Error ? error.message : String(error),
  });
}

/** Run `query` over chunks of `ids` and concatenate the rows. */
async function inChunks<T>(
  ids: string[],
  query: (page: string[]) => Promise<T[]>
): Promise<T[]> {
  return (await Promise.all(chunk(ids).map(query))).flat();
}

class DefaultMissedHoursCandidateSource implements MissedHoursCandidateSource {
  async listCandidates(now: Date): Promise<MissedHoursCandidate[]> {
    const latestEnd = new Date(now.getTime() - NUDGE_DELAY_MS).toISOString();
    const earliestEnd = new Date(now.getTime() - NUDGE_CUTOFF_MS).toISOString();

    let found: Array<{
      id: string;
      household_id: string;
      carer_id: string | null;
      starts_at: string;
      ends_at: string;
      local_date: string;
      timezone: string;
    }>;
    try {
      found = await db
        .select({
          id: shifts.id,
          household_id: shifts.household_id,
          carer_id: shifts.carer_id,
          starts_at: shifts.starts_at,
          ends_at: shifts.ends_at,
          local_date: shifts.local_date,
          timezone: shifts.timezone,
        })
        .from(shifts)
        .where(
          and(
            inArray(shifts.status, [
              SHIFT_STATUSES.CONFIRMED,
              SHIFT_STATUSES.COMPLETED,
            ]),
            isNotNull(shifts.carer_id),
            sql`julianday(${shifts.ends_at}) <= julianday(${latestEnd})`,
            sql`julianday(${shifts.ends_at}) > julianday(${earliestEnd})`
          )
        );
    } catch (error) {
      throw dbError('Failed to list missed-hours candidates', error);
    }
    if (found.length === 0) {
      return [];
    }

    const carerIds = [...new Set(found.map(s => s.carer_id as string))];
    const householdIds = [...new Set(found.map(s => s.household_id))];
    const dates = found.map(s => s.local_date).sort();
    const minDate = dates[0] as string;
    const maxDate = dates[dates.length - 1] as string;
    // By instant: rows may be spelled `Z` or `+00:00`, and text order is not time order.
    const minStart = new Date(
      Math.min(...found.map(s => Date.parse(s.starts_at)))
    ).toISOString();
    // A shift's week starts at most 6 days before its local date.
    const minWeekStart = addDays(minDate, -7);

    const [hh, profiles, members, entries, timeOff, approved] =
      await Promise.all([
        inChunks(householdIds, page =>
          db
            .select({
              id: households.id,
              week_starts_on: households.week_starts_on,
            })
            .from(households)
            .where(inArray(households.id, page))
        ),
        inChunks(carerIds, page =>
          db
            .select({
              user_id: userProfiles.user_id,
              locale: userProfiles.preferred_locale,
            })
            .from(userProfiles)
            .where(inArray(userProfiles.user_id, page))
        ),
        inChunks(carerIds, page =>
          db
            .select({
              user_id: householdMembers.user_id,
              household_id: householdMembers.household_id,
            })
            .from(householdMembers)
            .where(
              and(
                inArray(householdMembers.user_id, page),
                eq(householdMembers.role, HOUSEHOLD_ROLES.NANNY),
                eq(householdMembers.status, HOUSEHOLD_MEMBER_STATUSES.ACTIVE)
              )
            )
        ),
        inChunks(carerIds, page =>
          db
            .select({
              carer_id: timeEntries.carer_id,
              household_id: timeEntries.household_id,
              local_date: timeEntries.local_date,
            })
            .from(timeEntries)
            .where(
              and(
                inArray(timeEntries.carer_id, page),
                ne(timeEntries.status, 'voided'),
                gte(timeEntries.local_date, minDate),
                lte(timeEntries.local_date, maxDate)
              )
            )
        ),
        inChunks(carerIds, page =>
          db
            .select({
              user_id: carerTimeOff.user_id,
              starts_at: carerTimeOff.starts_at,
              ends_at: carerTimeOff.ends_at,
            })
            .from(carerTimeOff)
            .where(
              and(
                inArray(carerTimeOff.user_id, page),
                eq(carerTimeOff.status, 'confirmed'),
                sql`julianday(${carerTimeOff.ends_at}) > julianday(${minStart})`
              )
            )
        ),
        inChunks(carerIds, page =>
          db
            .select({
              household_id: timesheets.household_id,
              carer_id: timesheets.carer_id,
              week_start: timesheets.week_start,
            })
            .from(timesheets)
            .where(
              and(
                inArray(timesheets.carer_id, page),
                eq(timesheets.status, 'approved'),
                gte(timesheets.week_start, minWeekStart)
              )
            )
        ),
      ]).catch(error => {
        throw dbError('Failed to load missed-hours lookups', error);
      });

    const weekStartsOn = new Map(hh.map(h => [h.id, h.week_starts_on]));
    const locales = new Map(profiles.map(p => [p.user_id, p.locale]));
    const memberKeys = new Set(
      members.map(m => `${m.user_id}|${m.household_id}`)
    );
    const coveredDates = new Set(
      entries.map(e => `${e.carer_id}|${e.household_id}|${e.local_date}`)
    );
    const approvedWeeks = new Set(
      approved.map(a => `${a.household_id}|${a.carer_id}|${a.week_start}`)
    );

    const out: MissedHoursCandidate[] = [];
    for (const s of found) {
      const carerId = s.carer_id as string;
      if (!memberKeys.has(`${carerId}|${s.household_id}`)) continue;
      if (coveredDates.has(`${carerId}|${s.household_id}|${s.local_date}`)) {
        continue;
      }
      const startMs = Date.parse(s.starts_at);
      const endMs = Date.parse(s.ends_at);
      if (
        timeOff.some(
          o =>
            o.user_id === carerId &&
            Date.parse(o.starts_at) < endMs &&
            Date.parse(o.ends_at) > startMs
        )
      ) {
        continue;
      }
      const weekStart = weekStartOfLocalDate(
        s.local_date,
        weekStartsOn.get(s.household_id) ?? 1
      );
      if (approvedWeeks.has(`${s.household_id}|${carerId}|${weekStart}`)) {
        continue;
      }
      out.push({
        ...s,
        carer_id: carerId,
        week_start: weekStart,
        locale: locales.get(carerId) ?? null,
      });
    }
    return out;
  }
}

/** Locale-aware formatter that survives a bad locale or timezone. */
function fmt(
  locale: string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
  instantIso: string
): string {
  const instant = new Date(instantIso);
  for (const [l, tz] of [
    [locale, timeZone],
    ['en', timeZone],
    ['en', 'UTC'],
  ] as const) {
    try {
      return new Intl.DateTimeFormat(l, { ...options, timeZone: tz }).format(
        instant
      );
    } catch {
      // try the next fallback
    }
  }
  return instantIso;
}

function inWindow(shift: MissedHoursCandidate, now: Date): boolean {
  const age = now.getTime() - Date.parse(shift.ends_at);
  return age >= NUDGE_DELAY_MS && age < NUDGE_CUTOFF_MS;
}

export async function runMissedHoursNudgeJob(
  candidates: MissedHoursCandidateSource = new DefaultMissedHoursCandidateSource(),
  log: ReminderLogClaim = new ReminderLogRepository(),
  push: ReminderPushService = defaultPushService,
  clock: ReminderJobClock = { now: () => new Date() }
): Promise<MissedHoursNudgeResult> {
  const now = clock.now();

  // Free the claims a crashed run died holding before claiming anything.
  await log.sweepStaleClaims();

  const found = await candidates.listCandidates(now);
  const stats = emptyRuleStats();
  stats.candidates = found.length;

  for (const shift of found) {
    try {
      if (!inWindow(shift, now)) {
        stats.skipped++;
        continue;
      }
      const localClock =
        getLocalClock(now, shift.timezone) ?? getLocalClock(now, 'UTC');
      if (
        !localClock ||
        localClock.hour < FLOOR_HOUR ||
        localClock.hour >= CEILING_HOUR
      ) {
        stats.skipped++;
        continue;
      }

      const { t } = createNotificationI18n(shift.locale ?? undefined);
      const locale = shift.locale ?? 'en';
      const time = { hour: 'numeric', minute: '2-digit' } as const;
      const payload = {
        title: t('missedHours.title'),
        body: t('missedHours.body', {
          day: fmt(
            locale,
            shift.timezone,
            { weekday: 'long' },
            shift.starts_at
          ),
          start: fmt(locale, shift.timezone, time, shift.starts_at),
          end: fmt(locale, shift.timezone, time, shift.ends_at),
        }),
        data: {
          type: PUSH_NOTIFICATION_TYPES.MISSED_HOURS_REMINDER,
          householdId: shift.household_id,
          shiftId: shift.id,
          localDate: shift.local_date,
          weekStart: shift.week_start,
        },
      };

      await claimAndSend(
        { log, push },
        shift.carer_id,
        buildMissedHoursKey(shift.id),
        payload,
        stats
      );
    } catch (error) {
      stats.errors++;
      logger.error('Missed-hours nudge failed on a shift', {
        shiftId: shift.id,
        householdId: shift.household_id,
        error,
      });
    }
  }

  return {
    nudge: stats,
    errorCount: stats.errors,
    message: `Missed-hours nudge sent ${stats.sent} push(es)`,
  };
}
