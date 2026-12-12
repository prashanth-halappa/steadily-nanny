/**
 * Timesheet command service (CQRS-lite: writes). Two distinct role checks
 * live here, copied from the household domain's convention: only the CARER
 * (the `nanny` household role) may clock in/out, and only a PARENT
 * (owner/parent) may approve or query a timesheet — neither may do the
 * other's action.
 *
 * `clockOut` is where "hours only — no payments here" becomes concrete: it
 * freezes `scheduled_minutes` from the linked shift AT THIS INSTANT (so a
 * later shift edit can never rewrite history — the column is written once
 * and never re-derived), then rolls the worked minutes
 * into the week's `timesheets` row, creating it on first clock-out of the
 * week. `clockIn`'s pre-check plus `TimeEntryRepository.clockIn`'s 23505
 * translation together guard the DB's
 * `time_entries_one_running_per_carer` partial unique index — the same
 * belt-and-braces pattern as `householdCommandService.redeemInvite`.
 *
 * SECURITY: `clockIn`'s optional `shift_id` is a client-supplied uuid with
 * no FK-level household/carer constraint (`shift_id references shifts(id)`
 * alone — see migration 017). `assertShiftBelongsToCarer` closes that: the
 * DB has no exclusion constraint, so this must be application-enforced. An
 * unvalidated `shift_id` would let a carer attach a clock-in to ANY shift in
 * the system, including a DIFFERENT household's — beyond a bogus
 * `scheduled_minutes`, `scheduleMaterialisationService` treats any shift
 * with a `time_entries` row as permanently immutable, so this could
 * cross-household-pin a stranger's shift shut.
 *
 * @module domains/timesheet/services/timesheetCommandService
 */

import { PUSH_NOTIFICATION_TYPES } from '@steadily-nanny/shared-types/schemas/notification.schema';
import { MAX_MONEY_MINOR } from '@steadily-nanny/shared-types/schemas/payArrangement.schema';
import type {
  TimeEntryAddedByRole,
  WeekEarnings,
} from '@steadily-nanny/shared-types/schemas/timesheet.schema';
import {
  EARNINGS_LINE_KINDS,
  EARNINGS_RESULT_STATUSES,
  MAX_SESSION_SPAN_MS,
  TIME_ENTRY_ADDED_BY_ROLES,
  WeekEarningsSchema,
} from '@steadily-nanny/shared-types/schemas/timesheet.schema';
import { logger } from '../../../middlewares/logger';
import {
  HOUSEHOLD_ROLES,
  HouseholdMemberRepository,
  HouseholdRepository,
} from '../../household';
import { syncShiftInBackground } from '../../liveActivity/services/shiftLiveActivityService';
import { createNotificationI18n } from '../../notification/i18n';
import {
  type NotifyHouseholdParentsOptions,
  notifyHouseholdParents,
  notifyUser,
} from '../../notification/services/householdPush';
import type { PushPayload } from '../../notification/types';
import { PaymentRepository } from '../../pay/repositories/paymentRepository';
import {
  type TermsGateService,
  termsGateService,
} from '../../pay/services/termsGateService';
import {
  type WeekEarningsComputer,
  weekEarningsService,
} from '../../pay/services/weekEarningsService';
import { allocateMinutes } from '../../pay/utils/allocateMinutes';
import {
  SHIFT_STATUSES,
  ShiftNotFoundError,
  ShiftRepository,
} from '../../shift';
import {
  type NewShiftEventInput,
  ShiftEventRepository,
} from '../../shift/repositories/shiftEventRepository';
import type { ShiftWithChildren } from '../../shift/repositories/shiftRepository';
import { UserService } from '../../user';
import {
  AlreadyClockedInError,
  CancellationPaidAlreadyRecordedError,
  InvalidClockTimesError,
  NotACarerError,
  NotATimesheetParentError,
  TimeEntryNotEditableError,
  TimeEntryNotFoundError,
  TimeEntryNotRunningError,
  TimeEntryOverlapError,
  TimesheetAdjustmentNegativeGrossError,
  TimesheetAdjustmentNotAllowedError,
  TimesheetGrossTooLargeError,
  TimesheetNotActionableError,
  TimesheetNotPriceableError,
} from '../errors/timesheetErrors';
import { TimeEntryRepository } from '../repositories/timeEntryRepository';
import {
  type TimesheetEarningsSnapshot,
  TimesheetRepository,
  type TimesheetRow,
} from '../repositories/timesheetRepository';
import type { CreateTimeEntryForCarerInput } from '../schemas';
import type {
  AddTimesheetThreadMessageInput,
  ApproveTimesheetInput,
  ClockInInput,
  ClockOutInput,
  CreateRetroactiveTimeEntryInput,
  QueryTimesheetInput,
  ReopenTimesheetInput,
  TimeEntry,
  Timesheet,
  TimesheetThread,
  UpdateTimeEntryInput,
} from '../types';
import { toWireTimesheet } from '../utils/toWireTimesheet';
import { weekBoundaryInstant } from '../utils/weekBoundary';
import {
  DEFAULT_WEEK_STARTS_ON,
  localDateOf,
  weekEndExclusive,
  weekStartOf,
  weekStartOfLocalDate,
} from '../utils/weekStart';
import {
  TIMESHEET_NOTE_ADDED_EVENT,
  TIMESHEET_QUERY_WITHDRAWN_EVENT,
} from '../utils/weekThread';
import { computeWorkedMinutes, sumWorkedMinutes } from '../utils/workedMinutes';
import {
  type TimesheetQueryService,
  timesheetQueryService,
} from './timesheetQueryService';

/**
 * Minimal shift shape the cancellation-pay helper needs. Deliberately not the
 * full `ShiftWithChildren` type — the orchestrator (or 1A accept path) can
 * pass the post-accept shift row without dragging the shift domain into this
 * module's public surface.
 */
export interface CancellationPaidShiftInput {
  id: string;
  household_id: string;
  carer_id: string | null;
  starts_at: string;
  ends_at: string;
  timezone: string;
  cancellation_paid: boolean;
}

/** Injectable push seam — defaults to the fire-and-forget household helpers. */
export interface TimesheetPushNotifier {
  notifyUser: (userId: string, payload: PushPayload) => void;
  notifyHouseholdParents: (
    householdId: string,
    payload: PushPayload,
    options?: NotifyHouseholdParentsOptions
  ) => void;
}

/**
 * Auto-match window for an ad-hoc clock-in (no client-supplied `shift_id`):
 * a confirmed shift is only matched if its scheduled span overlaps
 * `[clockInAt - tolerance, clockInAt + tolerance]`. Two hours, deliberately:
 * - Large enough to catch a carer arriving early (traffic, an earlier
 *   school run) or clocking in late (forgot at the start of the shift,
 *   or the shift is genuinely still running) without requiring a
 *   perfectly-timed tap.
 * - Small enough that a carer clocking in at 22:00 can NEVER match
 *   tomorrow's 08:00 shift (10h away) — adjacent-day shifts in this
 *   product are always many hours apart, so 2h leaves a wide, safe gap.
 *
 * Deliberately NOT `household.short_notice_hours`: that field means "how
 * far in advance counts as short notice for cancellation pay" and
 * defaults/ranges up to days — using it here would let a carer clock in
 * many hours before a shift and still match it, which is exactly the
 * false-positive this tolerance exists to prevent. The two concepts are
 * unrelated even though both are "hours of slack" fields.
 */
const CLOCK_IN_MATCH_TOLERANCE_MS = 2 * 60 * 60 * 1000;

/**
 * Fallback for `carer_display_name` when the carer's profile has no `name`
 * set (nullable on `user_profiles` — see 002_user_profiles.sql). Matches the
 * backfill in 033_preserve_payroll_on_carer_deletion.sql so an unnamed
 * profile and a since-deleted one read identically.
 */
const UNNAMED_CARER_DISPLAY_NAME = 'Carer';

/** `added_by_display_name` (and push copy) for a parent with no profile name. */
const UNNAMED_PARENT_DISPLAY_NAME = 'A parent';

/**
 * How far ahead of the server's clock a client-supplied `clock_out_at` (or
 * `clock_in_at`) may sit before it is rejected as "in the future".
 *
 * Not zero, deliberately: the client composes these instants from the
 * device's own clock, and a phone that is a few seconds fast would
 * otherwise have a perfectly ordinary clock-out rejected. A minute absorbs
 * real-world drift without letting a genuinely future-dated entry through —
 * nobody can pre-record tomorrow's shift.
 */
const CLOCK_SKEW_TOLERANCE_MS = 60_000;

/**
 * A live punch this close to the shift's scheduled start or end, early OR
 * late, counts as the scheduled time. Two-directional on purpose: a snap that
 * only ever trims early-ins and late-outs is the one-way rounding the US DOL
 * rejected (FLSA2026-8). The real taps stay in `observed_clock_*_at`.
 */
export const SNAP_TO_SCHEDULE_MS = 5 * 60_000;

/**
 * The pair a clock-out should record, given the real pair and the linked
 * shift. `snapIn` / `snapOut` are false for an end the nanny DECLARED (a
 * corrected start, a typed finish): her statement beats the schedule.
 *
 * Returns the raw pair untouched if the snapped one would be empty, inverted
 * or over the session ceiling: the snap must never fail a clock-out.
 */
export function snapToSchedule(
  clockInAt: string,
  clockOutAt: string,
  shift: { starts_at: string; ends_at: string } | null | undefined,
  ends: { snapIn: boolean; snapOut: boolean }
): { clockInAt: string; clockOutAt: string } {
  const raw = { clockInAt, clockOutAt };
  if (!shift) return raw;
  const near = (actual: string, scheduled: string) =>
    Math.abs(Date.parse(actual) - Date.parse(scheduled)) <= SNAP_TO_SCHEDULE_MS
      ? new Date(scheduled).toISOString()
      : actual;
  const snapped = {
    clockInAt: ends.snapIn ? near(clockInAt, shift.starts_at) : clockInAt,
    clockOutAt: ends.snapOut ? near(clockOutAt, shift.ends_at) : clockOutAt,
  };
  const span = Date.parse(snapped.clockOutAt) - Date.parse(snapped.clockInAt);
  return span > 0 && span <= MAX_SESSION_SPAN_MS ? snapped : raw;
}

const CARER_ROLES: ReadonlySet<string> = new Set([HOUSEHOLD_ROLES.NANNY]);
const WRITE_ROLES: ReadonlySet<string> = new Set([
  HOUSEHOLD_ROLES.OWNER,
  HOUSEHOLD_ROLES.PARENT,
]);
/** A timesheet can only be actioned once there is submitted time on it. */
const ACTIONABLE_STATUSES: ReadonlySet<string> = new Set(['submitted']);
/**
 * Statuses a QUERY may be raised from — wider than `ACTIONABLE_STATUSES` by
 * exactly one value, because a new query supersedes rather than blocks
 * (D-19). Approve keeps the narrow set: you cannot sign a week you are still
 * asking about.
 */
const QUERYABLE_STATUSES: ReadonlySet<string> = new Set([
  'submitted',
  'queried',
]);

/**
 * Push bodies carry the words someone actually typed, trimmed to this
 * (§1.4, `timesheet_queried` and `timesheet_note_added` alike). A lock screen
 * is not a reading surface; the thread is.
 */
const PUSH_BODY_MAX = 140;

/**
 * The message as a push body: trimmed to `PUSH_BODY_MAX` INCLUDING the
 * ellipsis, so the result never exceeds the budget. `null` for nothing worth
 * sending, which lets each caller fall back to its own generic sentence.
 */
function trimForPush(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length <= PUSH_BODY_MAX
    ? trimmed
    : `${trimmed.slice(0, PUSH_BODY_MAX - 1)}…`;
}

const PUSH_MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * "4 Aug" — for the `week_below_guarantee` push body only (N17,
 * §2.3b): "Your week of 4 Aug was approved at 44h — 6h under your 50h
 * guarantee." Push copy in this file is fixed English (see the module doc's
 * i18n note on `trimForPush`'s callers) — no locale, matching the app's
 * existing hardcoded push strings.
 */
function formatPushWeekDate(weekStart: string): string {
  const [, m, d] = weekStart.split('-').map(Number);
  const month = PUSH_MONTH_ABBR[(m ?? 1) - 1] ?? '';
  return `${d ?? ''} ${month}`;
}

/** Minutes to "44h" (or "44h 30m" when not a whole hour) — the N17 push body's
 * only number format, deliberately hours only (§1.6/§2.3b — never the gross). */
function formatPushHours(minutes: number): string {
  const wholeHours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder === 0 ? `${wholeHours}h` : `${wholeHours}h ${remainder}m`;
}
/**
 * Terminal states a parent has already acted on. New hours landing here must
 * re-open the timesheet rather than silently rewrite a total the parent
 * already signed off on — see `rollUpIntoTimesheet`.
 */
const TERMINAL_STATUSES: ReadonlySet<string> = new Set(['approved', 'queried']);

/**
 * Re-exported, not defined here: both now live in the dependency-free leaf
 * `../utils/workedMinutes` so `domains/pay/services/weekEarningsService` can
 * price a week with the SAME arithmetic the roll-up totals it with, without
 * importing this module and closing an import cycle. Every existing
 * `from '.../timesheetCommandService'` import keeps resolving.
 */
export { computeWorkedMinutes, sumWorkedMinutes };

/**
 * Do two clock spans collide? A null end means "no finish yet" — a running
 * entry, or a clock-in being started right now.
 *
 * Both finished: the ordinary half-open intersection, `[a,b)` overlaps
 * `[c,d)` iff `a < d && c < b`. Touching end-to-start is allowed —
 * back-to-back sessions are ordinary, and a carer clocking in the moment a
 * paid-cancellation span ends is exactly that.
 *
 * One unfinished: it is OPEN-ENDED, `[in, ∞)` — not an instant. A session
 * with no finish will still be running at every later moment, so anything
 * ending after it started collides with it. The single exception is a span
 * that FINISHED at or before it began, which is the ordinary
 * forgotten-clock-in recovery for earlier work and must stay legal.
 *
 * Treating an open end as a zero-length instant instead (`in <= other.in`)
 * admits every span that starts after the clock-in — e.g. she clocks in at
 * 09:00, forgets, then files 14:00–17:00. That write lands, and afterwards
 * EVERY clock-out of the 09:00 row throws, stranding it. Since
 * `time_entries_one_running_per_carer` is keyed on `carer_id` with no
 * household predicate, one stranded row locks her out of clocking in for
 * every household she works for, and neither `updateEntry` (submitted-only)
 * nor any route can clear it. Refusing the write is the only state that
 * stays recoverable.
 *
 * Both unfinished is unreachable for one carer — that index admits a single
 * runner — and is not an overlap either way.
 */
function spansOverlap(
  aIn: number,
  aOut: number | null,
  bIn: number,
  bOut: number | null
): boolean {
  if (aOut !== null && bOut !== null) return aIn < bOut && bIn < aOut;
  if (aOut !== null) return aOut > bIn;
  if (bOut !== null) return bOut > aIn;
  return false;
}

/**
 * `[startMs, endMs)` minus every span the carer already has — the parts of a
 * cancelled window that nobody was actually working.
 *
 * Cancellation pay means she is paid for the time that WAS cancelled, so a
 * shift she had already partly worked owes her the remainder, not nothing
 * (which silently underpaid her) and not the whole window (which banked the
 * same minutes twice — `sumWorkedMinutes` and the earnings engine both add
 * `worked` and `cancellation_paid` kinds).
 *
 * A RUNNING entry consumes `[in, ∞)`, the same open-ended reading
 * `spansOverlap` uses: her finish is unknown, and ending the remainder where
 * she clocked in is the only choice that stays correct for every clock-out
 * she might eventually make.
 *
 * Returns the gaps in order. Empty means she worked the whole window; more
 * than one means the worked time sits in the MIDDLE, and since 053 every
 * fragment is paid rather than the shape being refused.
 *
 * ASSUMES `endMs > startMs`. A backwards window would return OVERLAPPING
 * gaps and overpay the inverted stretch rather than crash. Unreachable
 * today — `017_time_tracking.sql` has `check (clock_out_at > clock_in_at)`
 * and `assertCancellationPaidSpan` rejects it before this is called — but
 * the safety lives in those two places, not in here.
 */
