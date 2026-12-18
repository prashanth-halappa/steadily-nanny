/**
 * @module domains/timesheet/__tests__/WeekProgressTracker.test
 *
 * Direction C's horizontal tracker: Logged → Opened → Approved → Marked paid.
 * No "Sent" step (there is no submit). An `unknown` step is never drawn lit.
 * i18n is the key-echo mock, so labels assert on keys.
 */
import { beforeAll, describe, expect, it } from 'bun:test';
import { render } from '@testing-library/react-native';
import type { WeekProgress } from '../utils/weekProgress';

let WeekProgressTracker: typeof import('../components/WeekProgressTracker').WeekProgressTracker;

beforeAll(async () => {
  WeekProgressTracker = (await import('../components/WeekProgressTracker'))
    .WeekProgressTracker;
});

function progress(
  states: [string, string][],
  overrides: Partial<WeekProgress> = {}
): WeekProgress {
  return {
    steps: states.map(([key, state]) => ({
      key: key as WeekProgress['steps'][number]['key'],
      state: state as WeekProgress['steps'][number]['state'],
      at: null,
    })),
    queried: false,
    reopenReason: null,
    previousApprovedAt: null,
    changedAfterPaymentAt: null,
    paidStatus: null,
    ...overrides,
  };
}

const SUBMITTED_VIEWED = progress([
  ['logged', 'done'],
  ['opened', 'done'],
  ['approved', 'current'],
  ['markedPaid', 'todo'],
]);

describe('WeekProgressTracker', () => {
  it('renders the four steps in order with no Sent step', () => {
    const { getByTestId, queryByText } = render(
      <WeekProgressTracker progress={SUBMITTED_VIEWED} viewerRole="nanny" />
    );
    for (const key of ['logged', 'opened', 'approved', 'markedPaid']) {
      expect(getByTestId(`hours-progress-step-${key}`)).toBeTruthy();
    }
    expect(queryByText(/sent/i)).toBeNull();
  });

  it('lets every label wrap or shrink inside its own column so neighbours never collide', () => {
    const { getByTestId } = render(
      <WeekProgressTracker
        progress={progress([
          ['logged', 'done'],
          ['opened', 'done'],
          ['approved', 'done'],
          ['markedPaid', 'current'],
        ])}
        viewerRole="nanny"
      />
    );
    for (const key of ['logged', 'opened', 'approved', 'markedPaid']) {
      const label = getByTestId(`hours-progress-step-${key}-label`);
      expect(label.props.numberOfLines).toBe(2);
      expect(
        Object.assign({}, ...(label.props.style as object[]).filter(Boolean))
          .flexShrink
      ).toBe(1);
    }
  });

  it('labels each step with its state for screen readers', () => {
    const { getByTestId } = render(
      <WeekProgressTracker progress={SUBMITTED_VIEWED} viewerRole="nanny" />
    );
    expect(
      getByTestId('hours-progress-step-logged').props.accessibilityLabel
    ).toBe('progress.stepDone');
    expect(
      getByTestId('hours-progress-step-approved').props.accessibilityLabel
    ).toBe('progress.stepCurrent');
    expect(
      getByTestId('hours-progress-step-markedPaid').props.accessibilityLabel
    ).toBe('progress.stepTodo');
  });

  it("the parent's current approve step reads as an instruction", () => {
    const { getByTestId } = render(
      <WeekProgressTracker progress={SUBMITTED_VIEWED} viewerRole="parent" />
    );
    expect(
      getByTestId('hours-progress-step-approved-label').props.children
    ).toBe('progress.approve');
  });

  it('the nanny never gets the imperative', () => {
    const { getByTestId } = render(
      <WeekProgressTracker progress={SUBMITTED_VIEWED} viewerRole="nanny" />
    );
    expect(
      getByTestId('hours-progress-step-approved-label').props.children
    ).toBe('progress.approved');
  });

  it('an unknown step is never drawn as done', () => {
    const { getByTestId, queryByTestId } = render(
      <WeekProgressTracker
        progress={progress([
          ['logged', 'done'],
          ['opened', 'done'],
          ['approved', 'done'],
          ['markedPaid', 'unknown'],
        ])}
        viewerRole="parent"
      />
    );
    expect(
      getByTestId('hours-progress-step-markedPaid').props.accessibilityLabel
    ).toBe('progress.stepUnknown');
    expect(queryByTestId('hours-progress-step-markedPaid-check')).toBeNull();
    expect(getByTestId('hours-progress-step-approved-check')).toBeTruthy();
  });

  it('a demoted week shows the changed step in place of opened', () => {
    const { getByTestId, queryByTestId } = render(
      <WeekProgressTracker
        progress={progress([
          ['logged', 'done'],
          ['changed', 'done'],
          ['approved', 'current'],
          ['markedPaid', 'todo'],
        ])}
        viewerRole="nanny"
      />
    );
    expect(getByTestId('hours-progress-step-changed')).toBeTruthy();
    expect(queryByTestId('hours-progress-step-opened')).toBeNull();
  });
});
