/**
 * @module domains/timesheet/utils/__tests__/weekProgress.test
 *
 * The Hours tracker Logged → Opened → Approved → Marked paid. No "Sent" step:
 * a week is visible the moment hours land (timesheet.schema.ts, no submit).
 * A step whose input is unknown is `unknown`, never `done`.
 */
import { describe, expect, it } from 'bun:test';
import {
  TIMESHEET_STATUSES,
  type Timesheet,
} from '@steadily-nanny/shared-types/schemas/timesheet.schema';
import type { WeekPaidState } from '../paidState';
import { weekProgress } from '../weekProgress';

const VIEWED = '2026-12-11T18:04:00.000Z';
const APPROVED = '2026-12-12T09:00:00.000Z';
const PREV_APPROVED = '2026-12-10T09:00:00.000Z';

function sheet(overrides: Partial<Timesheet> = {}): Timesheet {
  return {
    id: 't',
    household_id: 'h',
    carer_id: 'c',
    carer_display_name: 'Andrea',
    week_start: '2026-12-07',
    total_minutes: 600,
    status: 'submitted',
    approved_by: null,
    approved_at: null,
    query_note: null,
    reopen_reason: null,
    parent_viewed_at: null,
    hours_changed_after_payment_at: null,
    previous_approval: null,
    created_at: VIEWED,
    updated_at: VIEWED,
    ...overrides,
  };
}

const paid = (status: WeekPaidState['status']): WeekPaidState => ({
  status,
  paidMinor: status === 'unpaid' ? 0 : 5000,
  grossMinor: 10000,
  balanceMinor: status === 'paid' ? 0 : 5000,
});

const states = (p: ReturnType<typeof weekProgress>) =>
  p.steps.map(s => `${s.key}:${s.state}`);

describe('weekProgress', () => {
  it('no timesheet: logging is the current step, nothing else is done', () => {
    expect(states(weekProgress({ timesheet: null, paidState: null }))).toEqual([
      'logged:current',
      'opened:todo',
      'approved:todo',
      'markedPaid:todo',
    ]);
  });

  it('submitted, not opened yet', () => {
    const p = weekProgress({ timesheet: sheet(), paidState: null });
    expect(states(p)).toEqual([
      'logged:done',
      'opened:current',
      'approved:todo',
      'markedPaid:todo',
    ]);
  });

  it('submitted and opened carries the opened instant', () => {
    const p = weekProgress({
      timesheet: sheet({ parent_viewed_at: VIEWED }),
      paidState: null,
    });
    expect(states(p)).toEqual([
      'logged:done',
      'opened:done',
      'approved:current',
      'markedPaid:todo',
    ]);
    expect(p.steps[1]?.at).toBe(VIEWED);
  });

  it('an older API without parent_viewed_at: opened is unknown, not done', () => {
    const { parent_viewed_at: _omit, ...rest } = sheet();
    const p = weekProgress({ timesheet: rest, paidState: null });
    expect(p.steps[1]?.state).toBe('unknown');
    expect(p.steps[2]?.state).toBe('current');
  });

  it("the dead 'open' status reads like submitted", () => {
    const p = weekProgress({
      timesheet: sheet({ status: 'open' }),
      paidState: null,
    });
    expect(p.steps[1]?.state).toBe('current');
  });

  it('queried: opened is done (asking is opening), approval is current, flagged', () => {
    const p = weekProgress({
      timesheet: sheet({ status: 'queried', query_note: 'Thu?' }),
      paidState: null,
    });
    expect(states(p)).toEqual([
      'logged:done',
      'opened:done',
      'approved:current',
      'markedPaid:todo',
    ]);
    expect(p.queried).toBe(true);
  });

  it('approved: payment state comes from paidState', () => {
    const t = sheet({
      status: 'approved',
      approved_at: APPROVED,
      parent_viewed_at: VIEWED,
    });
    const at = (s: WeekPaidState | null) =>
      weekProgress({ timesheet: t, paidState: s });
    expect(states(at(paid('paid')))).toEqual([
      'logged:done',
      'opened:done',
      'approved:done',
      'markedPaid:done',
    ]);
    expect(at(paid('paid')).steps[2]?.at).toBe(APPROVED);
    expect(at(paid('unpaid')).steps[3]?.state).toBe('current');
    expect(at(paid('partial')).steps[3]?.state).toBe('current');
    expect(at(paid('partial')).paidStatus).toBe('partial');
  });

  it('approved with paidState unknown: markedPaid is unknown, never done', () => {
    const p = weekProgress({
      timesheet: sheet({ status: 'approved', approved_at: APPROVED }),
      paidState: null,
    });
    expect(p.steps[3]?.state).toBe('unknown');
    expect(p.paidStatus).toBeNull();
  });

  it('paidState is ignored until the week is approved', () => {
    const p = weekProgress({ timesheet: sheet(), paidState: paid('paid') });
    expect(p.steps[3]?.state).toBe('todo');
  });

  it('approved then changed (demoted, previous_approval): the second step is "changed"', () => {
    const p = weekProgress({
      timesheet: sheet({
        previous_approval: {
          approved_at: PREV_APPROVED,
          approved_by: null,
          gross_minor: 10000,
          currency: 'GBP',
          worked_minutes: 540,
        },
      }),
      paidState: null,
    });
    expect(states(p)).toEqual([
      'logged:done',
      'changed:done',
      'approved:current',
      'markedPaid:todo',
    ]);
    expect(p.steps[1]?.at).toBe(PREV_APPROVED);
    expect(p.previousApprovedAt).toBe(PREV_APPROVED);
  });

  it('reopened with a reason surfaces the reason', () => {
    const p = weekProgress({
      timesheet: sheet({ reopen_reason: 'Wrong Friday' }),
      paidState: null,
    });
    expect(p.reopenReason).toBe('Wrong Friday');
  });

  it('hours changed after payment keeps the week approved and flags it', () => {
    const p = weekProgress({
      timesheet: sheet({
        status: 'approved',
        approved_at: APPROVED,
        hours_changed_after_payment_at: VIEWED,
      }),
      paidState: paid('partial'),
    });
    expect(p.steps[2]?.state).toBe('done');
    expect(p.changedAfterPaymentAt).toBe(VIEWED);
  });

  it('a week with no minutes has not been logged', () => {
    const p = weekProgress({
      timesheet: sheet({ total_minutes: 0 }),
      paidState: null,
    });
    expect(p.steps[0]?.state).toBe('current');
  });

  it('every status yields four steps, none of them "sent"', () => {
    for (const status of Object.values(TIMESHEET_STATUSES)) {
      const p = weekProgress({ timesheet: sheet({ status }), paidState: null });
      expect(p.steps).toHaveLength(4);
      expect(p.steps.map(s => s.key as string)).not.toContain('sent');
    }
  });

  it('role-agnostic: no viewer input, so parent, nanny and helper read the same steps', () => {
    expect(weekProgress.length).toBe(1);
  });
});