function remainingSpans(
  startMs: number,
  endMs: number,
  existing: TimeEntry[]
): { from: number; to: number }[] {
  const busy: { from: number; to: number }[] = [];
  for (const entry of existing) {
    if (!entry.clock_in_at) continue;
    const from = new Date(entry.clock_in_at).getTime();
    const to = entry.clock_out_at
      ? new Date(entry.clock_out_at).getTime()
      : Number.POSITIVE_INFINITY;
    // Drop anything outside the window — an entry starting after it ends
    // would otherwise open a gap running past `endMs`.
    if (to > startMs && from < endMs) busy.push({ from, to });
  }
  busy.sort((a, b) => a.from - b.from);

  const gaps: { from: number; to: number }[] = [];
  let cursor = startMs;
  for (const { from, to } of busy) {
    if (from > cursor) gaps.push({ from: cursor, to: from });
    cursor = Math.max(cursor, to);
  }
  if (cursor < endMs) gaps.push({ from: cursor, to: endMs });
  return gaps;
}

/**
 * How many of a cancelled window's minutes one row was PRESENT for — the
 * term `recordCancellationPaidEntry` subtracts from the booked total before
 * handing the rest to the fragments (C7).
 *
 * Presence is the clipped SPAN, never span-minus-break. She was in the house
 * for her break; the window was not cancelled around it. Subtracting the
 * break here would hand the difference to a cancellation fragment and pay her
 * for a break nobody agreed to pay for.
 *
 * A row hanging outside the window is clipped to it, and a running row is
 * open-ended and so occupies the rest of it — the same reading
 * `remainingSpans` and `spansOverlap` use.
 */
function presenceMinutesOf(
  entry: TimeEntry,
  startMs: number,
  endMs: number
): number {
  if (!entry.clock_in_at) return 0;
  const inMs = new Date(entry.clock_in_at).getTime();
  const outMs = entry.clock_out_at
    ? new Date(entry.clock_out_at).getTime()
    : Number.POSITIVE_INFINITY;
  const from = Math.max(inMs, startMs);
  const to = Math.min(outMs, endMs);
  return Math.max(0, Math.round((to - from) / 60_000));
}

/**
 * Cut every span at each household-local week boundary it crosses, so no
 * fragment
 * ever straddles a week.
 *
 * `local_date` is trigger-derived from `clock_in_at`, and both
 * `rollUpIntoTimesheet` and the approved-week guard bucket by week — so a
 * fragment spanning a week boundary prices ALL of its minutes into the week it
 * started in. For a cancelled window that is the whole payout, at the wrong
 * week's rate and against the wrong week's overtime threshold.
 *
 * A loop, unlike `clockOutAcrossWeeks`: a worked session is bounded by
 * `MAX_SESSION_SPAN_MS`, but a cancelled window is bounded only by the shift
 * it came from and can legitimately cover several weeks.
 */
function splitAtWeekBoundaries(
  spans: readonly { from: number; to: number }[],
  timeZone: string,
  weekStartsOn: number
): { from: number; to: number }[] {
  const pieces: { from: number; to: number }[] = [];
  for (const span of spans) {
    let from = span.from;
    while (from < span.to) {
      const boundary = weekBoundaryInstant(
        new Date(from),
        timeZone,
        weekStartsOn
      ).getTime();
      // Always strictly after `from` (it is the END of `from`'s own week), so
      // this terminates.
      const to = Math.min(boundary, span.to);
      pieces.push({ from, to });
      from = to;
    }
  }
  return pieces;
}

export class TimesheetCommandService {
  constructor(
    private readonly timeEntryRepo: TimeEntryRepository = new TimeEntryRepository(),
    private readonly timesheetRepo: TimesheetRepository = new TimesheetRepository(),
    private readonly memberRepo: HouseholdMemberRepository = new HouseholdMemberRepository(),
    private readonly householdRepo: HouseholdRepository = new HouseholdRepository(),
    private readonly shiftRepo: ShiftRepository = new ShiftRepository(),
    private readonly queries: TimesheetQueryService = timesheetQueryService,
    // Only `getProfileById` is needed, so tests can inject a lightweight stub
    // instead of the full static class.
    private readonly userService: Pick<
      typeof UserService,
      'getProfileById'
    > = UserService,
    private readonly push: TimesheetPushNotifier = {
      notifyUser,
      notifyHouseholdParents,
    },
    // The earnings engine's impure wrapper. Only `approve` uses it — this is
    // the single point in the app where a computed figure becomes a stored
    // one (`docs/11-MONEY.md` §3).
    private readonly earnings: WeekEarningsComputer = weekEarningsService,
    // Day-thread append for money-visible reopen audits. Default instance
    // keeps existing callers/tests on the nine-arg constructor working.
    private readonly eventRepo: Pick<
      ShiftEventRepository,
      'insertMany'
    > = new ShiftEventRepository(),
    // The hard block (direction doc A1): no time record may be created or
    // corrected for a day with no pay arrangement in force. LAST parameter
    // and defaulted, so every existing positional construction keeps working.
    private readonly termsGate: Pick<
      TermsGateService,
      'assertAgreed'
    > = termsGateService,
    // The settlement ledger, read-only, and read for exactly one thing:
    // `reopen` must know whether money has moved before it clears the gross
    // that money was bounded by (102, gap P1). LAST parameter and defaulted,
    // so every existing positional construction keeps working.
    private readonly payments: Pick<
      PaymentRepository,
      'listForTimesheet'
    > = new PaymentRepository()
  ) {}

  /**
   * Start a clock-in. Carer (nanny) only. "Starting early? Clock in
   * whenever — we record what happened, not what was planned" — `shift_id`
   * is optional, and no comparison against the shift's own times happens
   * here.
   *
   * When the client supplies NO `shift_id`, this auto-matches a confirmed
   * shift already scoped to this carer/household near the clock-in instant
   * (see `matchConfirmedShift`), so `scheduled_minutes` can be frozen at
   * clock-out without requiring the carer to pick a shift from a list. A
   * client-supplied `shift_id` still goes through the existing
   * `assertShiftBelongsToCarer` ownership check — auto-matching never
   * bypasses it, since `matchConfirmedShift` itself only ever selects from
   * shifts already scoped to this carer and household.
   *
   * `now` is injectable (defaults to the real clock) purely for
   * deterministic tests of the auto-match window — never supplied by
   * production callers.
   */
  async clockIn(
    userId: string,
    input: ClockInInput,
    now: () => Date = () => new Date()
  ): Promise<TimeEntry> {
    const membership = await this.memberRepo.findActiveMembership(
      input.household_id,
      userId
    );
    if (!membership || !CARER_ROLES.has(membership.role)) {
      throw new NotACarerError(input.household_id, membership?.role ?? 'none');
    }

    const existing = await this.timeEntryRepo.findRunningForCarer(userId);
    if (existing) {
      throw new AlreadyClockedInError(userId);
    }

    const clockInAt = now();
    // THE hard block (A1). `householdRepo.findById` is hoisted above the
    // write path purely to get the zone: the gate is asked about the
    // household-LOCAL date, never the UTC one, or a 09:00 Auckland clock-in
    // on the first day of new terms would be refused as "yesterday".
    const household = await this.householdRepo.findById(input.household_id);
    const timeZone = household?.timezone ?? 'UTC';
    await this.termsGate.assertAgreed(
      input.household_id,
      userId,
      localDateOf(clockInAt, timeZone)
    );

    // A clock-in landing INSIDE an existing completed entry — most often a
    // paid-cancellation span, which covers the whole shift — can never be
    // clocked out: every clock-out fails the overlap check, and the stranded
    // `running` row then blocks every future clock-in via
    // `time_entries_one_running_per_carer`. Refuse the start instead of
    // creating a row with no way out (F-B2-4).
    await this.assertNoOverlap(
      input.household_id,
      userId,
      clockInAt.toISOString(),
      null
    );

    let shiftId: string | null;
    if (input.shift_id) {
      await this.assertShiftBelongsToCarer(
        input.shift_id,
        input.household_id,
        userId
      );
      shiftId = input.shift_id;
    } else {
      shiftId = await this.matchConfirmedShift(
        input.household_id,
        userId,
        clockInAt
      );
    }

    const carerDisplayName = await this.resolveCarerDisplayName(userId);
    const entry = await this.timeEntryRepo.clockIn({
      household_id: input.household_id,
      carer_id: userId,
      carer_display_name: carerDisplayName,
      shift_id: shiftId,
      clock_in_at: clockInAt.toISOString(),
      // The same instant, in two columns that then diverge: `clock_in_at` is
      // EFFECTIVE and she may correct it, this one is what the app watched
      // and nothing rewrites it (113). Freezing the observation here is what
      // lets the correction exist at all — before this column, an edit
      // destroyed the only evidence, which is the whole reason the start was
      // uneditable while the shift ran.
      observed_clock_in_at: clockInAt.toISOString(),
      timezone: timeZone,
      kind: 'worked',
      status: 'running',
    });
    syncShiftInBackground(entry.shift_id);
    return entry;
  }

  /**
   * Snapshot the carer's display name AT THIS INSTANT onto the new entry
   * (`time_entries.carer_display_name`, db/schema/timesheet.ts). Must
   * be captured on insert, never derived on read, so the household's payroll
   * record stays legible after the carer's account (and the profile this
   * would otherwise join against) is gone.
   */
  private async resolveCarerDisplayName(carerId: string): Promise<string> {
    const profile = await this.userService.getProfileById(carerId);
    return profile?.name ?? UNNAMED_CARER_DISPLAY_NAME;
  }

  /**
   * Resolve the entry a clock-out is about to close.
   *
   * The strict gate runs FIRST and unchanged: `getOwnedTimeEntry` demands an
   * ACTIVE membership, and for every other id-scoped write that is the end of
   * it (F-B3b-3). Clock-out is the one exception, because closing a record is
   * not creating an obligation — and the member who needs it did not choose to
   * leave: when the last parent deletes their account, `UserService` flips
   * every remaining membership to `removed`, and it can happen while she is on
   * shift. Refuse her here and the entry runs forever, the hours never reach a
   * timesheet, and `time_entries_one_running_per_carer` blocks her next
   * clock-in anywhere — F-B2-4 through a different door.
   *
   * So on the strict gate's 404, and only then, one narrower question: is this
   * a RUNNING entry of her own, in a household she is or once was a member of?
   * A stranger, somebody else's entry and an already-closed entry all rethrow
   * the original error, byte-identical, so nothing new is leaked. `candidate`
   * is excluded by `findMembershipAnyStatus`'s positive `{active, removed}`
   * list, and cannot reach here anyway — she was never able to clock in.
   *
   * ponytail: the refusal is the signal, so this costs one extra `findById`
   * on a path that already 404s. Cheaper than a second lookup on every
   * clock-out.
   */
  private async loadEntryForClockOut(
    userId: string,
    timeEntryId: string
  ): Promise<TimeEntry> {
    try {
      return await this.queries.getOwnedTimeEntry(userId, timeEntryId);
    } catch (error) {
      if (!(error instanceof TimeEntryNotFoundError)) {
        throw error;
      }
      const entry = await this.timeEntryRepo.findById(timeEntryId);
      if (!entry || entry.carer_id !== userId || entry.status !== 'running') {
        throw error;
      }
      const membership = await this.memberRepo.findMembershipAnyStatus(
        entry.household_id,
        userId
      );
      if (!membership) {
        throw error;
      }
      return entry;
    }
  }

  /**
   * End a clock-in. Only the carer it belongs to may clock it out (enforced
   * by `queries.getOwnedTimeEntry`, which throws the SAME not-found error
   * whether the entry is missing or someone else's — see that method).
   *
   * `input.clock_out_at` is the forgotten-clock-out path (Daylight UX #7):
   * a carer who left at the scheduled finish and only remembers to tap
   * "Clock out" the next morning would otherwise have every idle hour in
   * between recorded as worked. When supplied it is bounded by
   * `assertClockOrder` exactly like a correction — the client may move the
   * finish EARLIER (or a minute of drift later), never invent future hours.
   * Omitted, this behaves as it always has: the server's own clock.
   *
   * DELIBERATELY NOT TERMS-GATED, unlike the other three write paths. A
   * `running` row already exists — created before this guard shipped, or
   * before terms lapsed on a member removal — and must always be closeable:
   * refusing would strand it, and `time_entries_one_running_per_carer` would
   * then block every future clock-in with no way out (the F-B2-4 class).
   *
   * And, for the same reason, not ACTIVE-MEMBERSHIP-gated either — see
   * `loadEntryForClockOut`.
   */
  async clockOut(
    userId: string,
    timeEntryId: string,
    input: ClockOutInput
  ): Promise<TimeEntry> {
    const entry = await this.loadEntryForClockOut(userId, timeEntryId);
    if (entry.status !== 'running') {
      throw new TimeEntryNotRunningError(timeEntryId, entry.status);
    }

    const shift = entry.shift_id
      ? await this.shiftRepo.findById(entry.shift_id)
      : null;
    const scheduledMinutes = shift
      ? Math.round(
          (new Date(shift.ends_at).getTime() -
            new Date(shift.starts_at).getTime()) /
            60_000
        )
      : null;
    // The tap itself, captured ONCE and used for both the effective fallback
    // below and the audit column, so the ordinary path cannot disagree with
    // itself by the milliseconds between two `new Date()` calls.
    //
    // These two are deliberately allowed to differ: on a forgotten clock-out
    // she declares the finish she actually left at, and `clock_out_at` takes
    // it while this keeps what the app saw. That divergence IS the record.
    const observedClockOutAt = new Date().toISOString();
    const clockOutAt = input.clock_out_at ?? observedClockOutAt;
    // A start she corrected in the sheet on her way out, if any — validated by
    // the same pair check as the finish, so a corrected start that lands after
    // the finish or stretches the session past the ceiling is refused here
    // rather than written and discovered later.
    const raw = this.assertClockOrder(
      input.clock_in_at ?? entry.clock_in_at,
      clockOutAt
    );
    // Snap to the schedule (see `SNAP_TO_SCHEDULE_MS`), after the raw pair
    // passed the checks above. Only an end the app WATCHED snaps: a start she
    // corrected (in the sheet, or earlier on the running card) and a finish
    // she typed are her declarations. A snapped finish may sit up to 5
    // minutes in the future, which `assertClockOrder` would refuse, hence
    // not re-run on the snapped pair.
    // ponytail: until that snapped finish passes, a new clock-in overlaps it
    // and is refused. Clamp the snap to `now` if back-to-back shifts need it.
    const { clockInAt, clockOutAt: effectiveClockOutAt } =
      await this.snapUnlessOverlapping(entry, userId, raw, shift, {
        snapIn:
          input.clock_in_at === undefined &&
          entry.clock_in_at === entry.observed_clock_in_at,
        snapOut: input.clock_out_at === undefined,
      });
    const snappedIn = clockInAt !== raw.clockInAt;

    // Overlap guard on the RESOLVED finish — never `input.clock_out_at`,
    // which is omitted on the ordinary "tap Clock out" path that uses the
    // server clock. `excludeEntryId` is the running row itself (already in
    // the table); without it the span would overlap its own clock_in.
    // The guard is span-based, so a finish that lands in the following week
    // is checked against the entries that are actually there rather than
    // against one week's worth (F-B1-1b).
    //
    // ponytail: read-then-write TOCTOU — another completed entry could land
    // between the list and the update. Unreachable for a single carer today
    // because `time_entries_one_running_per_carer` admits only one runner;
    // upgrade to a btree_gist exclusion constraint if concurrent clock-outs
    // across carers (or a future multi-device path) ever race here.
    //
    // A session that runs across the household's week boundary is TWO weeks' work
    // and is split into two rows (C6) — see `clockOutAcrossWeeks`. Unlike
    // `createRetroactiveEntry` and `updateEntry`, this path never rejects a
    // week crossing: refusing would strand the `running` row with no way to
    // close it, the exact stuck-entry class F-B2-4 exists to remove, and the
    // hours already happened.
    const boundary = this.weekBoundaryWithin(
      clockInAt,
      effectiveClockOutAt,
      entry,
      await this.weekStartsOnFor(entry.household_id)
    );
    if (boundary) {
      const fragment = await this.clockOutAcrossWeeks(userId, entry, {
        clockInAt,
        clockOutAt: effectiveClockOutAt,
        boundary,
        breakMinutes: input.break_minutes ?? entry.break_minutes,
        scheduledMinutes,
        note: input.note,
        observedClockOutAt,
      });
      syncShiftInBackground(entry.shift_id);
      return fragment;
    }

    await this.assertNoOverlap(
      entry.household_id,
      userId,
      clockInAt,
      effectiveClockOutAt,
      timeEntryId
    );

    const patch: Partial<TimeEntry> = {
      clock_out_at: effectiveClockOutAt,
      observed_clock_out_at: observedClockOutAt,
      break_minutes: input.break_minutes ?? entry.break_minutes,
      scheduled_minutes: scheduledMinutes,
      status: 'submitted',
    };
    // Only when she actually corrected it — an unconditional write would fire
    // the `local_date` trigger on every ordinary clock-out for no change.
    // `observed_clock_in_at` is deliberately NOT touched: she is restating
    // when she started, not when the app saw her tap.
    if (input.clock_in_at !== undefined || snappedIn) {
      patch.clock_in_at = clockInAt;
    }
    if (input.note !== undefined) {
      patch.note = input.note;
    }

    const updated = await this.timeEntryRepo.update(timeEntryId, patch);
    // `userId` is the authenticated caller `getOwnedTimeEntry` already
    // verified owns this entry — passed through rather than trusting
    // `updated.carer_id`, which is nullable now that a deleted carer's rows
    // survive with carer_id = NULL (see the schema comment on TimeEntry).
    await this.rollUpIntoTimesheet(updated, userId);
    syncShiftInBackground(entry.shift_id);
    return updated;
  }

