/**
 * @module domains/timesheet/__tests__/HoursActionFooter.test
 *
 * Direction C's sticky parent footer: [secondary] [primary] side by side,
 * an optional note above, each action's "who hears this" caption below.
 * In-flow under the list (never absolutely over it), so it can't occlude
 * the last row. Button label colour comes from the variant (GOLDEN #33).
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render } from '@testing-library/react-native';

let HoursActionFooter: typeof import('../components/HoursActionFooter').HoursActionFooter;

beforeAll(async () => {
  HoursActionFooter = (await import('../components/HoursActionFooter'))
    .HoursActionFooter;
});

describe('HoursActionFooter', () => {
  it('renders both actions and fires their handlers', () => {
    const onAsk = mock(() => {});
    const onApprove = mock(() => {});
    const { getByTestId } = render(
      <HoursActionFooter
        secondary={{
          testID: 'hours-query-button',
          label: 'Ask Andrea',
          onPress: onAsk,
        }}
        primary={{
          testID: 'hours-approve-button',
          label: 'Approve £580.50',
          onPress: onApprove,
          recipient: 'Andrea is told the week is approved.',
        }}
      />
    );
    fireEvent.press(getByTestId('hours-query-button'));
    fireEvent.press(getByTestId('hours-approve-button'));
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(getByTestId('hours-approve-button-recipient').props.children).toBe(
      'Andrea is told the week is approved.'
    );
  });

  it('passes disabled through', () => {
    const { getByTestId } = render(
      <HoursActionFooter
        primary={{
          testID: 'hours-approve-button',
          label: 'Approve the week',
          onPress: () => {},
          disabled: true,
        }}
      />
    );
    expect(getByTestId('hours-approve-button').props.disabled).toBe(true);
  });

  it('renders the note above the buttons', () => {
    const { getByTestId } = render(
      <HoursActionFooter
        note="Waiting for Andrea"
        primary={{ testID: 'p', label: 'x', onPress: () => {} }}
      />
    );
    expect(getByTestId('hours-approve-waiting').props.children).toBe(
      'Waiting for Andrea'
    );
  });

  it('renders nothing with no actions', () => {
    const { toJSON } = render(<HoursActionFooter />);
    expect(toJSON()).toBeNull();
  });

  it('never hand-writes a button label colour and is never absolutely positioned', () => {
    const src = readFileSync(
      join(import.meta.dir, '../components/HoursActionFooter.tsx'),
      'utf8'
    );
    expect(src).not.toMatch(/<Text[^>]*className=/);
    expect(src).not.toMatch(/position: 'absolute'|className="[^"]*absolute/);
  });
});
