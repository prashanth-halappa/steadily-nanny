/**
 * @module domains/timesheet/__tests__/WeekTotal.statusCard.test
 *
 * Direction C: the status card carries the week's figure (hours, days
 * worked, overtime), the gross "at <rate>" when the server priced the week,
 * the Logged → Opened → Approved → Marked paid tracker, and "Last hours
 * added …". A £ figure is never shown unless `earnings.status === 'ok'`.
 * i18n is the key-echo mock.
 */
import { describe, expect, it, mock } from 'bun:test';
import { fireEvent, render } from '@testing-library/react-native';
import { WeekTotal } from '../components/WeekTotal';
import type { WeekProgress } from '../utils/weekProgress';

const okEarnings = {
  status: 'ok' as const,
  week_start: '2026-12-07',
  currency: 'GBP',
  lines: [
    {
      kind: 'regular' as const,
      minutes: 1935,
      rate_minor: 1800,
      multiplier: 1,
      amount_minor: 58050,
      from_date: '2026-12-07',
      to_date: '2026-12-13',
      arrangement_id: 'arr-1',
    },
  ],
  gross_minor: 58050,
  reimbursements_minor: 0,
  worked_minutes: 1935,
  payable_minutes: 1935,
  guaranteed_minutes_per_week: null,
};

const PROGRESS: WeekProgress = {
  steps: [
    { key: 'logged', state: 'done', at: null },
    { key: 'opened', state: 'done', at: null },
    { key: 'approved', state: 'current', at: null },
    { key: 'markedPaid', state: 'todo', at: null },
  ],
  queried: false,
  reopenReason: null,
  previousApprovedAt: null,
  changedAfterPaymentAt: null,
  paidStatus: null,
};

const HERO = { totalLabel: '32h 15m', overtimeLabel: null, daysWorked: 4 };

describe('WeekTotal — Direction C status card', () => {
  it('renders the hours figure and days worked', () => {
    const { getByTestId } = render(
      <WeekTotal
        testID="hours-week-total"
        timesheetStatus="submitted"
        earningsRole="parent"
        hero={HERO}
      />
    );
    expect(getByTestId('hours-total').props.children).toBe('32h 15m');
    expect(getByTestId('hours-days-worked').props.children).toBe(
      'statusCard.daysWorked'
    );
  });

  it('keeps the overtime delta under the figure', () => {
    const { getByTestId } = render(
      <WeekTotal
        timesheetStatus="submitted"
        earningsRole="parent"
        hero={{ ...HERO, overtimeLabel: '14m over scheduled' }}
      />
    );
    expect(getByTestId('hours-overtime').props.children).toBe(
      '14m over scheduled'
    );
  });

  it('a genuine 0m week is muted, noted, and claims no days worked', () => {
    const { getByTestId, queryByTestId } = render(
      <WeekTotal
        timesheetStatus={null}
        earningsRole="nanny"
        hero={{ totalLabel: '0m', overtimeLabel: null, daysWorked: 0 }}
      />
    );
    expect(getByTestId('hours-total').props.className).toContain(
      'text-muted-foreground'
    );
    expect(getByTestId('hours-empty-week').props.children).toBe('emptyWeek');
    expect(queryByTestId('hours-days-worked')).toBeNull();
  });

  it('renders the card for the hero alone (no status yet)', () => {
    const { getByTestId } = render(
      <WeekTotal testID="hours-week-total" hero={HERO} />
    );
    expect(getByTestId('hours-week-total')).toBeTruthy();
  });

  it('shows the gross and the single rate when the week is priced', () => {
    const onGrossPress = mock(() => {});
    const { getByTestId } = render(
      <WeekTotal
        timesheetStatus="submitted"
        earningsRole="parent"
        hero={HERO}
        earnings={okEarnings}
        onGrossPress={onGrossPress}
      />
    );
    expect(getByTestId('hours-status-gross').props.children).toBe('£580.50');
    expect(getByTestId('hours-status-rate').props.children).toBe(
      'statusCard.atRate'
    );
    fireEvent.press(getByTestId('hours-status-gross-pressable'));
    expect(onGrossPress).toHaveBeenCalledTimes(1);
  });

  it('never shows a £ figure when the week is not priced', () => {
    for (const earnings of [
      undefined,
      null,
      { status: 'no_arrangement' as const, week_start: '2026-12-07' },
    ]) {
      const { queryByTestId, unmount } = render(
        <WeekTotal
          timesheetStatus="submitted"
          earningsRole="parent"
          hero={HERO}
          earnings={earnings as never}
        />
      );
      expect(queryByTestId('hours-status-gross')).toBeNull();
      expect(queryByTestId('hours-status-rate')).toBeNull();
      unmount();
    }
  });

  it('omits the rate line when the week has no single rate', () => {
    const mixed = {
      ...okEarnings,
      lines: [
        ...okEarnings.lines,
        {
          kind: 'overtime' as const,
          minutes: 60,
          rate_minor: 2700,
          multiplier: 1.5,
          amount_minor: 2700,
          from_date: '2026-12-07',
          to_date: '2026-12-13',
          arrangement_id: 'arr-1',
        },
      ],
    };
    const { getByTestId, queryByTestId } = render(
      <WeekTotal
        timesheetStatus="submitted"
        earningsRole="parent"
        hero={HERO}
        earnings={mixed}
      />
    );
    expect(getByTestId('hours-status-gross')).toBeTruthy();
    expect(queryByTestId('hours-status-rate')).toBeNull();
  });

  it('renders the tracker once the status is known, never while loading', () => {
    const known = render(
      <WeekTotal
        timesheetStatus="submitted"
        earningsRole="parent"
        hero={HERO}
        progress={PROGRESS}
      />
    );
    expect(known.getByTestId('hours-progress')).toBeTruthy();
    known.unmount();

    const loading = render(
      <WeekTotal
        timesheetStatus={undefined}
        earningsRole="parent"
        hero={HERO}
        progress={PROGRESS}
      />
    );
    expect(loading.queryByTestId('hours-progress')).toBeNull();
  });

  it('renders "Last hours added" when given, and no Sent line ever', () => {
    const { getByTestId, queryByText } = render(
      <WeekTotal
        timesheetStatus="submitted"
        earningsRole="parent"
        hero={HERO}
        lastAddedLabel="Fri 11 Dec, 18:04"
      />
    );
    expect(getByTestId('hours-last-added').props.children).toBe(
      'statusCard.lastAdded'
    );
    expect(queryByText(/sent/i)).toBeNull();
  });

  it('does not repeat the gross beside the nanny appreciation line', () => {
    const { getByTestId, queryByTestId } = render(
      <WeekTotal
        timesheetStatus="approved"
        earningsRole="nanny"
        householdName="The Ruiz family"
        approvedDateLabel="12 December"
        hero={HERO}
        earnings={okEarnings}
      />
    );
    expect(getByTestId('hours-approved-by-amount')).toBeTruthy();
    expect(queryByTestId('hours-status-gross')).toBeNull();
  });
});