  /**
   * `snapToSchedule`, unless the snapped span collides with another entry —
   * a snap that widens the session by a few minutes must not turn a legal
   * clock-out into an overlap refusal and strand the running row.
   */
  private async snapUnlessOverlapping(
    entry: TimeEntry,
    userId: string,
    raw: { clockInAt: string; clockOutAt: string },
    shift: { starts_at: string; ends_at: string } | null,
    ends: { snapIn: boolean; snapOut: boolean }
  ): Promise<{ clockInAt: string; clockOutAt: string }> {
    const snapped = snapToSchedule(raw.clockInAt, raw.clockOutAt, shift, ends);
    if (
      snapped.clockInAt === raw.clockInAt &&
      snapped.clockOutAt === raw.clockOutAt
    ) {
      return raw;
    }
    try {
      await this.assertNoOverlap(
        entry.household_id,
        userId,
        snapped.clockInAt,
        snapped.clockOutAt,
        entry.id
      );
      return snapped;
    } catch (err) {
      if (err instanceof TimeEntryOverlapError) return raw;
      throw err;
    }
  }

  /**
   * The household's designated workweek start (§5 D-8, `households.
   * week_starts_on`, 0=Sunday..6=Saturday) — the day every `week_start` this
   * service writes must land on.
   *
   * Read from the household rather than frozen onto the time entry, unlike
   * `timezone`. The two look alike but are not: `timezone` is freely
   * PATCHable, so a mid-session change would make the split boundary and the
   * roll-up bucket disagree (F-B1-4) and every week read is therefore
   * anchored to the row's own frozen column. `week_starts_on` cannot move
   * once a timesheet exists — `householdCommandService.update` refuses it
   * with a 409 — so the household's current value IS the value every existing
   * row was bucketed under, and there is nothing to freeze.
   *
   * The `??` fires only when the household row genuinely fails to load; a
   * caller that HAS the household in hand reads `week_starts_on` off it
   * directly rather than calling this.
   *
   * ponytail: one extra round trip per call, and `clockOut` costs two (the
   * boundary check plus the roll-up). Measured against GOLDEN #28's lesson
   * that's noise beside the ~10 statements already in this path — pass the
   * value down from `clockOut` if a profiler ever disagrees.
   */
  private async weekStartsOnFor(householdId: string): Promise<number> {
    const household = await this.householdRepo.findById(householdId);
    return household?.week_starts_on ?? DEFAULT_WEEK_STARTS_ON;
  }

  /**
   * The instant this session crosses into a new week, or null if it doesn't.
   *
   * The zone is the ENTRY's own frozen `timezone`, not the household's
   * current one: `local_date` was derived from that column by the trigger and
   * every week read filters on `local_date`, so a household that PATCHed its
   * timezone mid-session would otherwise have the split boundary and the
   * bucket disagree (the same anchoring `updateEntry` documents).
   *
   * A finish exactly AT the boundary is not a crossing: ranges here are
   * half-open, so those minutes are all in week A and a second fragment would
   * be a zero-length row.
   *
   * `MAX_SESSION_SPAN_MS` (16h) is what makes one boundary enough — no loop
   * is needed because no legal session can span two week boundaries.
   */
  private weekBoundaryWithin(
    clockInAt: string,
    clockOutAt: string,
    entry: TimeEntry,
    weekStartsOn: number
  ): string | null {
    const timeZone = entry.timezone;
    if (
      weekStartOf(new Date(clockInAt), timeZone, weekStartsOn) ===
      weekStartOf(new Date(clockOutAt), timeZone, weekStartsOn)
    ) {
      return null;
    }
    const midnight = weekBoundaryInstant(
      new Date(clockInAt),
      timeZone,
      weekStartsOn
    );
    return new Date(clockOutAt).getTime() > midnight.getTime()
      ? midnight.toISOString()
      : null;
  }

  /**
   * Close a Sunday-night session as TWO rows, one per week (C6).
   *
   * Filing the whole session under the clock-in's week overstates one
   * timesheet and leaves the other empty — and a parent then approves a week
   * that never contained those hours. `rollUpIntoTimesheet` recomputes ONE
   * week from `local_date`, so the split has to happen at the write.
   *
   * WRITE ORDER — B first, then A, so every crash state is recoverable by the
   * carer simply tapping Clock out again:
   *   1. adopt an identical fragment B left by a previous crashed attempt, if
   *      there is one, and overlap-check what we are about to write;
   *   2. INSERT fragment B (`[midnight, out)`, submitted);
   *   3. UPDATE the running row into fragment A (`[in, midnight)`) — it KEEPS
   *      its id, so the client's reference stays valid and this returns the
   *      row the caller asked about;
   *   4. roll up A's week, then B's.
   * Crashing after 2 leaves B written and the runner still open; the retry
   * adopts B rather than double-paying the new week's first morning.
   * Crashing after 3
   * leaves both rows complete and the totals stale, which any later roll-up
   * self-heals and the `timesheet_total_mismatch` integrity check catches.
   * A runner the carer never comes back to is caught by `stuck_runner`.
   *
   * ROUNDING AND THE BREAK. Each fragment's span rounds on its own, so the
   * pair can differ from the whole by a minute: `drift` is that difference,
   * and folding it into the break total makes `minutesA + minutesB` equal the
   * minutes the session actually worked. The break itself is apportioned by
   * duration through `allocateMinutes`, the one place minutes are divided.
   *
   * Roll-up un-approve semantics are unchanged: B's week is the current week
   * and cannot be approved yet; A's week behaves exactly as any other
   * Sunday-night clock-out into an approved week does today.
   */
  private async clockOutAcrossWeeks(
    userId: string,
    entry: TimeEntry,
    plan: {
      clockInAt: string;
      clockOutAt: string;
      boundary: string;
      breakMinutes: number;
      scheduledMinutes: number | null;
      note?: string | null;
      /**
       * The instant the app watched the tap, passed in rather than
       * re-derived here so both fragments of ONE session agree to the
       * millisecond. It belongs to fragment B alone: B closes at the real
       * finish, while A closes at a COMPUTED boundary, and a boundary is not
       * an observation. A therefore keeps the null it already has — see the
       * patch below, which deliberately does not name the column.
       */
      observedClockOutAt: string;
    }
  ): Promise<TimeEntry> {
    const inMs = new Date(plan.clockInAt).getTime();
    const boundaryMs = new Date(plan.boundary).getTime();
    const outMs = new Date(plan.clockOutAt).getTime();
    const durations = [boundaryMs - inMs, outMs - boundaryMs];

    const [breakA, breakB] = this.splitBreak(plan.breakMinutes, durations, {
      inMs,
      boundaryMs,
      outMs,
    });
    const [schedA, schedB] =
      plan.scheduledMinutes === null
        ? [null, null]
        : allocateMinutes(plan.scheduledMinutes, durations);

    const adopted = await this.findAbandonedFragment(
      userId,
      entry,
      plan.boundary
    );
    // Each span is checked SEPARATELY, so fragment A is never compared
    // against fragment B — they are adjacent, and 055's ranges are half-open,
    // so touching is legal. The running row itself is excluded from both.
    await this.assertNoOverlap(
      entry.household_id,
      userId,
      plan.clockInAt,
      plan.boundary,
      entry.id
    );

    let fragmentB = adopted;
    if (!fragmentB) {
      await this.assertNoOverlap(
        entry.household_id,
        userId,
        plan.boundary,
        plan.clockOutAt,
        entry.id
      );
      fragmentB = await this.timeEntryRepo.createSubmitted({
        household_id: entry.household_id,
        carer_id: userId,
        // The snapshot already frozen on the running row, not a fresh profile
        // read — the two halves of one session must not disagree about who
        // worked it (033_preserve_payroll_on_carer_deletion.sql).
        carer_display_name: entry.carer_display_name,
        shift_id: entry.shift_id,
        clock_in_at: plan.boundary,
        clock_out_at: plan.clockOutAt,
        // Exactly one end of this fragment was observed. It OPENS at a
        // computed boundary — nobody tapped anything at midnight — so
        // `observed_clock_in_at` is left unset, and only the finish carries
        // the tap. Stamping both would make every overnight shift render
        // "Edited" (113).
        observed_clock_out_at: plan.observedClockOutAt,
        break_minutes: breakB ?? 0,
        scheduled_minutes: schedB,
        timezone: entry.timezone,
        kind: 'worked',
        status: 'submitted',
        // Both halves carry the carer's explanation: it describes the
        // session, and a first-morning-of-the-week row with no context is the half a
        // parent is most likely to query.
        note: plan.note ?? entry.note,
      });
    }

    // `clock_in_at` is restated because `plan.clockInAt` may be a start the
    // carer corrected on her way out — it is the recorded value otherwise, so
    // the write is a no-op on the ordinary path.
    //
    // `observed_clock_out_at` is ABSENT on purpose and must stay absent. This
    // fragment closes at `plan.boundary` — a computed instant, not a tap — so
    // it has no finish observation, and the null it already carries from
    // `clockIn` is the correct answer. Its `observed_clock_in_at` is likewise
    // untouched: A opens at the real tap and keeps it, whatever the effective
    // start becomes. Adding either here would brand every week-crossing
    // session as corrected (113).
    const patch: Partial<TimeEntry> = {
      clock_in_at: plan.clockInAt,
      clock_out_at: plan.boundary,
      break_minutes: breakA ?? 0,
      scheduled_minutes: schedA,
      status: 'submitted',
    };
    if (plan.note !== undefined) {
      patch.note = plan.note;
    }
    const fragmentA = await this.timeEntryRepo.update(entry.id, patch);

    await this.rollUpIntoTimesheet(fragmentA, userId);
    await this.rollUpIntoTimesheet(fragmentB, userId);
    return fragmentA;
  }

  /**
   * Apportion the break across the two fragments so their minutes still add
   * up to the session's.
   *
   * `drift` is what independent rounding costs: `round(A) + round(B)` can
   * exceed or fall short of `round(whole)` by one. Adding it to the break
   * total before apportioning cancels it exactly, since each fragment's
   * minutes are its rounded span minus its share of the break. The price is
   * that the two rows can record a minute more break between them than the
   * carer typed — a display-only artifact, taken deliberately because the
   * minutes she is PAID for are the number that must not move.
   *
   * ponytail: `drift === -1` with no break at all would need a NEGATIVE
   * break, which `017_time_tracking.sql` forbids (`check (break_minutes >=
   * 0)`) and which would be a lie about the session anyway. That corner
   * accepts a one-minute deviation instead. Unlike a cancelled window there
   * is no booked figure to conserve against here — both roundings are within
   * 30 seconds of the truth — so the honest column wins over the tidy sum.
   */
  private splitBreak(
    breakMinutes: number,
    durations: readonly number[],
    spans: { inMs: number; boundaryMs: number; outMs: number }
  ): number[] {
    const drift =
      Math.round((spans.boundaryMs - spans.inMs) / 60_000) +
      Math.round((spans.outMs - spans.boundaryMs) / 60_000) -
      Math.round((spans.outMs - spans.inMs) / 60_000);
    const target = breakMinutes + drift;
    return target < 0 ? [0, 0] : allocateMinutes(target, durations);
  }

  /**
   * Fragment B from a previous attempt that crashed after writing it, or
   * null.
   *
   * Identity is `(this household, worked, starts exactly at the boundary)` —
   * the shape only this split writes. Adopting it is what makes the retry
   * idempotent; inserting a second one would pay the new week's first
   * morning twice.
   */
  private async findAbandonedFragment(
    carerId: string,
    entry: TimeEntry,
    boundary: string
  ): Promise<TimeEntry | null> {
    const candidates = await this.timeEntryRepo.listOverlapCandidatesForCarer(
      carerId,
      boundary,
      boundary
    );
    const boundaryMs = new Date(boundary).getTime();
    return (
      candidates.find(
        row =>
          row.id !== entry.id &&
          row.household_id === entry.household_id &&
          row.kind === 'worked' &&
          // INSTANTS, never the strings. PostgREST returns timestamptz as
          // `2026-01-12T00:00:00+00:00` while `toISOString()` produces
          // `...T00:00:00.000Z` — the same moment, and a string compare that
          // is never true. It would make this adoption dead code in
          // production only: the orphan would then be rejected as an overlap
          // and the running row could never be closed at all.
          !!row.clock_in_at &&
          new Date(row.clock_in_at).getTime() === boundaryMs
      ) ?? null
    );
  }

  /**
   * Forgotten clock-in recovery, by the nanny for herself. Carer (nanny)
   * only; everything else is `writeAddedEntry`.
   */
  async createRetroactiveEntry(
    userId: string,
    input: CreateRetroactiveTimeEntryInput
  ): Promise<TimeEntry> {
    const membership = await this.memberRepo.findActiveMembership(
      input.household_id,
      userId
    );
    if (!membership || !CARER_ROLES.has(membership.role)) {
      throw new NotACarerError(input.household_id, membership?.role ?? 'none');
    }
    return this.writeAddedEntry(
      { userId, role: TIME_ENTRY_ADDED_BY_ROLES.CARER },
      input.household_id,
      userId,
      input
    );
  }

  /**
   * A parent (owner/parent) adds hours on behalf of the household's nanny.
   * `carer_id` must be an ACTIVE nanny of this household. Every guard of the
   * nanny path applies, evaluated against `carer_id`, except one: a parent
   * add is never refused for the week's approval or payment state — on a
   * paid week the roll-up keeps the approval and raises the
   * changed-after-payment flag.
   */
  async createEntryForCarer(
    userId: string,
    householdId: string,
    input: CreateTimeEntryForCarerInput
  ): Promise<TimeEntry> {
    await this.assertWriteMember(userId, householdId);
    const carer = await this.memberRepo.findActiveMembership(
      householdId,
      input.carer_id
    );
    if (!carer || !CARER_ROLES.has(carer.role)) {
      throw new NotACarerError(householdId, carer?.role ?? 'none');
    }
    return this.writeAddedEntry(
      { userId, role: TIME_ENTRY_ADDED_BY_ROLES.PARENT },
      householdId,
      input.carer_id,
      input
    );
  }

