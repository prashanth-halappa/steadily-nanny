/**
 * @module domains/timesheet/utils/weekProgress
 *
 * The Hours tracker: Logged → Opened → Approved → Marked paid. There is NO
 * "Sent" step — a week is visible to the family the moment hours land
 * (owner decision, `TIMESHEET_STATUSES` in timesheet.schema.ts).
 *
 * Sources: logged = `total_minutes > 0`; opened = `parent_viewed_at`
 * (a query or an approval implies it); approved = `status === 'approved'`;
 * marked paid = `derivePaidState` (`paidState`, null while unknown).
 * A week approved and then demoted (`previous_approval`) shows a `changed`
 * step in place of `opened`, as the old status timeline did.
 *
 * Never `done` on an unknown input: `parent_viewed_at` absent (older API)
 * → `unknown`; `paidState === null` on an approved week → `unknown`.
 * Role-agnostic: the viewer only changes copy, never which step is done.
 */
import type { Timesheet } from '@steadily-nanny/shared-types/schemas/timesheet.schema';
import type { PaidStatus, WeekPaidState } from './paidState';

export type WeekProgressStepState = 'done' | 'current' | 'todo' | 'unknown';
export type WeekProgressStepKey =
  | 'logged'
  | 'opened'
  | 'changed'
  | 'approved'
  | 'markedPaid';

export interface WeekProgressStep {
  key: WeekProgressStepKey;
  state: WeekProgressStepState;
  /** The instant behind a done step, when the wire has one. */
  at: string | null;
}

export interface WeekProgress {
  /** Always four: logged, opened|changed, approved, markedPaid. */
  steps: WeekProgressStep[];
  queried: boolean;
  reopenReason: string | null;
  previousApprovedAt: string | null;
  changedAfterPaymentAt: string | null;
  /** Only on an approved week with a known ledger. */
  paidStatus: PaidStatus | null;
}

export function weekProgress(args: {
  timesheet: Timesheet | null;
  paidState: WeekPaidState | null;
}): WeekProgress {
  const ts = args.timesheet;
  const step = (
    key: WeekProgressStepKey,
    state: WeekProgressStepState,
    at: string | null = null
  ): WeekProgressStep => ({ key, state, at });

  if (!ts) {
    return {
      steps: [
        step('logged', 'current'),
        step('opened', 'todo'),
        step('approved', 'todo'),
        step('markedPaid', 'todo'),
      ],
      queried: false,
      reopenReason: null,
      previousApprovedAt: null,
      changedAfterPaymentAt: null,
      paidStatus: null,
    };
  }

  const approved = ts.status === 'approved';
  const queried = ts.status === 'queried';
  const logged = ts.total_minutes > 0 || approved;
  const previousApprovedAt = ts.previous_approval?.approved_at ?? null;
  const viewedAt = ts.parent_viewed_at;

  let second: WeekProgressStep;
  if (!approved && previousApprovedAt) {
    second = step('changed', 'done', previousApprovedAt);
  } else if (viewedAt) {
    second = step('opened', 'done', viewedAt);
  } else if (approved || queried) {
    second = step('opened', 'done');
  } else if (viewedAt === undefined) {
    second = step('opened', 'unknown');
  } else {
    second = step('opened', logged ? 'current' : 'todo');
  }

  const approvedStep = approved
    ? step('approved', 'done', ts.approved_at)
    : step(
        'approved',
        logged && second.state !== 'current' ? 'current' : 'todo'
      );

  const paidStatus = approved ? (args.paidState?.status ?? null) : null;
  const markedPaid = !approved
    ? step('markedPaid', 'todo')
    : paidStatus === null
      ? step('markedPaid', 'unknown')
      : step('markedPaid', paidStatus === 'paid' ? 'done' : 'current');

  return {
    steps: [
      step('logged', logged ? 'done' : 'current'),
      second,
      approvedStep,
      markedPaid,
    ],
    queried,
    reopenReason: ts.reopen_reason,
    previousApprovedAt,
    changedAfterPaymentAt: ts.hours_changed_after_payment_at ?? null,
    paidStatus,
  };
}
