/**
 * @module domains/setup/__tests__/CodeEntryScreen.previewRole.test
 *
 * D-O7: the preview card says which role the code grants (the screen's own
 * copy promises "your role" before anything is shared). Data is the existing
 * `invitePreview.role`.
 */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { fireEvent, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';
import { useAuthStore } from '@/src/store/auth';
import { usePendingDeepLinkStore } from '@/src/store/pendingDeepLinkStore';
import { useSetupProgressStore } from '@/src/store/setupProgress';
import { renderWithProviders } from '@/src/test-utils';
import { CodeEntryScreen } from '../components/CodeEntryScreen';

const mockPush = mock();
const mockReplace = mock();
const mockSignOut = mock(() => Promise.resolve());
mock.module('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    back: mock(),
    navigate: mock(),
  }),
}));

const shareSpy = Share.share as unknown as ReturnType<typeof mock>;

const EXISTING_HOUSEHOLD = {
  id: 'household-existing',
  name: 'The Okafor family',
  state: 'live',
};

const setActiveHouseholdIdMock = mock((_householdId: string) => {});
mock.module('@/src/hooks/queries/useActiveHousehold', () => ({
  useActiveHousehold: () => ({
    household: null,
    householdId: null,
    households: [],
    pastHouseholds: [],
    isPastHousehold: false,
    setActiveHouseholdId: setActiveHouseholdIdMock,
    isLoading: false,
    isError: false,
  }),
}));

interface PreviewFixture {
  household_name: string;
  children_first_names: string[];
  household_state: string;
  role: string;
  carer_name: string | null;
}

let previewFixture: PreviewFixture = {
  household_name: 'The Wilson family',
  children_first_names: [],
  household_state: 'live',
  role: 'parent',
  carer_name: null,
};

const MEMBERSHIP = { id: 'member-1', household_id: 'household-new' };

const previewInviteMock = mock(
  (): Promise<PreviewFixture> => Promise.resolve(previewFixture)
);
const redeemInviteMock = mock(
  (
    _code: string,
    _targetHouseholdId?: string,
    _weekStartsOn?: number,
    _archiveHouseholdId?: string
  ): Promise<unknown> => Promise.resolve(MEMBERSHIP)
);
const getProfileMock = mock(() =>
  Promise.resolve({ user_id: 'user-1', name: 'Tunde' })
);
const upsertProfileMock = mock((req: { name: string }) =>
  Promise.resolve({ user_id: 'user-1', name: req.name })
);
const updateNameMock = mock((req: { name: string }) =>
  Promise.resolve({ user_id: 'user-1', name: req.name })
);

let listHouseholdsResult: unknown[] = [];
const listHouseholdsMock = mock(
  (): Promise<unknown[]> => Promise.resolve(listHouseholdsResult)
);
const listPastHouseholdsMock = mock(
  (): Promise<unknown[]> => Promise.resolve([])
);
const listMembersMock = mock((): Promise<unknown[]> => Promise.resolve([]));
const createInviteMock = mock(
  (_householdId: string, _input: { role: string }) =>
    Promise.resolve({ code: 'ABC-123', role: 'parent' })
);

mock.module('@/src/api/endpoints/household', () => ({
  householdApi: {
    previewInvite: previewInviteMock,
    redeemInvite: redeemInviteMock,
    list: listHouseholdsMock,
    listPast: listPastHouseholdsMock,
    listMembers: listMembersMock,
    createInvite: createInviteMock,
  },
}));
mock.module('@/src/api/endpoints/user', () => ({
  userApi: {
    getProfile: getProfileMock,
    upsertProfile: upsertProfileMock,
    updateName: updateNameMock,
  },
}));
mock.module('@/src/lib/userDevice', () => ({
  registerDeviceWithBackend: mock(() => Promise.resolve()),
}));

beforeEach(() => {
  previewFixture = {
    household_name: 'The Wilson family',
    children_first_names: [],
    household_state: 'live',
    role: 'parent',
    carer_name: null,
  };
  listHouseholdsResult = [EXISTING_HOUSEHOLD];
  previewInviteMock.mockClear();
  previewInviteMock.mockImplementation(() => Promise.resolve(previewFixture));
  redeemInviteMock.mockClear();
  redeemInviteMock.mockImplementation(() => Promise.resolve(MEMBERSHIP));
  listHouseholdsMock.mockClear();
  listHouseholdsMock.mockImplementation(() =>
    Promise.resolve(listHouseholdsResult)
  );
  listPastHouseholdsMock.mockClear();
  listMembersMock.mockClear();
  listMembersMock.mockImplementation(() => Promise.resolve([]));
  createInviteMock.mockClear();
  createInviteMock.mockImplementation(() =>
    Promise.resolve({ code: 'ABC-123', role: 'parent' })
  );
  shareSpy.mockClear();
  mockPush.mockClear();
  mockReplace.mockClear();
  setActiveHouseholdIdMock.mockClear();
  usePendingDeepLinkStore.setState({ pendingHref: null, setAt: null });
  useSetupProgressStore.getState().reset();
  useAuthStore.setState({
    session: {
      user: { id: 'user-1', email: 'tunde@example.com', name: '' },
    } as unknown as never,
    isInitialized: true,
    signOut: mockSignOut,
  } as never);
});

async function enterCode(
  screen: ReturnType<typeof renderWithProviders>,
  code = 'R4K-92T'
) {
  fireEvent.changeText(screen.getByTestId('code-input'), code);
  fireEvent.press(screen.getByTestId('code-screen-cta'));
  await waitFor(() =>
    expect(screen.getByTestId('code-preview-card')).toBeTruthy()
  );
}

describe('CodeEntryScreen — preview shows the role (D-O7)', () => {
  it.each([
    ['nanny', 'onboarding.code.previewRole.nanny'],
    ['parent', 'onboarding.code.previewRole.parent'],
    ['helper', 'onboarding.code.previewRole.helper'],
  ])('role %s renders a role line', async (role, key) => {
    listHouseholdsResult = [];
    previewFixture = { ...previewFixture, role };
    const screen = renderWithProviders(<CodeEntryScreen />);
    await enterCode(screen);
    expect(screen.getByTestId('code-preview-role')).toBeTruthy();
    expect(
      JSON.stringify(screen.getByTestId('code-preview-role').props.children)
    ).toContain(key);
  });
});