  /**
   * The one create path behind both "add hours" entry points: a finished
   * `worked` entry written in one shot, `submitted` immediately (no separate
   * submit step — same honesty as clock-out), rolled into the week total.
   * Callers have already checked who `actor` is.
   *
   * Constraints mirror the correction path:
   * - `assertClockOrder` (out after in, not in the future, ≤ 16h)
   * - both ends in the same household-local week (roll-up recomputes one)
   * - an APPROVED week: the nanny is refused only once it has been paid
   *   (`week_paid`); unpaid, the roll-up demotes it to `submitted` and keeps
   *   the approval as a receipt. A parent is never refused here.
   * - written as `submitted`, never `running`, so it never contends with
   *   `time_entries_one_running_per_carer`
   * - provenance (`added_by_*`) is stamped on insert and never rewritten
   */
  private async writeAddedEntry(
    actor: { userId: string; role: TimeEntryAddedByRole },
    householdId: string,
    carerId: string,
    input: {
      clock_in_at: string;
      clock_out_at: string;
      break_minutes?: number;
      note?: string;
      shift_id?: string;
    }
  ): Promise<TimeEntry> {
    const byParent = actor.role === TIME_ENTRY_ADDED_BY_ROLES.PARENT;
    const { clockInAt, clockOutAt } = this.assertClockOrder(
      input.clock_in_at,
      input.clock_out_at
    );

    const household = await this.householdRepo.findById(householdId);
    const timeZone = household?.timezone ?? 'UTC';
    // Same hard block as `clockIn` — asked about the day the HOURS fall on,
    // not today. Without it "Add missed hours" is a silent bypass of A1 (§3's
    // footnote), which is the whole reason the guard is a policy on time
    // records rather than a button state.
    await this.termsGate.assertAgreed(
      householdId,
      carerId,
      localDateOf(new Date(clockInAt), timeZone)
    );
    const weekStartsOn = household?.week_starts_on ?? DEFAULT_WEEK_STARTS_ON;
    const weekStart = weekStartOf(new Date(clockInAt), timeZone, weekStartsOn);
    if (
      weekStartOf(new Date(clockOutAt), timeZone, weekStartsOn) !== weekStart
    ) {
      throw new InvalidClockTimesError('CLOCK_CROSSES_WEEK', {
        weekStart,
        clockInAt,
        clockOutAt,
      });
    }

    if (!byParent) {
      const timesheet = await this.timesheetRepo.findByWeek(
        householdId,
        carerId,
        weekStart
      );
      // ponytail: pre-read — a payment committing between here and the
      // roll-up lets this add land on a paid week; the roll-up then keeps the
      // approval and raises the changed-after-payment flag, so money stays
      // right. Airtight upgrade: db.batch([INSERT … SELECT … WHERE NOT
      // EXISTS(payments), rollUp]) with a JS-computed total.
      if (
        timesheet?.status === 'approved' &&
        (await this.payments.listForTimesheet(timesheet.id)).length > 0
      ) {
        throw new TimeEntryNotEditableError('new', 'week_paid');
      }
    }

    await this.assertNoOverlap(
      householdId,
      carerId,
      clockInAt,
      clockOutAt,
      undefined,
      byParent
    );

    let shiftId: string | null = null;
    let scheduledMinutes: number | null = null;
    if (input.shift_id) {
      await this.assertShiftBelongsToCarer(
        input.shift_id,
        householdId,
        carerId
      );
      shiftId = input.shift_id;
      scheduledMinutes = await this.freezeScheduledMinutes(shiftId);
    }

    const carerProfile = await this.userService.getProfileById(carerId);
    const carerDisplayName = carerProfile?.name ?? UNNAMED_CARER_DISPLAY_NAME;
    const addedByName = byParent
      ? ((await this.userService.getProfileById(actor.userId))?.name ??
        UNNAMED_PARENT_DISPLAY_NAME)
      : carerDisplayName;
    const created = await this.timeEntryRepo.createSubmitted({
      household_id: householdId,
      carer_id: carerId,
      carer_display_name: carerDisplayName,
      shift_id: shiftId,
      clock_in_at: clockInAt,
      clock_out_at: clockOutAt,
      break_minutes: input.break_minutes ?? 0,
      scheduled_minutes: scheduledMinutes,
      timezone: timeZone,
      kind: 'worked',
      status: 'submitted',
      note: input.note ?? null,
      added_by_role: actor.role,
      added_by_user_id: actor.userId,
      added_by_display_name: addedByName,
    });
    const parent = byParent
      ? { userId: actor.userId, name: addedByName }
      : undefined;
    const timesheetId = await this.rollUpIntoTimesheet(
      created,
      carerId,
      parent
    );
    if (byParent && timesheetId) {
      this.notifyCarerOfParentAdd(
        created,
        weekStart,
        timesheetId,
        addedByName,
        carerProfile?.preferred_locale ?? undefined
      );
    }
    return created;
  }

  /**
   * `hours_added_by_parent` — the nanny learns hours were recorded for her.
   * Localized through the push catalogue in HER locale (hours and date too).
   * Fire-and-forget behind a try/catch: the hours are already written.
   */
  private notifyCarerOfParentAdd(
    entry: TimeEntry,
    weekStart: string,
    timesheetId: string,
    parentName: string,
    locale: string | undefined
  ): void {
    try {
      const { t } = createNotificationI18n(locale);
      const date = new Intl.DateTimeFormat(locale === 'es' ? 'es' : 'en-US', {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }).format(new Date(`${entry.local_date}T12:00:00Z`));
      this.push.notifyUser(entry.carer_id as string, {
        title: t('hoursAddedByParent.title'),
        body: t('hoursAddedByParent.body', {
          name: parentName,
          hours: formatPushHours(
            computeWorkedMinutes(
              entry.clock_in_at as string,
              entry.clock_out_at as string,
              entry.break_minutes
            )
          ),
          date,
        }),
        data: {
          type: PUSH_NOTIFICATION_TYPES.HOURS_ADDED_BY_PARENT,
          householdId: entry.household_id,
          weekStart,
          timesheetId,
          timeEntryId: entry.id,
        },
      });
    } catch {
      // A dead push service must never fail hours that were recorded.
    }
  }

  /**
   * Record hours owed under a short-notice cancellation, trimmed to the parts
   * of the window she did NOT already work. Returns the fragments THIS CALL
   * wrote — `[]` means nothing was owed, which is what
   * `cancellationPayReconcileJob` reads as "settled".
   *
   * Idempotent, but NOT on `shift_id` — since 053 a window can be several
   * rows and "one exists" is the wrong question (it reads a half-written
   * remainder as done). Idempotency is structural instead: rows already
   * written come back from the overlap query and are subtracted from the
   * remainder, so a second call computes no gaps and returns `[]`.
   *
   * `time_entries_one_cancellation_paid_per_span` (053, keyed on
   * `(shift_id, clock_in_at)`) is the source of truth under concurrent
   * accepts — a 23505 loses the race for THAT FRAGMENT and re-fetches by
   * span. Only the raced fragment's winner comes back; the others are this
   * call's own inserts.
   *
   * Span validation is `ends_at > starts_at` ONLY. Do NOT route through
   * `assertClockOrder`: paid-cancel accepts happen before the shift starts,
   * so `ends_at` is intentionally in the future — the future-bound that
   * protects real clock-outs would throw `CLOCK_OUT_IN_FUTURE` and (via the
   * shift accept path swallowing the error) leave the carer owed money with
   * no entry.
   *
   * Approved weeks: block the write with `TimeEntryNotEditableError`
   * rather than inserting and letting `rollUpIntoTimesheet` silently
   * un-approve the week. (The "add hours" paths differ on purpose — see
   * `writeAddedEntry`.)
   *
   * Exported at module scope as `recordCancellationPaidEntry` for the
   * orchestrator to wire into shift paid-cancel accept — do not duplicate
   * this write in the shift domain.
   */
  async recordCancellationPaidEntry(
    shift: CancellationPaidShiftInput
  ): Promise<TimeEntry[]> {
    if (!shift.cancellation_paid || !shift.carer_id) {
      return [];
    }

    // No shift-wide find-first any more. Since 053 a cancelled window can be
    // SEVERAL rows, and "one of them exists" is the wrong question — it would
    // return early after a partial write and never write the missing
    // fragment. Idempotency now falls out of the arithmetic instead: rows
    // already written are candidates below, so they are subtracted from the
    // remainder and a re-call writes only what is genuinely missing.
    this.assertCancellationPaidSpan(shift.starts_at, shift.ends_at);

    const household = await this.householdRepo.findById(shift.household_id);
    const timeZone = household?.timezone ?? 'UTC';
    const weekStartsOn = household?.week_starts_on ?? DEFAULT_WEEK_STARTS_ON;

    // Pay for the parts of the window that were ACTUALLY cancelled. Writing
    // the whole booked span over time she already worked is wrong twice over:
    // - across a RUNNING session it leaves no valid clock-out at all —
    //   `assertClockOrder` needs a finish after the clock-in, and every such
    //   finish would land inside the span — stranding the row permanently
    //   and, via the carer-global `time_entries_one_running_per_carer`,
    //   blocking clock-ins in every household she works for;
    // - across COMPLETED worked time it double-pays: `sumWorkedMinutes` and
    //   the earnings engine both add `worked` and `cancellation_paid` kinds,
    //   so the same minutes are banked twice.
    //
    // Writing nothing is equally wrong — it silently underpays her for every
    // hour that genuinely was cancelled. So pay the remainder, all of it:
    // worked time in the MIDDLE leaves two disjoint fragments and she is owed
    // both. Migration 053 keys the unique index on `(shift_id, clock_in_at)`
    // precisely so both can exist; before it, only one row per shift was
    // representable and this refused the shape outright.
    const alreadyBooked =
      await this.timeEntryRepo.listOverlapCandidatesForCarer(
        shift.carer_id,
        shift.starts_at,
        shift.ends_at
      );
    // THIS household's rows only. The cancelling household owes the window IT
    // booked; hours she worked for another family are not this household's
    // credit to take, and subtracting them made her pay depend on when the
    // reconcile job happened to run. The query is carer-global because the
    // OTHER question it serves (`assertNoOverlap`) has to be — one filter
    // here is cheaper than a second query.
    const thisHousehold = alreadyBooked.filter(
      row => row.household_id === shift.household_id
    );
    const startMs = new Date(shift.starts_at).getTime();
    const endMs = new Date(shift.ends_at).getTime();
    // Only real presence is subtracted from the BUDGET — a cancellation row
    // is money already spent on the window, not time she was there.
    const presence = thisHousehold.filter(
      row => row.kind !== 'cancellation_paid'
    );
    // The stretches that still have no row at all. Cancellation rows DO close
    // a gap here: they already cover it.
    const remainders = splitAtWeekBoundaries(
      remainingSpans(startMs, endMs, thisHousehold),
      timeZone,
      weekStartsOn
    );

    // Approved-week guard, AFTER the arithmetic and against EVERY fragment's
    // own week — the household's own first day, same as roll-ups /
    // writeAddedEntry. Checking only the window's start week was safe
    // while a cancellation was one row; an overnight window reaches the
    // following week, and `rollUpIntoTimesheet` un-approves whatever week it
    // lands on UNCONDITIONALLY — nulling the frozen gross a parent signed off.
    // Every fragment now lies inside ONE week (`splitAtWeekBoundaries`), so
    // taking each one's start week covers every week that can be touched. It
    // refuses BEFORE anything is written, so a partial write cannot leave one
    // fragment banked against a refusal.
    for (const weekStart of new Set(
      remainders.map(span =>
        weekStartOf(new Date(span.from), timeZone, weekStartsOn)
      )
    )) {
      const existing = await this.timesheetRepo.findByWeek(
        shift.household_id,
        shift.carer_id,
        weekStart
      );
      if (existing?.status === 'approved') {
        throw new TimeEntryNotEditableError('new', 'week_approved');
      }
    }

    // ROUND ONCE, AGAINST THE WINDOW (C7). Rounding every piece
    // independently drifts by up to a minute per boundary, and a middle split
    // has two of them: 11:00:20-12:00:40 gave 60 + 419 = 479 against a 480
    // window, 11:00:31-12:00:29 gave 481, and 08:00:00-09:00:30 gave 481 on
    // the half-minute tie (Math.round is half-up on both sides). ~£0.25 a
    // shift at £15/h, in a direction nobody chose.
    //
    // So the booked window is rounded ONCE and two things come off it: the
    // time she was PRESENT for (`presenceMinutesOf`) and the minutes this
    // window has ALREADY banked. What is left is apportioned across the
    // stretches still missing a row. The window therefore always banks
    // exactly what it booked, whatever has been written before and in
    // whatever order.
    //
    // These minutes are what gets PAID: `entryMinutes` reads
    // `scheduled_minutes` as authoritative for this kind, and the SQL twin in
    // 061_integrity_checks_departed_carers.sql re-checks the same sum.
    const bookedMinutes = Math.round((endMs - startMs) / 60_000);
    const budget = presence.reduce(
      (left, row) => left - presenceMinutesOf(row, startMs, endMs),
      bookedMinutes
    );
    if (budget < 0) {
      // Only reachable if the presence rows already cover more than the
      // window booked — drifted data, not arithmetic. Pay nothing rather than
      // a negative, and say so: `017`'s check constraints would not catch a
      // negative here, and a silent one becomes a wrong paycheck.
      logger.error('Cancellation residual went negative', {
        shiftId: shift.id,
        bookedMinutes,
        budget,
      });
    }
    // What is still OWED, apportioned across the fragments about to be
    // written, by duration. `allocateMinutes` is the one place this codebase
    // divides minutes, and it conserves exactly — so the window always banks
    // `budget`, whatever has already been written and in whatever order.
    //
    // Subtracting what is already banked is what keeps a REPAIR honest. A
    // reconcile re-run after the carer shortened a worked entry finds a small
    // freed sliver inside a gap the household has already paid most of;
    // apportioning the gap's whole worth to it banked 270 minutes for 30
    // minutes of window, permanently (NEW-9).
    //
    // WHOLLY INSIDE, not merely overlapping. `listOverlapCandidatesForCarer`
    // is inclusive at both ends and 055 permits touching ranges, so the
    // NEIGHBOURING cancelled shift's fragment comes back here too — a morning
    // 08:00-16:00 and an afternoon 16:00-20:00 are two windows, and counting
    // one against the other paid the second nothing at all. Containment is
    // the right test precisely because 055 keeps this household's
    // cancellation rows disjoint: a row inside this window can only be one of
    // this window's own.
    //
    // What this does NOT promise: that a fragment's minutes equal its own
    // rounded span. Sub-minute boundaries mean the window's rounded total is
    // not the sum of its pieces' rounded spans, and that difference has to
    // land somewhere; a randomized sweep over ~7,500 windows puts the worst
    // case at 2 minutes. The window total is the figure that must be exact,
    // and it always is.
    const alreadyBankedMinutes = thisHousehold.reduce(
      (sum, row) =>
        row.kind === 'cancellation_paid' &&
        row.clock_in_at !== null &&
        row.clock_out_at !== null &&
        // Instants, never the strings — PostgREST's `+00:00` and our own
        // `.000Z` are the same moment (CRIT-1).
        new Date(row.clock_in_at).getTime() >= startMs &&
        new Date(row.clock_out_at).getTime() <= endMs
          ? sum + Math.max(0, row.scheduled_minutes ?? 0)
          : sum,
      0
    );
    const owed = budget - alreadyBankedMinutes;
    if (owed < 0 && remainders.length > 0) {
      // The window has banked MORE than it booked and still has an unwritten
      // stretch — it cannot pay for it, and it cannot un-write the excess
      // either. Clamping to zero is right, staying quiet is not. NOTE this log
      // line is the ONLY detector: none of `run_integrity_checks`' checks
      // compares a shift's summed fragment minutes against its booked span, so
      // a fully-settled over-banked window (no unwritten stretch left) is
      // invisible everywhere. Unreachable after the containment fix except via
      // pre-fix leftovers or a manual DB edit; the upgrade path is a ninth
      // integrity check "Σ cancellation fragments per shift <= booked span".
      logger.error('Cancelled window has banked more than it booked', {
        shiftId: shift.id,
        bookedMinutes,
        alreadyBankedMinutes,
        unwrittenSpans: remainders.length,
      });
    }
    const shares = allocateMinutes(
      Math.max(0, owed),
      remainders.map(span => span.to - span.from)
    );

    const carerDisplayName = await this.resolveCarerDisplayName(shift.carer_id);
    const created: TimeEntry[] = [];
    for (const [index, span] of remainders.entries()) {
      created.push(
        await this.writeCancellationFragment(shift, {
          carerId: shift.carer_id,
          clockInAt: new Date(span.from).toISOString(),
          clockOutAt: new Date(span.to).toISOString(),
          carerDisplayName,
          timezone: timeZone,
          scheduledMinutes: shares[index] ?? 0,
        })
      );
    }

    // Roll up per fragment rather than once at the end: the roll-up is
    // idempotent and recomputes a whole week, and two fragments of an
    // overnight window can land in different weeks.
    for (const entry of created) {
      await this.rollUpIntoTimesheet(entry, shift.carer_id);
    }
    return created;
  }

