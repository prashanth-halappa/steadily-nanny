/**
 * @module domains/household/components/__tests__/EmergencyContactSheet.test
 *
 * Shared emergency-contact sheet: prefill for edit, trimmed save through
 * `useUpdateHousehold`, inline failure (GOLDEN-FIXES #40), close.
 */
import { beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

let EmergencyContactSheet: typeof import('../EmergencyContactSheet').EmergencyContactSheet;
let mockMutateAsync: ReturnType<typeof mock>;
let mockIsError = false;

beforeAll(async () => {
  mock.module('react-i18next', () => ({
    useTranslation: () => ({
      t: (key: string, opts?: Record<string, unknown>) =>
        opts ? `${key}(${JSON.stringify(opts)})` : key,
      i18n: { language: 'en', changeLanguage: mock() },
    }),
    initReactI18next: { type: '3rdParty', init: mock() },
  }));
  mock.module('@/src/components/custom/BottomSheetBase', () => {
    const R = require('react');
    return {
      BottomSheetBase: ({
        visible,
        children,
        testID,
      }: {
        visible: boolean;
        children: unknown;
        testID?: string;
      }) => (visible ? R.createElement('View', { testID }, children) : null),
    };
  });
  mockMutateAsync = mock(() => Promise.resolve({}));
  mock.module('@/src/hooks/mutations/useUpdateHousehold', () => ({
    useUpdateHousehold: () => ({
      mutateAsync: mockMutateAsync,
      isPending: false,
      isError: mockIsError,
    }),
  }));
  EmergencyContactSheet = (await import('../EmergencyContactSheet'))
    .EmergencyContactSheet;
});

beforeEach(() => {
  mockIsError = false;
  mockMutateAsync.mockClear();
  mockMutateAsync.mockImplementation(() => Promise.resolve({}));
});

function renderSheet(props: Record<string, unknown> = {}) {
  const onDismiss = mock();
  const onSaved = mock();
  const utils = render(
    <EmergencyContactSheet
      visible
      onDismiss={onDismiss}
      onSaved={onSaved}
      householdId="household-1"
      householdName="The Ahmeds"
      {...props}
    />
  );
  return { ...utils, onDismiss, onSaved };
}

describe('EmergencyContactSheet', () => {
  it('renders nothing when not visible', () => {
    const { queryByTestId } = renderSheet({ visible: false });
    expect(queryByTestId('emergency-contact-sheet')).toBeNull();
  });

  it('shows prefilled name, phone and relationship', () => {
    const { getByTestId } = renderSheet({
      initialName: 'Grandma',
      initialPhone: '07700 900123',
      initialRelationship: 'Mum',
    });
    expect(getByTestId('emergency-contact-name-input').props.value).toBe(
      'Grandma'
    );
    expect(getByTestId('emergency-contact-phone-input').props.value).toBe(
      '07700 900123'
    );
    expect(
      getByTestId('emergency-contact-relationship-input').props.value
    ).toBe('Mum');
  });

  it('disables save until name and phone are filled', () => {
    const { getByTestId } = renderSheet();
    fireEvent.press(getByTestId('emergency-contact-save'));
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  it('saves trimmed values via the mutation, then calls onSaved and onDismiss', async () => {
    const { getByTestId, onSaved, onDismiss } = renderSheet();
    fireEvent.changeText(
      getByTestId('emergency-contact-name-input'),
      '  Grandma '
    );
    fireEvent.changeText(
      getByTestId('emergency-contact-phone-input'),
      ' 07700 900123  '
    );
    fireEvent.changeText(
      getByTestId('emergency-contact-relationship-input'),
      ' Mum '
    );
    fireEvent.press(getByTestId('emergency-contact-save'));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mockMutateAsync).toHaveBeenCalledWith({
      householdId: 'household-1',
      input: {
        emergency_contact_name: 'Grandma',
        emergency_contact_phone: '07700 900123',
        emergency_contact_relationship: 'Mum',
      },
    });
    expect(onDismiss).toHaveBeenCalled();
  });

  it('omits an empty relationship from the write', async () => {
    const { getByTestId, onSaved } = renderSheet();
    fireEvent.changeText(getByTestId('emergency-contact-name-input'), 'Gran');
    fireEvent.changeText(getByTestId('emergency-contact-phone-input'), '0777');
    fireEvent.press(getByTestId('emergency-contact-save'));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mockMutateAsync.mock.calls[0]?.[0]?.input).toEqual({
      emergency_contact_name: 'Gran',
      emergency_contact_phone: '0777',
    });
  });

  it('stays open and keeps input when the save fails, showing the inline error', async () => {
    mockIsError = true;
    mockMutateAsync.mockImplementation(() => Promise.reject(new Error('x')));
    const { getByTestId, onSaved, onDismiss } = renderSheet({
      initialName: 'Gran',
      initialPhone: '0777',
    });
    expect(getByTestId('emergency-contact-error')).toBeTruthy();
    fireEvent.press(getByTestId('emergency-contact-save'));
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalled());
    await Promise.resolve();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(getByTestId('emergency-contact-name-input').props.value).toBe(
      'Gran'
    );
  });
});
