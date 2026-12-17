/**
 * @module app/(private)/settings/__tests__/settings.groups.test
 *
 * Direction C (Hybrid) grouping — Pattern B, real rendering. Proves every
 * row the pre-C screen had is still reachable per role after the regroup
 * (People / Care / one group per carer / Pay / Account), that merged rows
 * keep a surviving testID, and that the new rows (emergency contact, usual
 * week, per-carer groups) never state a fact while their query is loading or
 * errored.
 */
import { beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fireEvent, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { apiClient } from '@/src/api/client';
import { useAuthStore } from '@/src/store/auth';
import { renderWithProviders } from '@/src/test-utils';

mock.module('@/src/components/custom/BottomSheetBase', () => {
  const R = require('react');
  return {
    BottomSheetBase: ({
      visible,
      children,
      testID,
    }: {
      visible: boolean;
      children: React.ReactNode;
      testID?: string;
    }) => (visible ? R.createElement('View', { testID }, children) : null),
  };
});

const HH = '11111111-1111-4111-8111-111111111111';
const ME = 'user-me';
const NANNY_USER = 'user-andrea';
const HELPER_USER = 'user-bea';
const REMOVED_USER = 'user-gone';

type Role = 'owner' | 'parent' | 'nanny' | 'helper';
const member = (
  id: string,
  user_id: string,
  role: Role,
  status: 'active' | 'removed' = 'active',
  profile_name: string | null = null
) => ({
  id,
  household_id: HH,
  user_id,
  role,
  can_edit: false,
  status,
  display_name_override: null,
  profile_name,
  colour: null,
});

let householdRows: unknown[] = [];
let householdListFails = false;
let membershipRows: unknown[] = [];
let memberRows: unknown[] = [];
let childRows: unknown[] = [];

const householdFixture = (overrides: Record<string, unknown> = {}) => ({
  id: HH,
  name: 'The Ruiz family',
  state: 'live',
  currency: 'GBP',
  timezone: 'Europe/London',
  emergency_contact_name: null,
  emergency_contact_phone: null,
  emergency_contact_relationship: null,
  ...overrides,
});

mock.module('@/src/api/endpoints/household', () => ({
  householdApi: {
    list: mock(() =>
      householdListFails
        ? Promise.reject(new Error('offline'))
        : Promise.resolve(householdRows)
    ),
    listPast: mock(() => Promise.resolve([])),
    listMembers: mock(() => Promise.resolve(memberRows)),
  },
}));
mock.module('@/src/api/endpoints/children', () => ({
  childrenApi: { list: mock(() => Promise.resolve(childRows)) },
}));
mock.module('@/src/api/endpoints/user', () => ({
  userApi: {
    getProfile: mock(() =>
      Promise.resolve({
        user_id: ME,
        name: 'Sam Ruiz',
        city: null,
        country: null,
        preferred_locale: 'en',
      })
    ),
    updatePreferredLocale: mock(() => Promise.resolve(null)),
    updateName: mock(() => Promise.resolve(null)),
    deleteAccount: mock(() => Promise.resolve({ success: true, message: '' })),
    listMemberships: mock(() => Promise.resolve(membershipRows)),
  },
}));

const invite = (id: string, status: 'pending' | 'accepted') => ({
  id,
  household_id: HH,
  code: 'R4K-92T',
  email: null,
  role: 'nanny',
  invited_by: null,
  expires_at: '2027-01-30T00:00:00.000Z',
  status,
  accepted_by: null,
  accepted_at: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
});

let SettingsScreen: typeof import('../index').default;

beforeAll(async () => {
  // The invites read goes straight through apiClient (draftQueries).
  (apiClient as unknown as { get: unknown }).get = mock((url: string) =>
    url.endsWith('/invites')
      ? Promise.resolve({
          data: {
            data: {
              household_invites: [
                invite('22222222-2222-4222-8222-222222222222', 'pending'),
                invite('33333333-3333-4333-8333-333333333333', 'accepted'),
              ],
            },
          },
        })
      : Promise.reject(new Error(`unexpected GET ${url}`))
  );
  SettingsScreen = (await import('../index')).default;
});

function signInAs(userId: string) {
  useAuthStore.setState({
    session: { user: { id: userId } } as unknown as never,
    isInitialized: true,
    user: { id: userId, email: 'sam@example.com' } as unknown as never,
  } as never);
}

const push = router.push as unknown as ReturnType<typeof mock>;

beforeEach(() => {
  push.mockClear();
  householdListFails = false;
  householdRows = [householdFixture()];
  childRows = [];
});

describe('Settings C — parent', () => {
  beforeEach(() => {
    membershipRows = [member('m-me', ME, 'owner')];
    memberRows = [
      member('m-me', ME, 'owner'),
      member('m-andrea', NANNY_USER, 'nanny', 'active', 'Andrea'),
      member('m-bea', HELPER_USER, 'helper', 'active', 'Bea'),
      member('m-gone', REMOVED_USER, 'nanny', 'removed', 'Gone'),
    ];
    childRows = [
      { id: 'c1', name: 'Nia' },
      { id: 'c2', name: 'Jet' },
    ];
    signInAs(ME);
  });

  it('groups People: children (with names), invites, emergency contact, household', async () => {
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() => expect(r.getByTestId('settings-household-section')));
    const people = within(r.getByTestId('settings-household-section'));
    await waitFor(() =>
      expect(
        within(people.getByTestId('settings-manage-children')).getByText(
          /Nia, Jet/
        )
      ).toBeTruthy()
    );
    expect(people.getByTestId('settings-invite-codes')).toBeTruthy();
    expect(people.getByTestId('settings-emergency-contact')).toBeTruthy();
    expect(people.getByTestId('settings-manage-household')).toBeTruthy();
    // Merged into Invites; /settings/invites carries the "make a code" CTA.
    expect(r.queryByTestId('settings-invite-nanny')).toBeNull();

    fireEvent.press(people.getByTestId('settings-invite-codes'));
    expect(push).toHaveBeenCalledWith('/settings/invites');
    fireEvent.press(people.getByTestId('settings-manage-household'));
    expect(push).toHaveBeenCalledWith('/settings/household');
  });

  it('shows the waiting invite count on the Invites row', async () => {
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() =>
      expect(
        within(r.getByTestId('settings-invite-codes')).getByText(
          /settings:rows\.invitesWaiting/
        )
      ).toBeTruthy()
    );
  });

  it('states "Not added" only once the household has loaded, and opens the shared sheet', async () => {
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() =>
      expect(
        within(r.getByTestId('settings-emergency-contact')).getByText(
          /settings:rows\.notAdded/
        )
      ).toBeTruthy()
    );
    fireEvent.press(r.getByTestId('settings-emergency-contact'));
    await waitFor(() => expect(r.getByTestId('emergency-contact-sheet')));
  });

  it('shows the saved contact name and prefills the sheet to edit it', async () => {
    householdRows = [
      householdFixture({
        emergency_contact_name: 'Grandma Rosa',
        emergency_contact_phone: '07700900123',
        emergency_contact_relationship: 'Grandmother',
      }),
    ];
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() =>
      expect(
        within(r.getByTestId('settings-emergency-contact')).getByText(
          /Grandma Rosa/
        )
      ).toBeTruthy()
    );
    fireEvent.press(r.getByTestId('settings-emergency-contact'));
    await waitFor(() =>
      expect(r.getByTestId('emergency-contact-name-input').props.value).toBe(
        'Grandma Rosa'
      )
    );
    expect(r.getByTestId('emergency-contact-phone-input').props.value).toBe(
      '07700900123'
    );
  });

  it('groups Care: usual week, holidays, days away', async () => {
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() => expect(r.getByTestId('settings-care-section')));
    const care = within(r.getByTestId('settings-care-section'));
    fireEvent.press(care.getByTestId('settings-usual-week'));
    expect(push).toHaveBeenCalledWith('/(private)/schedule/usual-week');
    fireEvent.press(care.getByTestId('settings-household-holidays'));
    expect(push).toHaveBeenCalledWith('/settings/household-holidays');
    fireEvent.press(care.getByTestId('settings-household-closures'));
    expect(push).toHaveBeenCalledWith('/settings/household-closures');
  });

  it('gives each ACTIVE carer (nanny or helper) a group opening their profile', async () => {
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() =>
      expect(r.getByTestId(`settings-carer-${NANNY_USER}`)).toBeTruthy()
    );
    expect(r.getByTestId(`settings-carer-${HELPER_USER}`)).toBeTruthy();
    expect(r.queryByTestId(`settings-carer-${REMOVED_USER}`)).toBeNull();
    // Per-carer profile replaces the household-wide rows while carers exist.
    expect(r.queryByTestId('settings-view-availability')).toBeNull();
    fireEvent.press(r.getByTestId(`settings-carer-${NANNY_USER}`));
    expect(push).toHaveBeenCalledWith(`/settings/carer/${NANNY_USER}`);
  });

  it('falls back to the household-wide availability and time-off rows with no active carer', async () => {
    memberRows = [member('m-me', ME, 'owner')];
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() =>
      expect(r.getByTestId('settings-view-availability')).toBeTruthy()
    );
    fireEvent.press(r.getByTestId('settings-view-time-off'));
    expect(push).toHaveBeenCalledWith('/settings/household-time-off');
  });

  it('keeps Pay as a pointer row that still opens /settings/pay', async () => {
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() => expect(r.getByTestId('settings-pay')).toBeTruthy());
    expect(
      within(r.getByTestId('settings-pay')).getByText(
        /settings:rows\.payInHours/
      )
    ).toBeTruthy();
    fireEvent.press(r.getByTestId('settings-pay'));
    expect(push).toHaveBeenCalledWith('/settings/pay');
    expect(r.queryByTestId('settings-my-pay')).toBeNull();
  });

  it('keeps every Account row and opens edit-name from the identity card', async () => {
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() => expect(r.getByTestId('settings-identity')));
    const account = within(r.getByTestId('settings-account-section'));
    for (const id of [
      'settings-name-row',
      'settings-notifications',
      'settings-time',
      'settings-join-household',
    ]) {
      expect(account.getByTestId(id)).toBeTruthy();
    }
    fireEvent.press(r.getByTestId('settings-identity'));
    expect(push).toHaveBeenCalledWith('/settings/edit-name');
    await waitFor(() =>
      expect(
        within(r.getByTestId('settings-role')).getByText(
          /settings:identity\.roleLine/
        )
      ).toBeTruthy()
    );
  });

  it('never says "Not added" when the household read fails', async () => {
    householdListFails = true;
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() => expect(r.getByTestId('settings-account-section')));
    // Give the failing read time to settle before asserting the negative.
    await new Promise(res => setTimeout(res, 50));
    const row = r.queryByTestId('settings-emergency-contact');
    if (row)
      expect(within(row).queryByText(/settings:rows\.notAdded/)).toBeNull();
  });
});