  /**
   * Insert ONE fragment of a cancelled window, recovering the winner if a
   * concurrent accept got there first.
   *
   * The 23505 recovery is span-scoped, matching 053's
   * `(shift_id, clock_in_at)` unique index. A shift-wide re-fetch would be
   * ambiguous now that a window can be several rows — it could return a
   * different fragment than the one whose insert just lost.
   */
  private async writeCancellationFragment(
    shift: CancellationPaidShiftInput,
    fragment: {
      carerId: string;
      clockInAt: string;
      clockOutAt: string;
      carerDisplayName: string;
      timezone: string;
      /**
       * The minutes this fragment BANKS — computed once against the whole
       * window by the caller, never re-derived here from the fragment's own
       * span. Passed explicitly because it is the number that gets paid
       * (`entryMinutes`), and the last fragment's differs from its span.
       */
      scheduledMinutes: number;
    }
  ): Promise<TimeEntry> {
    try {
      return await this.timeEntryRepo.createSubmitted({
        household_id: shift.household_id,
        carer_id: fragment.carerId,
        carer_display_name: fragment.carerDisplayName,
        shift_id: shift.id,
        clock_in_at: fragment.clockInAt,
        clock_out_at: fragment.clockOutAt,
        break_minutes: 0,
        // This fragment's share of the window, never the shift's original
        // booking — a row claiming 480 scheduled while its clock times cover
        // 180 would misreport against itself. Within a minute of its own
        // span; the difference is the round-once residual (C7).
        scheduled_minutes: fragment.scheduledMinutes,
        // HOUSEHOLD zone, not `shift.timezone`. `local_date` is trigger-derived
        // from THIS column (017_time_tracking.sql) and every week read filters
        // on `local_date`, so a shift zone that disagrees files these paid
        // minutes into a week nobody sums.
        timezone: fragment.timezone,
        kind: 'cancellation_paid',
        status: 'submitted',
        note: null,
      });
    } catch (err) {
      if (err instanceof CancellationPaidAlreadyRecordedError) {
        const winner = await this.timeEntryRepo.findCancellationPaidForSpan(
          shift.id,
          fragment.clockInAt
        );
        if (winner) {
          return winner;
        }
        // The violation says a row exists; the re-fetch says it does not, so
        // the winner's transaction rolled back in between. Nothing was
        // written and nothing is owed to anyone yet — surfacing beats
        // returning null, which dropped the fragment with no error, no log
        // and no roll-up, and left the shift reading as settled.
        logger.error('Cancellation fragment lost its 23505 winner', {
          shiftId: shift.id,
          clockInAt: fragment.clockInAt,
        });
      }
      throw err;
    }
  }

  /**
   * Correct an already-clocked-out entry — the carer's own fix for a wrong
   * time, a missed break, or a forgotten clock-out she only noticed later
   * (Daylight UX P0-2). Carer-only, via the same `getOwnedTimeEntry` gate as
   * `clockOut`.
   *
   * Two things make this cheap rather than a second write path:
   * `rollUpIntoTimesheet` already DERIVES the week total from the week's
   * entries instead of incrementing one, so a corrected entry self-heals the
   * total; and its terminal-status branch already re-opens a timesheet the
   * parent has acted on. Neither needed changing.
   *
   * Editable only while the week is unapproved. Once a parent has approved,
   * the week is a signed agreement — the way back in is the parent's own
   * query flow, not a silent edit that would revoke an approval they gave.
   *
   * A `running` entry is editable too, but ONLY its start and its note. She
   * taps Clock in twenty minutes after she actually started, notices while
   * still on the clock, and must not have to work the whole shift around a
   * number she knows is wrong. This used to be refused on the grounds that
   * "clocking out IS its edit" — which was true only because the row had one
   * pair of clock columns and an edit destroyed the app's only observation.
   * Since 113 the observation is frozen in `observed_clock_in_at` and the
   * correction cannot erase it, so the refusal has nothing left to protect.
   *
   * Her FINISH and her BREAK stay refused while running: neither has
   * happened yet, and `clockOut` is the path that records them.
   */
  async updateEntry(
    userId: string,
    timeEntryId: string,
    input: UpdateTimeEntryInput
  ): Promise<TimeEntry> {
    const entry = await this.queries.getOwnedTimeEntry(userId, timeEntryId);
    const isRunning = entry.status === 'running';
    if (entry.status !== 'submitted' && !isRunning) {
      throw new TimeEntryNotEditableError(timeEntryId, entry.status);
    }
    // A shift still in progress has no finish and no break to correct.
    // Reachable only from a client bug — no surface offers either field on a
    // running row — so it stays a refusal rather than being quietly ignored,
    // which would report success for a write that never happened.
    if (
      isRunning &&
      (input.clock_out_at !== undefined || input.break_minutes !== undefined)
    ) {
      throw new TimeEntryNotEditableError(timeEntryId, 'running');
    }
    // Cancellation pay is system-generated compensation, not a record of
    // something she did, so there is nothing here for her to correct. Since
    // C7 its PAY is the stored `scheduled_minutes`, apportioned once against
    // the whole cancelled window: moving the clock times would leave a row
    // reading three hours while banking four, and would corrupt the presence
    // arithmetic the next reconcile run does over that same window. A wrong
    // cancellation is fixed by fixing the shift.
    if (entry.kind === 'cancellation_paid') {
      throw new TimeEntryNotEditableError(timeEntryId, 'cancellation_paid');
    }

    const originalClockInAt = entry.clock_in_at;
    if (!originalClockInAt) {
      throw new InvalidClockTimesError('MISSING_CLOCK_TIME', { timeEntryId });
    }
    // Same hard block, anchored on the ROW: its own household and the local
    // date it was written under (recomputed from the frozen `clock_in_at` +
    // `timezone` pair the rest of this method anchors on, rather than
    // trusting the denormalised `local_date`). The carer is `userId` — the
    // caller `getOwnedTimeEntry` just proved owns this entry — for the same
    // reason `clockOut`'s roll-up passes it: `entry.carer_id` is nullable
    // once a deleted carer's rows survive without it.
    await this.termsGate.assertAgreed(
      entry.household_id,
      userId,
      localDateOf(new Date(originalClockInAt), entry.timezone)
    );

    // A runner has no finish to order against, so the pair check does not
    // apply — `assertClockOrder` would throw MISSING_CLOCK_TIME on the null.
    // The running variant bounds the START instead: not in the future, and
    // not so far back that the session already exceeds the span ceiling.
    const {
      clockInAt,
      clockOutAt,
    }: { clockInAt: string; clockOutAt: string | null } = isRunning
      ? {
          clockInAt: this.assertRunningClockStart(
            input.clock_in_at ?? originalClockInAt
          ),
          clockOutAt: null,
        }
      : this.assertClockOrder(
          input.clock_in_at ?? originalClockInAt,
          input.clock_out_at ?? entry.clock_out_at
        );

    // The ROW's own frozen zone, not the household's current one. `local_date`
    // was derived from this column when the row was written and nothing
    // rewrites it, so the household PATCHing its timezone would otherwise
    // make this guard check one week while `rollUpIntoTimesheet` rewrites
    // another — an edit on an approved week would slip straight through
    // (F-B1-4, same family). Anchoring here keeps guard, week-crossing check
    // and roll-up bucket on one source: `weekStartOf(clock_in, entry.timezone)`
    // is by construction `weekStartOfLocalDate(entry.local_date)`, and the
    // trigger recomputes `local_date` from this same unchanged column.
    const timeZone = entry.timezone;
    const weekStartsOn = await this.weekStartsOnFor(entry.household_id);
    const weekStart = weekStartOf(
      new Date(originalClockInAt),
      timeZone,
      weekStartsOn
    );

    // ponytail: a clock edit that crosses a week boundary is rejected
    // rather than handled — `rollUpIntoTimesheet` recomputes ONE week, so
    // moving an entry out of this one would leave the week it left behind
    // overstated. Both ends must stay in the original week: checking only
    // clock-in let a finish land on the following Sunday and still price
    // entirely into the original week. Teach the roll-up to take both weeks
    // if overnight corrections across a week boundary ever turn out to matter.
    if (
      weekStartOf(new Date(clockInAt), timeZone, weekStartsOn) !== weekStart
    ) {
      throw new InvalidClockTimesError('CLOCK_IN_CHANGES_WEEK', {
        timeEntryId,
        weekStart,
      });
    }
    // Skipped for a runner: there is no finish yet, so nothing can carry the
    // week. Her eventual clock-out gets its own boundary handling, and unlike
    // this refusal that path SPLITS rather than rejecting — a clock-out must
    // never fail (F-B2-4).
    if (
      clockOutAt !== null &&
      weekStartOf(new Date(clockOutAt), timeZone, weekStartsOn) !== weekStart
    ) {
      throw new InvalidClockTimesError('CLOCK_OUT_CHANGES_WEEK', {
        timeEntryId,
        weekStart,
        clockOutAt,
      });
    }

    const timesheet = await this.timesheetRepo.findByWeek(
      entry.household_id,
      userId,
      weekStart
    );
    if (timesheet?.status === 'approved') {
      throw new TimeEntryNotEditableError(timeEntryId, 'week_approved');
    }

    await this.assertNoOverlap(
      entry.household_id,
      userId,
      clockInAt,
      clockOutAt,
      timeEntryId
    );

    // The observed pair is NEVER written here, and that omission is the only
    // thing making it immutable — there is no column grant and no trigger
    // enforcing it (none in migrations/0001_triggers.sql). A correction moves the
    // EFFECTIVE times; what the app watched is evidence and does not move
    // with them. `timeEntryRepo.update` passes whatever it is given straight
    // to the database, so naming either column below would silently overwrite the
    // observation this whole feature exists to preserve.
    const patch: Partial<TimeEntry> = {};
    if (input.clock_in_at !== undefined) patch.clock_in_at = input.clock_in_at;
    if (input.clock_out_at !== undefined)
      patch.clock_out_at = input.clock_out_at;
    if (input.break_minutes !== undefined)
      patch.break_minutes = input.break_minutes;
    if (input.note !== undefined) patch.note = input.note;

    const updated = await this.timeEntryRepo.update(timeEntryId, patch);
    await this.rollUpIntoTimesheet(updated, userId);
    return updated;
  }

  /**
   * Soft-delete the carer's own entry — an accidental clock-in, a duplicate, a
   * retroactive entry on the wrong day. The row persists (`status = 'voided'`)
   * so the ledger is evidence; a voided entry did not happen and earns nothing.
   *
   * Gates inherit `updateEntry`'s ownership, cancellation-pay refusal, and
   * approved-week check (anchored on the row's frozen `timezone` /
   * `clock_in_at`, never the household's current zone). The one deliberate
   * divergence: `running` entries are voidable — nothing is banked yet and
   * accidental clock-in is the primary case.
   *
   * IDEMPOTENT — same reasoning as `timeOffCommandService.cancel` (BLOCKER 1):
   * a second void returns the row as it stands and rolls up only once.
   */
  async voidEntry(userId: string, timeEntryId: string): Promise<TimeEntry> {
    const entry = await this.queries.getOwnedTimeEntry(userId, timeEntryId);

    if (entry.status === 'voided') {
      return entry;
    }

    if (entry.kind === 'cancellation_paid') {
      throw new TimeEntryNotEditableError(timeEntryId, 'cancellation_paid');
    }

    if (entry.status !== 'running' && entry.status !== 'submitted') {
      throw new TimeEntryNotEditableError(timeEntryId, entry.status);
    }

    const originalClockInAt = entry.clock_in_at;
    if (originalClockInAt) {
      // Same anchor as `updateEntry` — the row's frozen zone, not the
      // household's current one (F-B1-4).
      const timeZone = entry.timezone;
      const weekStart = weekStartOf(
        new Date(originalClockInAt),
        timeZone,
        await this.weekStartsOnFor(entry.household_id)
      );

      const timesheet = await this.timesheetRepo.findByWeek(
        entry.household_id,
        userId,
        weekStart
      );
      if (timesheet?.status === 'approved') {
        throw new TimeEntryNotEditableError(timeEntryId, 'week_approved');
      }
    }

    const voided = await this.timeEntryRepo.voidById(timeEntryId);
    if (voided) {
      await this.rollUpIntoTimesheet(voided, userId);
      return voided;
    }
    // `voidById` is a CONDITIONAL write (`.neq('status','voided')`), so a
    // racing second DELETE matches no row and returns null. That is what
    // makes this idempotent under concurrency rather than just on a re-read:
    // a plain `update` would let both callers roll up, double-counting the
    // week. Same shape as `carer_time_off`'s `cancelById` (BLOCKER 1).
    return { ...entry, status: 'voided' };
  }

  /**
   * Reject clock times that can't describe a real session. Mirrors the DB's
   * `time_entries_clock_order` check (017_time_tracking.sql) so a bad edit
   * comes back as a 400 the client can render, instead of a constraint
   * violation surfacing as a 500 — and adds the bounds the DB cannot know
   * about: a finish may not be in the future, and a single session may not
   * exceed `MAX_SESSION_SPAN_MS`. `clockOut`, `createRetroactiveEntry`, and
   * `updateEntry` all route through here, so one guard covers every write
   * path that invents worked hours.
   *
   * Returns the pair it validated so callers get the non-null narrowing for
   * free rather than re-asserting it.
   *
   * Not for `recordCancellationPaidEntry` — paid-cancel spans are often
   * still in the future and are already bounded by the shift; use
   * `assertCancellationPaidSpan` instead.
   */
  private assertClockOrder(
    clockInAt: string | null,
    clockOutAt: string | null
  ): { clockInAt: string; clockOutAt: string } {
    if (!clockInAt || !clockOutAt) {
      throw new InvalidClockTimesError('MISSING_CLOCK_TIME');
    }
    const inMs = new Date(clockInAt).getTime();
    const outMs = new Date(clockOutAt).getTime();
    if (outMs <= inMs) {
      throw new InvalidClockTimesError('CLOCK_OUT_BEFORE_CLOCK_IN', {
        clockInAt,
        clockOutAt,
      });
    }
    if (outMs - inMs > MAX_SESSION_SPAN_MS) {
      throw new InvalidClockTimesError('CLOCK_SPAN_TOO_LONG', {
        clockInAt,
        clockOutAt,
        maxSpanMs: MAX_SESSION_SPAN_MS,
      });
    }
    if (outMs > Date.now() + CLOCK_SKEW_TOLERANCE_MS) {
      throw new InvalidClockTimesError('CLOCK_OUT_IN_FUTURE', { clockOutAt });
    }
    return { clockInAt, clockOutAt };
  }

