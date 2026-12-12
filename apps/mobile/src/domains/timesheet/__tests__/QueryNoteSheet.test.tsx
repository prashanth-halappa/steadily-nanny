/**
 * @module domains/timesheet/__tests__/QueryNoteSheet.test
 *
 * `initialNote` is the paid-week "ask the family" route's prefill: visible
 * and editable text the nanny can send as-is. The caller keeps the sheet
 * open when a send fails, so the text must survive that.
 */
import { describe, expect, it, mock } from 'bun:test';
import { fireEvent } from '@testing-library/react-native';
import { renderWithProviders } from '@/src/test-utils';
import { QueryNoteSheet } from '../components/QueryNoteSheet';

type Props = React.ComponentProps<typeof QueryNoteSheet>;

function makeProps(overrides: Partial<Props> = {}): Props {
  return {
    visible: true,
    onDismiss: mock(),
    onSubmit: mock(),
    isSubmitting: false,
    title: 'Ask about these hours',
    hint: 'hint',
    placeholder: 'placeholder',
    submitLabel: 'Send',
    ...overrides,
  };
}

describe('QueryNoteSheet — initialNote', () => {
  it('prefills the textarea with initialNote when opened', () => {
    const { getByTestId } = renderWithProviders(
      <QueryNoteSheet {...makeProps({ initialNote: 'I worked Monday.' })} />
    );
    expect(getByTestId('hours-query-note-input').props.value).toBe(
      'I worked Monday.'
    );
  });

  it('applies initialNote when the sheet becomes visible, not only at mount', () => {
    const base = makeProps({ visible: false, initialNote: 'Prefilled.' });
    const { getByTestId, rerender } = renderWithProviders(
      <QueryNoteSheet {...base} />
    );
    rerender(<QueryNoteSheet {...base} visible />);
    expect(getByTestId('hours-query-note-input').props.value).toBe(
      'Prefilled.'
    );
  });

  it('leaves the textarea empty when there is no initialNote', () => {
    const { getByTestId } = renderWithProviders(
      <QueryNoteSheet {...makeProps()} />
    );
    expect(getByTestId('hours-query-note-input').props.value).toBe('');
  });

  it('enables send immediately with a prefilled note and submits it trimmed', () => {
    const onSubmit = mock();
    const { getByTestId } = renderWithProviders(
      <QueryNoteSheet
        {...makeProps({ initialNote: '  I worked Monday. ', onSubmit })}
      />
    );
    const send = getByTestId('hours-query-submit');
    expect(send.props.accessibilityState?.disabled ?? false).toBe(false);
    fireEvent.press(send);
    expect(onSubmit).toHaveBeenCalledWith('I worked Monday.');
  });

  it('keeps the text after a send whose caller leaves the sheet open', () => {
    const onSubmit = mock();
    const { getByTestId } = renderWithProviders(
      <QueryNoteSheet
        {...makeProps({ initialNote: 'I worked Monday.', onSubmit })}
      />
    );
    fireEvent.changeText(getByTestId('hours-query-note-input'), 'Edited text');
    fireEvent.press(getByTestId('hours-query-submit'));
    expect(getByTestId('hours-query-note-input').props.value).toBe(
      'Edited text'
    );
  });

  it('starts a fresh open from initialNote again after the sheet was closed', () => {
    const base = makeProps({ initialNote: 'Prefilled.' });
    const { getByTestId, rerender } = renderWithProviders(
      <QueryNoteSheet {...base} />
    );
    fireEvent.changeText(getByTestId('hours-query-note-input'), 'Edited text');
    rerender(<QueryNoteSheet {...base} visible={false} />);
    rerender(<QueryNoteSheet {...base} visible />);
    expect(getByTestId('hours-query-note-input').props.value).toBe(
      'Prefilled.'
    );
  });
});