describe('Settings C — nanny', () => {
  beforeEach(() => {
    membershipRows = [member('m-me', ME, 'nanny')];
    memberRows = [...membershipRows];
    signInAs(ME);
  });

  it('keeps This family, Work (availability, time off, holidays) and My pay', async () => {
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() =>
      expect(r.getByTestId('settings-household-section')).toBeTruthy()
    );
    expect(r.getByTestId('settings-this-family')).toBeTruthy();
    const work = within(r.getByTestId('settings-work-section'));
    expect(work.getByTestId('settings-manage-availability')).toBeTruthy();
    expect(work.getByTestId('settings-request-time-off')).toBeTruthy();
    expect(work.getByTestId('settings-household-holidays')).toBeTruthy();
    fireEvent.press(r.getByTestId('settings-my-pay'));
    expect(push).toHaveBeenCalledWith('/settings/my-pay');
    // Parent-only rows stay parent-only.
    for (const id of [
      'settings-pay',
      'settings-emergency-contact',
      'settings-usual-week',
      'settings-manage-children',
      'settings-invite-codes',
    ]) {
      expect(r.queryByTestId(id)).toBeNull();
    }
    expect(r.getByTestId('settings-join-household')).toBeTruthy();
  });
});

describe('Settings C — helper', () => {
  beforeEach(() => {
    membershipRows = [member('m-me', ME, 'helper')];
    memberRows = [...membershipRows];
    signInAs(ME);
  });

  it('gets availability and time off but no pay and no holidays', async () => {
    const r = renderWithProviders(<SettingsScreen />);
    await waitFor(() =>
      expect(r.getByTestId('settings-manage-availability')).toBeTruthy()
    );
    expect(r.getByTestId('settings-request-time-off')).toBeTruthy();
    expect(r.getByTestId('settings-this-family')).toBeTruthy();
    expect(r.queryByTestId('settings-my-pay')).toBeNull();
    expect(r.queryByTestId('settings-household-holidays')).toBeNull();
  });
});