  /**
   * The same bounds as `assertClockOrder`, for a session with no finish yet —
   * a carer correcting her start while still on the clock.
   *
   * A SIBLING rather than a widening of `assertClockOrder`, deliberately:
   * that function's `{ clockInAt: string; clockOutAt: string }` return is
   * what every caller relies on to narrow both ends to non-null, and making
   * the finish optional there would push a null into `clockOut` and
   * `createRetroactiveEntry`, which have no branch for one.
   *
   * Two of the four pair checks survive with a meaning:
   * - the future bound, now on the START — she cannot have begun a shift that
   *   has not happened, within the same skew tolerance a clock-out gets;
   * - the span ceiling, measured from the NEW start to now, so a correction
   *   that would retroactively stretch a live session past
   *   `MAX_SESSION_SPAN_MS` is refused. Measured against the new value, not
   *   the stored one, or a runner already over the ceiling could be dragged
   *   further back.
   *
   * The ordering check has no counterpart (there is nothing to order against)
   * and `MISSING_CLOCK_TIME` keeps its meaning for the start alone.
   */
  private assertRunningClockStart(clockInAt: string | null): string {
    if (!clockInAt) {
      throw new InvalidClockTimesError('MISSING_CLOCK_TIME');
    }
    const inMs = new Date(clockInAt).getTime();
    const nowMs = Date.now();
    if (inMs > nowMs + CLOCK_SKEW_TOLERANCE_MS) {
      throw new InvalidClockTimesError('CLOCK_IN_IN_FUTURE', { clockInAt });
    }
    if (nowMs - inMs > MAX_SESSION_SPAN_MS) {
      throw new InvalidClockTimesError('CLOCK_SPAN_TOO_LONG', {
        clockInAt,
        maxSpanMs: MAX_SESSION_SPAN_MS,
      });
    }
    return clockInAt;
  }

  /**
   * Paid-cancel span check: `ends_at` must be after `starts_at`, matching
   * the DB's `time_entries_clock_order`. Deliberately omits the
   * "not in the future" bound — see `recordCancellationPaidEntry`.
   */
  private assertCancellationPaidSpan(startsAt: string, endsAt: string): void {
    const startMs = new Date(startsAt).getTime();
    const endMs = new Date(endsAt).getTime();
    if (!(endMs > startMs)) {
      throw new InvalidClockTimesError('CLOCK_OUT_BEFORE_CLOCK_IN', {
        clockInAt: startsAt,
        clockOutAt: endsAt,
      });
    }
  }

  /**
   * Reject a span that intersects another entry for the same carer — ANY
   * other entry, in any week, running or finished.
   *
   * Candidates come from `listOverlapCandidatesForCarer`, which asks about
   * CLOCK INSTANTS, not `local_date`. The week-filtered lookup this used to
   * do had three holes, all of them ways to bank the same minutes twice or
   * to strand a row nobody can clock out (F-B1-1, F-B2-4):
   * - an entry on the other side of the week boundary is filed under the
   *   previous week
   *   and was simply invisible — and a legitimate overnight session is well
   *   inside `MAX_SESSION_SPAN_MS`, so this is ordinary, not exotic;
   * - `clockOut` derived the week from the clock-IN alone, so a finish
   *   landing in the next week was checked against the wrong week entirely;
   * - a RUNNING entry was skipped outright, in every week.
   *
   * `clockOutAt` is null for a clock-IN: there is no finish yet, so the
   * prospective entry is the instant it starts (see `spansOverlap`).
   * `excludeEntryId` lets `updateEntry`/`clockOut` ignore the row being
   * written so it never counts as overlapping itself.
   *
   * Since 055 there IS a DB backstop: two `tstzrange` exclusion constraints
   * reproduce the permission table below exactly (worked-vs-worked per carer,
   * and anything-vs-anything within one household, cancellation pay exempt
   * across households). This check is still the one that produces a
   * renderable 409 instead of a 23P01 — and it sees RUNNING rows, which the
   * constraints deliberately do not. The two must stay in agreement; 055's
   * header is the spec both are written against.
   */
  private async assertNoOverlap(
    householdId: string,
    carerId: string,
    clockInAt: string,
    clockOutAt: string | null,
    excludeEntryId?: string,
    // A parent writing for the nanny must not learn the times of her work
    // for ANOTHER household: the refusal stays, the details go.
    redactOtherHouseholds = false
  ): Promise<void> {
    const inMs = new Date(clockInAt).getTime();
    const outMs = clockOutAt === null ? null : new Date(clockOutAt).getTime();
    const candidates = await this.timeEntryRepo.listOverlapCandidatesForCarer(
      carerId,
      clockInAt,
      clockOutAt ?? clockInAt
    );
    for (const other of candidates) {
      if (excludeEntryId && other.id === excludeEntryId) continue;
      if (!other.clock_in_at) continue;
      const otherIn = new Date(other.clock_in_at).getTime();
      const otherOut = other.clock_out_at
        ? new Date(other.clock_out_at).getTime()
        : null;
      if (!spansOverlap(inMs, outMs, otherIn, otherOut)) continue;
      // Every caller writes WORKED time, so two clauses decide it:
      //   other is worked      -> refuse, she cannot be in two places at once
      //   same household       -> refuse, that is the within-household
      //                           double-bank (`sumWorkedMinutes` and the
      //                           earnings engine add both kinds together)
      // Anything else is another household's `cancellation_paid`, which is
      // compensation for time deliberately NOT worked and therefore does not
      // occupy the clock. She may work for B inside a window A is paying her
      // to have free.
      if (other.kind !== 'worked' && other.household_id !== householdId) {
        continue;
      }
      if (redactOtherHouseholds && other.household_id !== householdId) {
        throw new TimeEntryOverlapError();
      }
      throw new TimeEntryOverlapError({
        clockInAt,
        clockOutAt,
        overlappingEntryId: other.id,
        overlappingClockInAt: other.clock_in_at,
        overlappingClockOutAt: other.clock_out_at,
      });
    }
  }

  /**
   * Owner/parent only. Requires submitted hours to act on.
   *
   * THE MOMENT MONEY STOPS BEING DERIVED. Three steps, and the ordering of
   * the last two is the whole design (TIER0-PLAN.md Phase 2, review finding
   * 13, Phase 2 review finding 1, `docs/11-MONEY.md` §3):
   *
   * 1. Gate on role and status, as this method always has — and remember the
   *    VERSION of the row that gating was done against (`updated_at`).
   * 2. Compute the week's earnings from the entries as they stand right now.
   * 3. Write the snapshot AND the status flip in ONE conditional update
   *    (`... where status = 'submitted' and updated_at = <that version>`).
   *
   * Between 1 and 3 a concurrent clock-out can roll new hours into this week
   * — that is D1's exact surface, and here it would freeze a gross figure
   * that no longer describes the hours on the row.
   *
   * The status half of the predicate catches the roll-up that RE-OPENS an
   * approved or queried week. It does not catch the far more ordinary one:
   * `rollUpIntoTimesheet` writing new `total_minutes` onto a week that was
   * already `submitted` leaves the status untouched, so a status-only
   * predicate would still match and would stamp `approved` — with the OLD
   * gross — over the new hours. The version half closes that: `updated_at` is
   * bumped by the `set_timesheets_updated_at` trigger on every write to the
   * row, so any roll-up at all invalidates this approve.
   *
   * The version is read BEFORE the compute rather than after, deliberately.
   * The engine's own reads happen inside step 2, so a roll-up landing
   * mid-compute must also invalidate the result; anchoring on the earlier
   * value is the conservative choice, and its only cost is an occasional
   * spurious retry.
   *
   * Either way there is no interleaving that produces a snapshot without an
   * approval, an approval without its snapshot, or an approval covering hours
   * nobody looked at.
   *
   * The lost-race failure is `TimesheetNotActionableError` — the same error
   * `assertActionable` raises for a stale status, because it is the same
   * situation, just noticed a few milliseconds later. Both raises live in
   * this method's flow so they cannot drift apart. The parent simply approves
   * again, this time against the hours that are actually there.
   *
   * THE OPTIONAL ADJUSTMENT rides the same atomic write, deliberately: it is a
   * parameter of the approval, not a second endpoint and not a persisted
   * pre-approval state. It exists in exactly one place — inside the frozen
   * snapshot — so "a submitted week has no adjustment" needs no code to be
   * true, and every existing clearing path (`rollUpIntoTimesheet`, `reopen`)
   * drops it for free by nulling the same four columns it lives in.
   *
   * A lost CAS race therefore also drops the adjustment, which is correct: it
   * was decided against hours that have since moved. The client keeps its
   * staged value for the retry.
   */
  async approve(
    userId: string,
    timesheetId: string,
    input?: ApproveTimesheetInput
  ): Promise<Timesheet> {
    const timesheet = await this.queries.getOwnedTimesheet(userId, timesheetId);
    await this.assertWriteMember(userId, timesheet.household_id);
    this.assertActionable(timesheet);

    // One instant for the approval and the snapshot: they describe the same
    // event, and two `new Date()` calls would let them disagree.
    const at = new Date().toISOString();
    const adjustment = input?.adjustment ?? null;
    const snapshot = await this.computeSnapshot(
      timesheet,
      at,
      userId,
      adjustment
    );

    const approved = await this.timesheetRepo.approveSubmittedWithEarnings(
      timesheetId,
      { approved_by: userId, approved_at: at, ...snapshot },
      timesheet.updated_at
    );
    if (!approved) {
      throw new TimesheetNotActionableError(timesheetId, 'changed_since_read');
    }

    // Carer currently only learns of an approved week by opening Hours — push
    // her so she knows her pay is final for the week. Fire-and-forget: a push
    // failure must never fail the approval write the parent already completed.
    if (approved.carer_id) {
      try {
        this.push.notifyUser(
          approved.carer_id,
          this.approvalPushPayload(
            approved.id,
            approved.household_id,
            approved.week_start,
            snapshot.earnings,
            !!adjustment
          )
        );
      } catch {
        // notifyUser is sync fire-and-forget; swallow any unexpected throw
      }
    }

    return toWireTimesheet(approved);
  }

  /**
   * One-way Hours receipt: WHETHER a parent opened this week in the app,
   * never how many times. Mirrors `TermsProposalCommandService.markViewed`.
   *
   * The AUTHOR of the hours (the carer) never stamps — otherwise "opened by
   * the household" on her Hours screen would mean she looked at her own
   * week. A removed member is refused by `assertWriteMember`. An already-
   * stamped row, or a week that is not `submitted`/`queried`, is a no-op
   * return. No push: a receipt is not a notification.
   *
   * `now` is injectable so tests can pin the ISO string the repository sees.
   */
  async markParentViewed(
    userId: string,
    timesheetId: string,
    now: () => Date = () => new Date()
  ): Promise<Timesheet> {
    const timesheet = await this.queries.getOwnedTimesheet(userId, timesheetId);
    await this.assertWriteMember(userId, timesheet.household_id);
    if (
      timesheet.parent_viewed_at ||
      !QUERYABLE_STATUSES.has(timesheet.status)
    ) {
      return toWireTimesheet(timesheet as TimesheetRow);
    }
    return toWireTimesheet(
      (await this.timesheetRepo.stampParentViewed(
        timesheet.id,
        now().toISOString()
      )) ?? (timesheet as TimesheetRow)
    );
  }

  /**
   * N17 / §2.3b (D-32 extension, 3-U3): `week_below_guarantee` REPLACES
   * `timesheet_approved` — never both — for a week whose FROZEN snapshot
   * still carries a `guaranteed_topup` line. The unconditional top-up
   * (`earningsService.ts`) already made this week whole for every OTHER
   * shortfall; a line surviving into the SNAPSHOT means the guarantee
   * itself was still short, or no arrangement covered every day — a fact
   * about her pay, final now that the snapshot is frozen, not a mid-week
   * figure in motion (§1.6's "wrong an hour later" reasoning stops applying
   * the moment it freezes).
   *
   * A8 still binds on the money here exactly as it does for the plain
   * approval push: the hours are the subject, the gross figure stays OUT of
   * the body. `snapshot.earnings` is only ever non-null on the `ok` arm (see
   * `computeSnapshot`), which is also the only arm a `guaranteed_topup` line
   * could exist on — an unpriceable week never fabricates a guarantee claim.
   */
  private approvalPushPayload(
    timesheetId: string,
    householdId: string,
    weekStart: string,
    rawEarnings: TimesheetEarningsSnapshot['earnings'],
    hasAdjustment: boolean
  ): PushPayload {
    // `rawEarnings` is `unknown` (the interface's own doc comment: "every
    // reader must parse it through WeekEarningsSchema") — the SAME rule
    // `earningsFor` applies on the read side. A parse failure here falls
    // through to the plain approval push below, never a fabricated
    // guarantee claim built on a shape that isn't actually `ok`.
    const parsed = WeekEarningsSchema.safeParse(rawEarnings);
    const earnings = parsed.success ? parsed.data : null;
    const topup =
      earnings?.status === 'ok'
        ? earnings.lines.find(
            line => line.kind === EARNINGS_LINE_KINDS.GUARANTEED_TOPUP
          )
        : undefined;
    if (
      topup &&
      earnings?.status === 'ok' &&
      earnings.guaranteed_minutes_per_week !== null
    ) {
      const payableMinutes =
        earnings.guaranteed_minutes_per_week - topup.minutes;
      return {
        title: 'Hours approved',
        body: `Your week of ${formatPushWeekDate(weekStart)} was approved at ${formatPushHours(payableMinutes)} — ${formatPushHours(topup.minutes)} under your ${formatPushHours(earnings.guaranteed_minutes_per_week)} guarantee.`,
        data: {
          type: PUSH_NOTIFICATION_TYPES.WEEK_BELOW_GUARANTEE,
          timesheetId,
          householdId,
          weekStart,
        },
      };
    }
    return {
      title: 'Hours approved',
      // Body copy only — same type, same title, same payload, so nothing
      // downstream forks on this. The FIGURE is deliberately absent: a
      // lock screen carries no state label, and `docs/11-MONEY.md` §3
      // forbids an unlabelled amount. "Open Hours to see it" is the
      // honest version.
      body: hasAdjustment
        ? 'A parent approved your hours this week, with an adjustment included.'
        : 'A parent approved your hours this week.',
      data: {
        type: PUSH_NOTIFICATION_TYPES.TIMESHEET_APPROVED,
        timesheetId,
        householdId,
        weekStart,
      },
    };
  }

  /**
   * The four snapshot columns for a week about to be approved.
   *
   * AN UNPRICEABLE WEEK IS REFUSED (`TimesheetNotPriceableError`, 409): a
   * carer-less week (`carer_id` NULL after account deletion — 033) or a
   * non-`ok` engine arm (`no_arrangement`, `currency_change`). An approved row
   * must carry all four columns (`timesheets_approved_has_snapshot`), and
   * writing `0` to satisfy it would be exactly the silently-wrong zero
   * `docs/11-MONEY.md` §4 forbids. Refusing here, before the CAS, keeps the
   * week `submitted` instead of dying on the CHECK as a raw 500.
   *
   * THE ADJUSTMENT'S VALIDATION ORDER IS THE DESIGN, not an accident of where
   * the code was easiest to insert:
   *
   * 1. An unpriceable week (no carer, no arrangement, a currency change)
   *    refuses an adjustment outright — no base, no number (§4). Without an
   *    adjustment the same week is refused as `TimesheetNotPriceableError`.
   * 2. The existing computed-gross > MAX check stays FIRST, ahead of the
   *    fold. An oversized `hours x rate` is a problem with the RATE and must
   *    be reported as one; letting a negative adjustment pull it back under
   *    the cap would hide a broken arrangement behind a parent's deduction.
   * 3. Only then is the adjustment folded, and the result bounded at both
   *    ends. Neither bound clamps.
   *
   * The column `gross_minor` and the jsonb's own `gross_minor` are written
   * from the SAME `adjusted` binding, so they cannot disagree — which is what
   * lets payments Gate 4, the CSV export and every frozen read stay correct
   * with no change at all.
   *
   * Every non-null exit stamps `v: 1` — the jsonb's FORMAT version, not the
   * week's. Absent still means v1 (nothing is backfilled), so the stamp buys
   * nothing today; it exists so that a v2 writer can only ever ship AFTER a
   * reader that recognises it, because an unstamped v2 would be read as v1
   * (`WeekEarningsSchema`'s `SnapshotFormatVersionSchema`). The cleared exit
   * writes no jsonb at all and so carries no version.
   */
  private async computeSnapshot(
    timesheet: Timesheet,
    computedAt: string,
    userId: string,
    adjustment: NonNullable<ApproveTimesheetInput['adjustment']> | null
  ): Promise<TimesheetEarningsSnapshot> {
    if (!timesheet.carer_id) {
      if (adjustment) {
        throw new TimesheetAdjustmentNotAllowedError(
          timesheet.id,
          'carer_removed'
        );
      }
      throw new TimesheetNotPriceableError(timesheet.id, 'carer_removed');
    }
    const earnings: WeekEarnings = await this.earnings.computeForWeek(
      timesheet.household_id,
      timesheet.carer_id,
      timesheet.week_start
    );
    if (earnings.status !== EARNINGS_RESULT_STATUSES.OK) {
      if (adjustment) {
        throw new TimesheetAdjustmentNotAllowedError(
          timesheet.id,
          earnings.status
        );
      }
      throw new TimesheetNotPriceableError(timesheet.id, earnings.status);
    }
    // INDIVIDUALLY-CAPPED INPUTS MULTIPLY INTO UNBOUNDED COMPUTED MONEY — the
    // DB CHECK is the backstop, this guard is the clean failure.
    // `rate_minor` is capped at MAX_MONEY_MINOR (041/063 and the Zod schema)
    // and a week bounds the hours, and neither bound says anything about
    // `hours x rate`: 40 hours at the schema-legal maximum rate computes
    // 3_999_999_960, past migration 063's `timesheets_gross_minor_upper` AND
    // past int4, so the approve write below died on a raw Postgres "value out
    // of range" — a 500 for the parent, unattributable in the logs. Refusing
    // here, where the ok-arm's gross is first known and before the CAS, makes
    // it a readable 400 with the offending figure attached.
    //
    // NOT CLAMPED, deliberately (`docs/11-MONEY.md` §1): a gross trimmed to
    // fit is a wrong figure a parent would sign off and a nanny would be paid.
    // Only the `ok` arm reaches here — the unpriceable arms returned NULL
    // above and have no product to bound.
    if (earnings.gross_minor > MAX_MONEY_MINOR) {
      throw new TimesheetGrossTooLargeError(
        timesheet.id,
        earnings.gross_minor,
        MAX_MONEY_MINOR
      );
    }

    if (!adjustment) {
      return {
        gross_minor: earnings.gross_minor,
        currency: earnings.currency,
        earnings: { ...earnings, v: 1 },
        earnings_computed_at: computedAt,
      };
    }

    const adjusted = earnings.gross_minor + adjustment.amount_minor;
    // Refused, never clamped, at BOTH ends (`docs/11-MONEY.md` §1). A gross
    // floored at zero — or trimmed to the cap — is a figure nobody chose,
    // frozen into a snapshot and paid against.
    if (adjusted < 0) {
      throw new TimesheetAdjustmentNegativeGrossError(
        timesheet.id,
        earnings.gross_minor,
        adjustment.amount_minor
      );
    }
    if (adjusted > MAX_MONEY_MINOR) {
      throw new TimesheetGrossTooLargeError(
        timesheet.id,
        adjusted,
        MAX_MONEY_MINOR
      );
    }

    // Trimmed here as well as on the wire: the route's Zod schema already
    // trims, and a service is not entitled to assume its only caller is the
    // route. The note lands in a permanent snapshot the carer reads.
    return {
      gross_minor: adjusted,
      currency: earnings.currency,
      earnings: {
        ...earnings,
        v: 1,
        gross_minor: adjusted,
        adjustment: {
          amount_minor: adjustment.amount_minor,
          note: adjustment.note.trim(),
          created_by: userId,
          created_at: computedAt,
        },
      },
      earnings_computed_at: computedAt,
    };
  }

  /**
   * Owner/parent only. "Query Thursday" — names the disagreement rather than
   * silently withholding payment.
   *
   * A RE-QUERY SUPERSEDES RATHER THAN BLOCKS (D-19): `queried` is an
   * actionable status here, not a refusal. A parent who spots a second
   * problem after asking about the first must be able to say so, and the
   * thread shows both questions in order — no "superseded" label, the order
   * already says it. `query_note` takes the newest text, the thread keeps
   * every one.
   */
  async query(
    userId: string,
    timesheetId: string,
    input: QueryTimesheetInput
  ): Promise<Timesheet> {
    const timesheet = await this.queries.getOwnedTimesheet(userId, timesheetId);
    await this.assertWriteMember(userId, timesheet.household_id);
    if (!QUERYABLE_STATUSES.has(timesheet.status)) {
      throw new TimesheetNotActionableError(timesheetId, timesheet.status);
    }

    const updated = await this.timesheetRepo.queryFromActionable(
      timesheetId,
      timesheet.updated_at,
      input.note
    );
    if (!updated) {
      throw new TimesheetNotActionableError(timesheetId, 'changed_since_read');
    }

    const auditEvent: NewShiftEventInput = {
      household_id: timesheet.household_id,
      shift_id: null,
      local_date: timesheet.week_start,
      actor_id: userId,
      event_type: 'timesheet_queried',
      payload: {
        timesheetId,
        note: input.note,
        weekStart: timesheet.week_start,
      },
    };
    try {
      await this.eventRepo.insertMany([auditEvent]);
    } catch {
      // Day-thread append is best-effort audit: the query write already
      // succeeded and must not be rolled back for a logging failure.
    }

    // Carer currently only learns of a queried week by opening Hours — push
    // her so she can respond. Fire-and-forget: a push failure must never
    // fail the query write the parent already completed.
    if (updated.carer_id) {
      try {
        this.push.notifyUser(updated.carer_id, {
          title: 'Hours queried',
          // THE BODY CARRIES THE NOTE (D-18, §1.4). This is her own pay
          // record on her own device — there is no A8-style argument for
          // withholding the question itself, and the whole of gap P1 was that
          // she could not read it. The title already says which fact this is,
          // so the note needs no prefix. Falls back to the generic sentence
          // only if the note is somehow empty.
          body:
            trimForPush(input.note) ??
            'A parent has a question about your hours this week.',
          data: {
            type: PUSH_NOTIFICATION_TYPES.TIMESHEET_QUERIED,
            timesheetId: updated.id,
            householdId: updated.household_id,
            weekStart: updated.week_start,
          },
        });
      } catch {
        // notifyUser is sync fire-and-forget; swallow any unexpected throw
      }
    }

    return toWireTimesheet(updated);
  }

  /**
   * Owner/parent only. Undo for `approve`: return an approved week to
   * `submitted` and clear the frozen earnings snapshot so corrections can
   * land again. Without this, an approved week that is no longer the current
   * week is permanently frozen — every write path rejects it, and even
   * `query` is refused because only `submitted` is actionable.
   *
   * The write is `reopenFromApproved` — one conditional statement carrying
   * the status, the cleared approval stamp and `CLEARED_EARNINGS_SNAPSHOT`,
   * compare-and-set on the version of the row this method read, so a week
   * re-approved underneath it loses the race instead of losing a snapshot.
   * The caller-supplied reason is written BOTH as
   * display state on the timesheet row (`reopen_reason`, cleared on the
   * next approve) AND as an append-only day-thread event — reopening is a
   * money-visible act and must not be silent. Deliberately NOT on
   * `query_note`: that column means "a parent queried this week", and
   * `ParentWeekView` renders it as "Queried: {{note}}" whenever the status
   * is 'queried'. Writing a reopen reason there would mislabel an
   * undo-approve as an open dispute the next time anyone reads the row.
   * The two are different facts about a week and must not share a column.
   */
  async reopen(
    userId: string,
    timesheetId: string,
    input: ReopenTimesheetInput
  ): Promise<Timesheet> {
    const timesheet = await this.queries.getOwnedTimesheet(userId, timesheetId);
    await this.assertWriteMember(userId, timesheet.household_id);
    if (timesheet.status !== 'approved') {
      throw new TimesheetNotActionableError(timesheetId, timesheet.status);
    }

    // A WEEK WITH PAYMENTS IS NOT REOPENABLE (102, gap P1). Every payment
    // against this week was bounded by the `gross_minor` this write is about
    // to null, and `payments` is APPEND-ONLY — there is no edit path back, so
    // the balance simply goes negative and stays there. Refused rather than
    // absorbed: the parent is standing in front of a screen that already
    // shows what has been paid, and "adjust it in the next payment" is a
    // thing she can actually do, unlike un-paying a week.
    //
    // The SAME 409 the status refusal above raises, with `has_payments` in
    // the `status` slot, so the client branches on one error shape rather
    // than learning a second one. This read is unlocked and cannot be
    // otherwise from here — migration 102's `timesheets_refuse_reopen_when_paid`
    // trigger closes the window underneath it, inside the writing
    // transaction; this check exists so the ordinary case answers with a
    // message someone can act on instead of a raw constraint violation.
    const recorded = await this.payments.listForTimesheet(timesheetId);
    if (recorded.length > 0) {
      throw new TimesheetNotActionableError(timesheetId, 'has_payments');
    }

    const updated = await this.timesheetRepo.reopenFromApproved(
      timesheetId,
      timesheet.updated_at,
      input.reason
    );
    if (!updated) {
      throw new TimesheetNotActionableError(timesheetId, 'changed_since_read');
    }

    const auditEvent: NewShiftEventInput = {
      household_id: timesheet.household_id,
      shift_id: null,
      local_date: timesheet.week_start,
      actor_id: userId,
      event_type: 'timesheet_reopened',
      payload: {
        timesheetId,
        reason: input.reason,
        weekStart: timesheet.week_start,
      },
    };
    try {
      await this.eventRepo.insertMany([auditEvent]);
    } catch {
      // Day-thread append is best-effort audit: the reopen write already
      // succeeded and must not be rolled back for a logging failure.
    }

    // Carer currently only learns of a reopened week by opening Hours — push
    // her so she knows her pay is no longer final. Fire-and-forget: a push
    // failure must never fail the reopen write the parent already completed.
    if (updated.carer_id) {
      try {
        this.push.notifyUser(updated.carer_id, {
          title: 'Hours reopened',
          body: 'A parent has reopened your hours this week.',
          data: {
            type: PUSH_NOTIFICATION_TYPES.TIMESHEET_REOPENED,
            timesheetId: updated.id,
            householdId: updated.household_id,
            weekStart: updated.week_start,
          },
        });
      } catch {
        // notifyUser is sync fire-and-forget; swallow any unexpected throw
      }
    }

    return toWireTimesheet(updated);
  }

  /**
   * THE WEEK THREAD'S ONE WRITE (D-18 / D-46 —
   * `docs/design/attention-and-notifications.md` §3 and §3.1). A reply from
   * either side, and a nanny OPENING a thread on a week nobody queried, are
   * the same act: one append-only `timesheet_note_added` row on the week.
   *
   * WHO MAY SPEAK, AND WHEN. The two forks are not symmetric, and the
   * asymmetry is the decision:
   *
   * - **The carer may speak on any week she can see.** Her entry point on a
   *   `submitted` or `approved` week is "This doesn't look right" (§3.1) —
   *   the surface D-18 was missing, because everything else in the design
   *   still assumed a parent started the conversation. An approved week whose
   *   arithmetic is wrong is the case Marisol has actually lived through, and
   *   telling her the record is closed is how an app becomes the thing she
   *   screenshots rather than the thing she trusts.
   * - **A parent may speak only while the week is `queried`.** On an approved
   *   week the thread is history, not a chat. A parent who wants to reopen
   *   the conversation has `query` (on a submitted week) and `reopen` (on an
   *   approved one), both of which say something about the week's STATE — a
   *   comment that silently did neither would be a parent talking at a record
   *   they had already signed.
   * - **A helper is in neither role set** and may not speak at all, the same
   *   fall-through that keeps her out of every other write here.
   *
   * IT CHANGES NO STATUS AND BLOCKS NOTHING. There is no nanny-side
   * `queried`, no new enum value, no dispute object. Approval, payment
   * recording and export all proceed untouched; a parent is never gated
   * behind answering her. That is precisely why it is safe to let her speak
   * on a signed week.
   *
   * THE APPEND IS NOT BEST-EFFORT, unlike every other `shift_events` write in
   * this service. Those are audits ALONGSIDE a write that already succeeded;
   * this row IS the message. Swallowing its failure would show a person their
   * words posted and then lose them.
   *
   * Returns the WHOLE thread rather than the one new message, so a client can
   * seed its cache from the response instead of racing a refetch against its
   * own optimistic append.
   */
  async addThreadMessage(
    userId: string,
    timesheetId: string,
    input: AddTimesheetThreadMessageInput
  ): Promise<TimesheetThread> {
    const timesheet = await this.queries.getOwnedTimesheet(userId, timesheetId);
    const isCarer =
      timesheet.carer_id !== null && timesheet.carer_id === userId;
    if (!isCarer) {
      await this.assertWriteMember(userId, timesheet.household_id);
      if (timesheet.status !== 'queried') {
        throw new TimesheetNotActionableError(timesheetId, timesheet.status);
      }
    }

    const message = input.message.trim();
    await this.eventRepo.insertMany([
      {
        household_id: timesheet.household_id,
        shift_id: null,
        local_date: timesheet.week_start,
        actor_id: userId,
        event_type: TIMESHEET_NOTE_ADDED_EVENT,
        payload: {
          timesheetId,
          weekStart: timesheet.week_start,
          message,
        },
      },
    ]);

    // N3 goes to whoever did NOT write it (§1.4). Fire-and-forget: the
    // message is already on the record and a dead Expo must not un-say it.
    try {
      const payload: PushPayload = {
        title: 'A note on your hours',
        body: trimForPush(message) ?? 'Someone added a note about this week.',
        data: {
          type: PUSH_NOTIFICATION_TYPES.TIMESHEET_NOTE_ADDED,
          timesheetId,
          householdId: timesheet.household_id,
          weekStart: timesheet.week_start,
        },
      };
      if (isCarer) {
        this.push.notifyHouseholdParents(timesheet.household_id, payload);
      } else if (timesheet.carer_id) {
        this.push.notifyUser(timesheet.carer_id, payload);
      }
    } catch {
      // both notifiers are sync fire-and-forget; swallow any unexpected throw
    }

    return this.queries.getThread(userId, timesheetId);
  }

  /**
   * Owner/parent only. THE EXIT FROM `queried` (D-19, gap P2).
   *
   * Before this, a queried week had no parent-side exit at all: `approve`
   * only moves a `submitted` row, so a question asked in error — or one the
   * parent resolved by talking to her in the kitchen — froze the nanny's pay
   * until she typed something into the app. That is David's #1 complaint,
   * late pay through no one's fault, and it was structural.
   *
   * The write is the same CAS shape as `approve`/`query`: one guarded UPDATE
   * on the version this method read, `null` for a lost race, turned into the
   * SAME `TimesheetNotActionableError` a stale status raises, because it is
   * the same situation noticed a few milliseconds later.
   *
   * THE THREAD IS NOT CLEARED. `query_note` is (see the repository method —
   * it is scratch display state, and the thread is the record), but every
   * `shift_events` row stays exactly where it was. "What's already been said
   * stays on the record" is the confirm dialog's second sentence and it is
   * load-bearing for both personas: the parent is not erasing anything, and
   * the nanny's answer does not vanish because they changed their mind.
   */
  async withdrawQuery(userId: string, timesheetId: string): Promise<Timesheet> {
    const timesheet = await this.queries.getOwnedTimesheet(userId, timesheetId);
    await this.assertWriteMember(userId, timesheet.household_id);
    if (timesheet.status !== 'queried') {
      throw new TimesheetNotActionableError(timesheetId, timesheet.status);
    }

    const updated = await this.timesheetRepo.withdrawQueryFromQueried(
      timesheetId,
      timesheet.updated_at
    );
    if (!updated) {
      throw new TimesheetNotActionableError(timesheetId, 'changed_since_read');
    }

    const auditEvent: NewShiftEventInput = {
      household_id: timesheet.household_id,
      shift_id: null,
      local_date: timesheet.week_start,
      actor_id: userId,
      event_type: TIMESHEET_QUERY_WITHDRAWN_EVENT,
      payload: { timesheetId, weekStart: timesheet.week_start },
    };
    try {
      await this.eventRepo.insertMany([auditEvent]);
    } catch {
      // Day-thread append is best-effort audit here, matching `query` and
      // `reopen`: the status write already succeeded and must not be rolled
      // back for a logging failure.
    }

    if (updated.carer_id) {
      try {
        this.push.notifyUser(updated.carer_id, {
          title: 'Query withdrawn',
          body: 'A parent took back their question about your hours this week.',
          data: {
            type: PUSH_NOTIFICATION_TYPES.TIMESHEET_QUERY_WITHDRAWN,
            timesheetId: updated.id,
            householdId: updated.household_id,
            weekStart: updated.week_start,
          },
        });
      } catch {
        // notifyUser is sync fire-and-forget; swallow any unexpected throw
      }
    }

    return toWireTimesheet(updated);
  }

  /**
   * Verify a client-supplied `shift_id` is actually THIS carer's shift in
   * THIS household before letting a clock-in reference it — see the module
   * doc's SECURITY note. Throws the shift domain's own `ShiftNotFoundError`
   * (reused cross-domain, same convention as the schedule domain reusing
   * the household domain's `NotAHouseholdParentError`) for "doesn't exist",
   * "belongs to a different household", and "assigned to a different
   * carer" alike — the caller learns nothing about shifts that aren't
   * theirs to clock into.
   */
  private async assertShiftBelongsToCarer(
    shiftId: string,
    householdId: string,
    carerId: string
  ): Promise<void> {
    const shift = await this.shiftRepo.findById(shiftId);
    if (
      !shift ||
      shift.household_id !== householdId ||
      shift.carer_id !== carerId
    ) {
      throw new ShiftNotFoundError(shiftId);
    }
  }

  /**
   * Auto-match an ad-hoc clock-in (no client-supplied `shift_id`) to a
   * confirmed shift, or return null for a genuinely unscheduled clock-in.
   *
   * SECURITY: reuses `shiftRepo.findByHouseholdAndRange`, which is already
   * scoped to `householdId`, then filters to THIS carer and `confirmed`
   * status in-process — never widens beyond what `assertShiftBelongsToCarer`
   * would itself accept, so auto-matching cannot become a way to attach a
   * clock-in to another carer's or another household's shift.
   *
   * Candidates are any confirmed shift whose scheduled span overlaps
   * `[clockInAt - tolerance, clockInAt + tolerance]` (see
   * `CLOCK_IN_MATCH_TOLERANCE_MS` for why 2h). The `[from, to)` args passed
   * to the repo are a coarse pre-filter for efficiency; the exact tolerance
   * check is re-applied in-process below so this method's behaviour never
   * depends on the repo's own overlap semantics staying in lockstep with
   * this method's. Ties (more than one shift in range — e.g. back-to-back
   * shifts) resolve deterministically: closest `starts_at` to the clock-in
   * instant wins; a further tie (identical `starts_at`, which the app
   * doesn't otherwise create) falls back to the lower `id` so the result
   * never depends on array order.
   */
  private async matchConfirmedShift(
    householdId: string,
    carerId: string,
    clockInAt: Date
  ): Promise<string | null> {
    const instantMs = clockInAt.getTime();
    const from = new Date(
      instantMs - CLOCK_IN_MATCH_TOLERANCE_MS
    ).toISOString();
    const to = new Date(instantMs + CLOCK_IN_MATCH_TOLERANCE_MS).toISOString();

    const inRange = await this.shiftRepo.findByHouseholdAndRange(
      householdId,
      from,
      to
    );
    const candidates = inRange.filter(
      shift =>
        shift.carer_id === carerId &&
        shift.status === SHIFT_STATUSES.CONFIRMED &&
        this.isWithinClockInTolerance(shift, instantMs)
    );
    if (candidates.length === 0) {
      return null;
    }

    const nearest = candidates.reduce((best, candidate) =>
      this.isCloserMatch(candidate, best, instantMs) ? candidate : best
    );
    return nearest.id;
  }

  /** Exact tolerance check: does `instantMs` fall within `[shift.starts_at - tolerance, shift.ends_at + tolerance]`? */
  private isWithinClockInTolerance(
    shift: ShiftWithChildren,
    instantMs: number
  ): boolean {
    const startsMs = new Date(shift.starts_at).getTime();
    const endsMs = new Date(shift.ends_at).getTime();
    return (
      instantMs >= startsMs - CLOCK_IN_MATCH_TOLERANCE_MS &&
      instantMs <= endsMs + CLOCK_IN_MATCH_TOLERANCE_MS
    );
  }

  /** Deterministic "is `candidate` a better match than `best`?" — see `matchConfirmedShift`. */
  private isCloserMatch(
    candidate: ShiftWithChildren,
    best: ShiftWithChildren,
    instantMs: number
  ): boolean {
    const candidateDiff = Math.abs(
      new Date(candidate.starts_at).getTime() - instantMs
    );
    const bestDiff = Math.abs(new Date(best.starts_at).getTime() - instantMs);
    if (candidateDiff !== bestDiff) {
      return candidateDiff < bestDiff;
    }
    if (candidate.starts_at !== best.starts_at) {
      return candidate.starts_at < best.starts_at;
    }
    return candidate.id < best.id;
  }

  /**
   * The shift's scheduled span AT THIS INSTANT, or null for an unscheduled
   * clock-in. Frozen onto the time entry so a later shift edit can never
   * rewrite recorded history (see module doc).
   */
  private async freezeScheduledMinutes(
    shiftId: string | null
  ): Promise<number | null> {
    if (!shiftId) {
      return null;
    }
    const shift = await this.shiftRepo.findById(shiftId);
    if (!shift) {
      return null;
    }
    return Math.round(
      (new Date(shift.ends_at).getTime() -
        new Date(shift.starts_at).getTime()) /
        60_000
    );
  }

  /**
   * Find-or-create the week's timesheet and set its total to the FULL
   * recomputed sum of the week's entries — never an increment. Blind
   * addition (`existing.total_minutes + workedMinutes`) double-counts a
   * retried, duplicated, or replayed clock-out; re-deriving the total from
   * `listForCarerWeek` on every call is idempotent by construction (calling
   * this twice for the same underlying entries is a no-op the second time)
   * and self-heals if an entry is later corrected or deleted.
   */
  private async rollUpIntoTimesheet(
    entry: TimeEntry,
    carerId: string,
    // Set when a PARENT added the hours: the parents' push names them and
    // skips them. Returns the week's timesheet id.
    addedByParent?: { userId: string; name: string }
  ): Promise<string | undefined> {
    if (!entry.clock_in_at || !entry.clock_out_at) {
      return; // defensive — clockOut always sets both before calling this
    }

    // Bucket from the entry's OWN frozen `local_date`, never by re-deriving a
    // week from the current household timezone. `listForCarerWeek` filters on
    // `local_date`, and nothing rewrites that column when a household PATCHes
    // its timezone (the trigger fires only on clock/timezone column updates),
    // so deriving the bucket the other way makes the sum and the filter
    // disagree and drops entries out of the recomputed total. Same date, one
    // source — see `weekStartOfLocalDate`.
    const weekStart = weekStartOfLocalDate(
      entry.local_date,
      await this.weekStartsOnFor(entry.household_id)
    );

    const weekEntries = await this.timeEntryRepo.listForCarerWeek(
      entry.household_id,
      carerId,
      weekStart,
      weekEndExclusive(weekStart)
    );
    const totalMinutes = sumWorkedMinutes(weekEntries);

    const existing = await this.timesheetRepo.findByWeek(
      entry.household_id,
      carerId,
      weekStart
    );
    if (!existing) {
      const created = await this.timesheetRepo.create({
        household_id: entry.household_id,
        carer_id: carerId,
        // Snapshotted from the entry that triggered this roll-up, not
        // re-resolved — the entry's own snapshot is already frozen at
        // clock-in, so reusing it keeps entry and timesheet in agreement.
        carer_display_name: entry.carer_display_name,
        week_start: weekStart,
        total_minutes: totalMinutes,
        status: 'submitted',
      });
      // A week CREATED `submitted` is the other way into that status, and
      // the parent's first notice that hours exist at all — the only other
      // signal is `reminderJob`'s 09:00 digest the next morning.
      this.notifyParentsOfSubmission(entry, weekStart, created.id, {
        demoted: false,
        addedByParent,
      });
      return created.id;
    }

    // A fresh 'open' timesheet becomes 'submitted' on its first hours and
    // stays 'submitted' as more entries roll in. A timesheet a parent has
    // already acted on ('approved' or 'queried') must never absorb new
    // minutes silently — and what happens next now depends on ONE MORE FACT
    // than it used to: whether money has already moved against this week.
    //
    // WHY THE WHOLE DECISION MOVED INTO POSTGRES (migration 102,
    // `roll_up_timesheet_hours`; `docs/AS-BUILT-PAYMENT.md` §7 P1).
    //
    // The old write was unconditional: status 'submitted', approval cleared,
    // `CLEARED_EARNINGS_SNAPSHOT` over all four money columns. That is still
    // exactly right for a week nobody has paid, and it is still what the RPC
    // does for one — a frozen gross that outlived the hours it was computed
    // from is a number someone gets paid against (D1, 042's header,
    // `docs/11-MONEY.md` §3).
    //
    // It is WRONG for a week that has been paid. Every payment row against
    // this week was bounded by that `gross_minor` (077 sums and refuses under
    // a lock on this very row), and `payments` is APPEND-ONLY: clear the
    // gross and the balance goes negative with nothing able to take the rows
    // back. So a paid week now RECORDS THE MINUTES and keeps everything else
    // — status, approver, all four snapshot columns — and raises
    // `hours_changed_after_payment_at`, which both week views render. The
    // approved total stays true to what was approved and paid; the flag is
    // what says it no longer covers every hour worked.
    //
    // THE CONDITION CANNOT BE EVALUATED HERE, and that is why this is an RPC
    // rather than an `if`. `existing.status` is a PRE-READ and so would any
    // payments read from this method be: a payment committing between the
    // read and the write is invisible, which is the identical TOCTOU the
    // unconditional clear was introduced to close (Phase 2 review, finding
    // 1). Even in SQL an `exists` subquery inside an UPDATE reads the
    // STATEMENT snapshot — taken before the row lock is granted — so it would
    // miss the same payment. Only plpgsql AFTER `select ... for update` sees
    // what the winner committed. 077's rule, applied to the other side of the
    // same lock.
    //
    // WHAT DID NOT CHANGE. The write is still ONE statement, so there is no
    // window in which the row claims a settled amount for hours that have
    // already changed. It still cannot FAIL for a lost race: a clock-out that
    // can be refused because a parent tapped Approve is the one thing this
    // path must never be — the hours happened and have to be recorded.
    // `query_note` is still preserved (D1): it records what was disputed,
    // which is not a stale approval claim.
    //
    // `reopening`/`newlySubmitted` survive only to decide whether to push.
    // A best-effort notification may be judged on a pre-read; a money column
    // may not.

    const reopening = TERMINAL_STATUSES.has(existing.status);
    const newlySubmitted = existing.status !== 'submitted';
    const rolled = await this.timesheetRepo.rollUpHours(
      existing.id,
      totalMinutes
    );

    // The returned row is the DECISION, and the service does not second-guess
    // it. An unpaid week comes back `submitted` with the snapshot cleared —
    // what this method has always done. A PAID week comes back still
    // `approved`, and the push is still sent: "logged hours for this week" is
    // true either way, and the note the flag raises explains the rest, so
    // there is no new push type for a fact a banner already carries.
    //
    // `reopening`/`newlySubmitted` are still judged on the PRE-READ, which is
    // fine for a best-effort notification and always was. The RETURNED status
    // adds the one case a pre-read cannot see: an approve that landed between
    // the read and this write, on a week that had already been paid.
    if (rolled.status === 'approved' || newlySubmitted || reopening) {
      this.notifyParentsOfSubmission(entry, weekStart, existing.id, {
        demoted:
          existing.status === 'approved' && rolled.status === 'submitted',
        addedByParent,
      });
    }
    return existing.id;
  }

  /**
   * The parent nudge for a week that has just moved INTO `submitted` — the
   * ONLY transition that fires it. A roll-up onto an already-`submitted`
   * week (a mid-week clock-out on a week that opened days earlier) is not a
   * transition and pushes nothing: the parent has already been told, and a
   * notification per clock-out would train her to ignore the one that
   * matters. Both call sites above decide THAT; this method only knows how
   * to send it, so the two ways into `submitted` (a week created submitted,
   * and a week re-opened from `approved`/`queried`) can never drift into
   * sending different payloads.
   *
   * The `data` keys are a contract with the mobile route map, whose
   * `hoursHref` reads `householdId`/`weekStart`/`timesheetId` — `timesheetId`
   * used to be absent on the create branch, which left the very first push of
   * a week unable to deep-link to it.
   *
   * FIRE-AND-FORGET, and the try/catch is load-bearing rather than
   * belt-and-braces: this runs inside `clockOut`/`createRetroactiveEntry`,
   * i.e. AFTER the hours are already written. A synchronous throw out of the
   * push seam would surface as a failed clock-out for work that has in fact
   * been recorded, and the carer would clock out again. `notifyHouseholdParents`
   * swallows its own async delivery errors; this catches the unexpected
   * synchronous ones, the same guard `approve`/`query`/`reopen` put around
   * their own pushes.
   */
  private notifyParentsOfSubmission(
    entry: TimeEntry,
    weekStart: string,
    timesheetId: string,
    {
      demoted,
      addedByParent,
    }: { demoted: boolean; addedByParent?: { userId: string; name: string } }
  ): void {
    const carerName = entry.carer_display_name ?? 'Your carer';
    // Never say the nanny logged hours a parent added. A demotion is the week
    // coming back from `approved`: say so, the parent already signed it once.
    const body = addedByParent
      ? `${addedByParent.name} added hours for ${carerName}${demoted ? ' on a week you approved' : ''}.`
      : demoted
        ? `${carerName} logged more hours on a week you approved.`
        : `${carerName} logged hours for this week.`;
    const payload: PushPayload = {
      title: demoted ? 'Week needs approval again' : 'Hours submitted',
      body,
      data: {
        type: PUSH_NOTIFICATION_TYPES.TIMESHEET_SUBMITTED,
        householdId: entry.household_id,
        weekStart,
        timesheetId,
      },
    };
    try {
      // The options arg only when there is one: existing callers' exact
      // two-argument assertions describe the nanny paths.
      if (addedByParent) {
        this.push.notifyHouseholdParents(entry.household_id, payload, {
          excludeUserId: addedByParent.userId,
        });
      } else {
        this.push.notifyHouseholdParents(entry.household_id, payload);
      }
    } catch {
      // notifyHouseholdParents is sync fire-and-forget; swallow any
      // unexpected throw so a dead push service cannot reject real hours.
    }
  }

  private async assertWriteMember(
    userId: string,
    householdId: string
  ): Promise<void> {
    const membership = await this.memberRepo.findActiveMembership(
      householdId,
      userId
    );
    if (!membership || !WRITE_ROLES.has(membership.role)) {
      throw new NotATimesheetParentError(
        householdId,
        membership?.role ?? 'none'
      );
    }
  }

  private assertActionable(timesheet: Timesheet): void {
    if (!ACTIONABLE_STATUSES.has(timesheet.status)) {
      throw new TimesheetNotActionableError(timesheet.id, timesheet.status);
    }
  }
}

// Singleton for controllers/routes that don't need DI.
export const timesheetCommandService = new TimesheetCommandService();

/**
 * Orchestrator seam: wire into shift paid-cancel accept. Idempotent — safe
 * to call from a retried accept path. Returns null when the shift is not
 * cancellation-paid (or has no carer).
 */
export function recordCancellationPaidEntry(
  shift: CancellationPaidShiftInput
): Promise<TimeEntry[]> {
  return timesheetCommandService.recordCancellationPaidEntry(shift);
}
