/**
 * @module domains/inbox/hooks/__tests__/useInboxItems.test
 *
 * Behavioural coverage for the isError OR-chain — gutting any term must
 * fail a test. Empty-success (`items: []`, `isError: false`) is the
 * anti-pattern these cases guard against.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  setSystemTime,
} from 'bun:test';
import { waitFor } from '@testing-library/react-native';
import { addLocalDays, localDateInZone } from '@/src/lib/localDate';
import { wallClockToUtcIso } from '@/src/lib/wallClock';
import { renderHookWithProviders } from '@/src/test-utils';

const HOUSEHOLD = {
  id: 'hh-1',
  name: 'Test Household',
  timezone: 'UTC',
};

// UTC+14 — the world's furthest-ahead zone, deliberately: at a fixed instant
// late in a UTC day it is already TOMORROW there, so its own "today" reliably
// disagrees with HOUSEHOLD's (the active one).
const HOUSEHOLD_B = {
  id: 'hh-2',
  name: 'Kiribati Household',
  timezone: 'Pacific/Kiritimati',
};

const listPatterns = mock(() => Promise.resolve([] as unknown[]));
const listTimesheets = mock(() => Promise.resolve([] as unknown[]));
const listPendingChangeRequests = mock(() => Promise.resolve([] as unknown[]));
const listMeShifts = mock(() => Promise.resolve([] as unknown[]));
const listMembers = mock(() => Promise.resolve([] as unknown[]));
// D66 — the inbox reads the whole CHAIN, not just the open round: a
// declined round is the author's record, and `getCurrent` (status
// `proposed` only) can never return one.
const listProposals = mock(() => Promise.resolve([] as unknown[]));
const listUnsettledReimbursements = mock(() =>
  Promise.resolve([] as unknown[])
);
const listTimeOff = mock(() => Promise.resolve([] as unknown[]));
// Direction C — the parent's cover-ask fan-in (`cover_ask_sent`).
const rangeShifts = mock(() => Promise.resolve([] as unknown[]));
const getCurrentArrangement = mock(() => Promise.resolve(null as unknown));
const getArrangementHistory = mock(() => Promise.resolve([] as unknown[]));
const listArrangementAcks = mock(() => Promise.resolve([] as unknown[]));

const CARER = '44444444-4444-4444-8444-444444444444';
const PROPOSAL = {
  id: '55555555-5555-4555-8555-555555555555',
  household_id: HOUSEHOLD.id,
  carer_id: CARER,
  direction: 'carer',
  status: 'proposed',
  carer_display_name: 'Marisol',
  created_at: '2026-08-24T09:00:00.000Z',
  weekly_equivalent_minor: 154000,
  terms: { rate_minor: 2800, currency: 'USD' },
};

let mockUseActiveHousehold: ReturnType<typeof mock>;
let mockUseIsOnboarded: ReturnType<typeof mock>;
let useInboxItems: typeof import('../useInboxItems').useInboxItems;
let useAuthStore: typeof import('@/src/store/auth').useAuthStore;

beforeAll(async () => {
  mockUseActiveHousehold = mock(() => ({
    household: HOUSEHOLD,
    householdId: HOUSEHOLD.id,
    households: [HOUSEHOLD],
    pastHouseholds: [],
    setActiveHouseholdId: mock(),
    isLoading: false,
    isError: false,
  }));
  mockUseIsOnboarded = mock(() => ({
    role: 'parent' as const,
    status: 'onboarded' as const,
  }));

  mock.module('@/src/hooks/queries/useActiveHousehold', () => ({
    useActiveHousehold: mockUseActiveHousehold,
  }));
  mock.module('@/src/hooks/queries/useIsOnboarded', () => ({
    useIsOnboarded: mockUseIsOnboarded,
  }));
  mock.module('@/src/api/endpoints/schedulePatterns', () => ({
    schedulePatternApi: { list: listPatterns },
  }));
  mock.module('@/src/api/endpoints/timesheets', () => ({
    timesheetApi: { list: listTimesheets },
  }));
  mock.module('@/src/api/endpoints/me', () => ({
    meApi: {
      listPendingChangeRequests,
      listShifts: listMeShifts,
    },
  }));
  // §7.1 — the proposal read is per (household, carer), so a parent needs the
  // household's carer roster before she can ask about anyone's terms.
  mock.module('@/src/api/endpoints/household', () => ({
    householdApi: { listMembers },
  }));
  mock.module('@/src/api/endpoints/termsProposals', () => ({
    termsProposalApi: { list: listProposals },
  }));
  mock.module('@/src/api/endpoints/payArrangements', () => ({
    payArrangementApi: {
      getCurrent: getCurrentArrangement,
      getHistory: getArrangementHistory,
      listAcks: listArrangementAcks,
    },
  }));
  mock.module('@/src/api/endpoints/reimbursementSettlements', () => ({
    reimbursementSettlementApi: { listUnsettled: listUnsettledReimbursements },
  }));
  mock.module('@/src/api/endpoints/timeOff', () => ({
    timeOffApi: { listForHousehold: listTimeOff },
  }));
  mock.module('@/src/api/endpoints/shifts', () => ({
    shiftApi: { range: rangeShifts },
  }));

  useInboxItems = (await import('../useInboxItems')).useInboxItems;
  useAuthStore = (await import('@/src/store/auth')).useAuthStore;
});

beforeEach(() => {
  listPatterns.mockReset();
  listTimesheets.mockReset();
  listPendingChangeRequests.mockReset();
  listMeShifts.mockReset();
  listMembers.mockReset();
  listProposals.mockReset();
  listUnsettledReimbursements.mockReset();
  listTimeOff.mockReset();
  rangeShifts.mockReset();
  rangeShifts.mockResolvedValue([]);
  getCurrentArrangement.mockReset();
  getArrangementHistory.mockReset();
  listArrangementAcks.mockReset();
  listMembers.mockResolvedValue([]);
  listProposals.mockResolvedValue([]);
  listUnsettledReimbursements.mockResolvedValue([]);
  listTimeOff.mockResolvedValue([]);
  getCurrentArrangement.mockResolvedValue(null);
  getArrangementHistory.mockResolvedValue([]);
  listArrangementAcks.mockResolvedValue([]);
  listPatterns.mockResolvedValue([]);
  listTimesheets.mockResolvedValue([]);
  listPendingChangeRequests.mockResolvedValue([]);
  listMeShifts.mockResolvedValue([]);

  mockUseActiveHousehold.mockImplementation(() => ({
    household: HOUSEHOLD,
    householdId: HOUSEHOLD.id,
    households: [HOUSEHOLD],
    pastHouseholds: [],
    setActiveHouseholdId: mock(),
    isLoading: false,
    isError: false,
  }));
  mockUseIsOnboarded.mockImplementation(() => ({
    role: 'parent' as const,
    status: 'onboarded' as const,
  }));

  useAuthStore.setState({
    session: { user: { id: 'user-1' } } as unknown as never,
    isInitialized: true,
  } as never);
});

describe('useInboxItems isError channel', () => {
  it('surfaces isError when households fail (active.isError) — not empty-success', async () => {
    mockUseActiveHousehold.mockImplementation(() => ({
      household: null,
      householdId: null,
      households: [],
      pastHouseholds: [],
      setActiveHouseholdId: mock(),
      isLoading: false,
      isError: true,
    }));

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isError).toBe(true);
    expect(result.current.items).toEqual([]);
  });

  it('surfaces isError when change-requests query fails', async () => {
    listPendingChangeRequests.mockRejectedValue(new Error('cr boom'));

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.items).toEqual([]);
  });

  it('surfaces isError when timesheets query fails', async () => {
    listTimesheets.mockRejectedValue(new Error('ts boom'));

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.items).toEqual([]);
  });

  it('surfaces isError when the me/shifts fan-in fails', async () => {
    listMeShifts.mockRejectedValue(new Error('shifts boom'));

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.items).toEqual([]);
  });

  it('surfaces isError when a terms-proposal read fails', async () => {
    listMembers.mockResolvedValue([
      { user_id: CARER, role: 'nanny', status: 'active' },
    ]);
    listProposals.mockRejectedValue(new Error('proposal boom'));

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.items).toEqual([]);
  });

  it('surfaces isError when the carer roster a proposal read depends on fails', async () => {
    listMembers.mockRejectedValue(new Error('members boom'));

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  // D77 — folded in like every other term: `isError` swaps the list for a
  // retry state, so an incomplete inbox is never rendered as a complete one.
  it('surfaces isError when a household time-off read fails', async () => {
    listTimeOff.mockRejectedValue(new Error('time off boom'));

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.items).toEqual([]);
  });

  it('isError stays false on empty success — distinguishes from failure', async () => {
    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isError).toBe(false);
    expect(result.current.items).toEqual([]);
  });

  // C6: a failed memberships read used to be omitted from the OR-chain
  // entirely, AND `isLoading` stayed true forever (useIsOnboarded reports a
  // failed read as `status: 'loading'` permanently) — so even once isError
  // is true, a caller that checks isLoading first never reaches it. Both
  // must be fixed together or the retry branch stays unreachable.
  it('surfaces isError AND clears isLoading when the memberships read fails', async () => {
    mockUseIsOnboarded.mockImplementation(() => ({
      role: null,
      status: 'loading' as const,
      membershipsError: true,
      retryMemberships: mock(),
    }));

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isError).toBe(true);
  });

  it('refetch() also retries the memberships query, not just the other ten', async () => {
    const retryMemberships = mock();
    mockUseIsOnboarded.mockImplementation(() => ({
      role: null,
      status: 'loading' as const,
      membershipsError: true,
      retryMemberships,
    }));

    const { result } = renderHookWithProviders(() => useInboxItems());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    result.current.refetch();

    expect(retryMemberships).toHaveBeenCalledTimes(1);
  });
});

// D-38's redemption leaves the nanny a `candidate` member until the terms are
// accepted, so a roster filtered to `active` alone would hide the very
// proposal that decides it.
describe('useInboxItems terms proposals (§7.1)', () => {
  it('reaches a parent through the household carer roster, candidates included', async () => {
    listMembers.mockResolvedValue([
      { user_id: CARER, role: 'nanny', status: 'candidate' },
      { user_id: 'user-1', role: 'parent', status: 'active' },
    ]);
    listProposals.mockResolvedValue([PROPOSAL]);

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.items.length).toBe(1));
    expect(result.current.items[0]).toMatchObject({
      kind: 'terms_proposal',
      id: PROPOSAL.id,
      carerDisplayName: 'Marisol',
    });
    // One read per carer, never per parent.
    expect(listProposals).toHaveBeenCalledTimes(1);
    expect(listProposals).toHaveBeenCalledWith(HOUSEHOLD.id, CARER);
  });

  // D66 — the whole reason this hook reads the chain: `getCurrent` returns
  // only `proposed` rows, so a declined round could never reach the list and
  // the author's record would be unreachable code.
  it('reaches a declined round, which the open-proposal read can never return', async () => {
    listMembers.mockResolvedValue([
      { user_id: CARER, role: 'nanny', status: 'active' },
    ]);
    listProposals.mockResolvedValue([
      {
        ...PROPOSAL,
        direction: 'parent',
        status: 'declined',
        responded_at: '2026-08-26T15:00:00.000Z',
      },
    ]);

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.items.length).toBe(1));
    expect(result.current.items[0]).toMatchObject({
      kind: 'terms_proposal_declined',
      id: PROPOSAL.id,
      declinedAt: '2026-08-26T15:00:00.000Z',
    });
  });

  it('asks nothing about a removed member’s terms', async () => {
    listMembers.mockResolvedValue([
      { user_id: CARER, role: 'nanny', status: 'removed' },
    ]);

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(listProposals).not.toHaveBeenCalled();
    expect(result.current.items).toEqual([]);
  });
});

// Phase 2 — terms_ack direction comes from the accepted proposal behind the
// live arrangement (`resolveTermsAgreement`), never invented. Legacy rows
// with no acceptance stay `direction: null`.
describe('useInboxItems terms_ack direction (Phase 2)', () => {
  const ARRANGEMENT = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    household_id: HOUSEHOLD.id,
    carer_id: 'user-1',
    valid_from: '2026-08-01',
    rate_minor: 2800,
    currency: 'USD',
    overtime_multiplier: 1.5,
    overtime_threshold_minutes: 2400,
    terms: {},
  };

  beforeEach(() => {
    mockUseIsOnboarded.mockImplementation(() => ({
      role: 'nanny' as const,
      status: 'onboarded' as const,
    }));
    useAuthStore.setState({
      session: { user: { id: 'user-1' } } as unknown as never,
      isInitialized: true,
    } as never);
  });

  it('threads carer direction when an accepted proposal authored by her backs the arrangement', async () => {
    getCurrentArrangement.mockResolvedValue(ARRANGEMENT);
    getArrangementHistory.mockResolvedValue([ARRANGEMENT]);
    listArrangementAcks.mockResolvedValue([]);
    listProposals.mockResolvedValue([
      {
        ...PROPOSAL,
        carer_id: 'user-1',
        direction: 'carer',
        status: 'accepted',
        accepted_arrangement_id: ARRANGEMENT.id,
      },
    ]);

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() =>
      expect(result.current.items.some(i => i.kind === 'terms_ack')).toBe(true)
    );
    expect(
      result.current.items.find(i => i.kind === 'terms_ack')
    ).toMatchObject({
      kind: 'terms_ack',
      direction: 'carer',
    });
  });

  it('threads parent direction when the family-authored acceptance backs the arrangement', async () => {
    getCurrentArrangement.mockResolvedValue(ARRANGEMENT);
    getArrangementHistory.mockResolvedValue([ARRANGEMENT]);
    listArrangementAcks.mockResolvedValue([]);
    listProposals.mockResolvedValue([
      {
        ...PROPOSAL,
        carer_id: 'user-1',
        direction: 'parent',
        status: 'accepted',
        accepted_arrangement_id: ARRANGEMENT.id,
      },
    ]);

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() =>
      expect(result.current.items.some(i => i.kind === 'terms_ack')).toBe(true)
    );
    expect(
      result.current.items.find(i => i.kind === 'terms_ack')
    ).toMatchObject({
      kind: 'terms_ack',
      direction: 'parent',
    });
  });

  it('leaves direction null for a legacy arrangement with no accepted proposal', async () => {
    getCurrentArrangement.mockResolvedValue(ARRANGEMENT);
    getArrangementHistory.mockResolvedValue([ARRANGEMENT]);
    listArrangementAcks.mockResolvedValue([]);
    listProposals.mockResolvedValue([]);

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() =>
      expect(result.current.items.some(i => i.kind === 'terms_ack')).toBe(true)
    );
    expect(
      result.current.items.find(i => i.kind === 'terms_ack')
    ).toMatchObject({
      kind: 'terms_ack',
      direction: null,
    });
  });
});

// Pattern A: `todayISO`/`from`/`to` were computed once from the ACTIVE
// household's zone and applied to every household's staleness math and
// query window — the root cause behind NeedsAttentionCard/InboxScreen's
// mislabelled dates. Fixed at the source, here.
describe('useInboxItems — per-household today/window (Pattern A root)', () => {
  beforeEach(() => {
    mockUseActiveHousehold.mockImplementation(() => ({
      household: HOUSEHOLD,
      householdId: HOUSEHOLD.id,
      households: [HOUSEHOLD, HOUSEHOLD_B],
      pastHouseholds: [],
      setActiveHouseholdId: mock(),
      isLoading: false,
      isError: false,
    }));
    mockUseIsOnboarded.mockImplementation(() => ({
      role: 'nanny' as const,
      status: 'onboarded' as const,
    }));
  });

  it("computes stale_submitted_week's daysAgo against the WEEK'S OWN household today, not the active household's", async () => {
    // 23:00 UTC on the 11th — already the 12th in HOUSEHOLD_B's zone
    // (UTC+14), still the 11th in HOUSEHOLD's (active, UTC).
    setSystemTime(new Date('2026-08-11T23:00:00.000Z'));

    listTimesheets.mockImplementation((...args: unknown[]) => {
      const householdId = args[0] as string;
      return Promise.resolve(
        householdId === HOUSEHOLD_B.id
          ? [
              {
                id: 'ts-b',
                household_id: HOUSEHOLD_B.id,
                carer_id: 'user-1',
                week_start: '2026-07-14',
                status: 'submitted',
                query_note: null,
                total_minutes: 2000,
                // 14 days before the ACTIVE household's today (11 Aug) —
                // exactly AT the not-yet-stale boundary there — but 15 days
                // before HOUSEHOLD_B's own today (12 Aug), past it.
                updated_at: '2026-07-28T12:00:00.000Z',
              },
            ]
          : []
      );
    });

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    setSystemTime();
    expect(result.current.items).toContainEqual(
      expect.objectContaining({ kind: 'stale_submitted_week', id: 'ts-b' })
    );
  });

  afterAll(() => setSystemTime());

  it('widens the me/shifts glance window past what the active household alone would query (min from, max to)', async () => {
    setSystemTime(new Date('2026-08-11T23:00:00.000Z'));

    // The OLD (buggy) single-zone bound: exactly what the active household
    // ALONE would have queried out to.
    const activeOnlyTo = wallClockToUtcIso(
      addLocalDays(localDateInZone(HOUSEHOLD.timezone), 21),
      '00:00',
      HOUSEHOLD.timezone
    );

    renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(listMeShifts).toHaveBeenCalled());
    const [, actualTo] = listMeShifts.mock.calls[0] as unknown as [
      string,
      string,
    ];

    // HOUSEHOLD_B is a day ahead, so ITS OWN window ends later than the
    // active-only bound above — the actual call must reach at least that
    // far, never clip HOUSEHOLD_B's glance window to the active zone's.
    expect(Date.parse(actualTo)).toBeGreaterThan(Date.parse(activeOnlyTo));
    setSystemTime();
  });
});

// WP-H — a change request names who asked. The roster read used to be
// parent-only (it fed only the terms-proposal targets); it now runs for a
// nanny viewer too, so a change request opened by a parent can be resolved.
describe('useInboxItems — change_request requester name (WP-H)', () => {
  it('resolves requested_by against the household member roster for a nanny viewer', async () => {
    mockUseIsOnboarded.mockImplementation(() => ({
      role: 'nanny' as const,
      status: 'onboarded' as const,
    }));
    listMembers.mockResolvedValue([
      {
        user_id: 'user-parent',
        role: 'parent',
        status: 'active',
        display_name_override: null,
        profile_name: 'Dana Lee',
      },
    ]);
    listPendingChangeRequests.mockResolvedValue([
      {
        id: 'cr-1',
        shift_id: 'shift-1',
        requested_by: 'user-parent',
        kind: 'time_change',
        status: 'pending',
        created_at: '2026-08-10T09:00:00.000Z',
      },
    ]);

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() => expect(result.current.items.length).toBe(1));
    expect(result.current.items[0]).toMatchObject({
      kind: 'change_request',
      requesterName: 'Dana Lee',
    });
    expect(listMembers).toHaveBeenCalled();
  });
});

// Direction C — On them / Done / the missing-number row.
describe('useInboxItems — Direction C sources', () => {
  const FUTURE = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const FUTURE_END = new Date(
    Date.now() + 3 * 86_400_000 + 3_600_000
  ).toISOString();

  it("gives a parent the household's outstanding cover ask (cover_ask_sent)", async () => {
    listMembers.mockResolvedValue([
      {
        user_id: CARER,
        role: 'nanny',
        status: 'active',
        display_name_override: null,
        profile_name: 'Andrea',
      },
    ]);
    rangeShifts.mockResolvedValue([
      {
        id: 'shift-ask',
        household_id: HOUSEHOLD.id,
        carer_id: CARER,
        status: 'pending',
        local_date: FUTURE.slice(0, 10),
        starts_at: FUTURE,
        ends_at: FUTURE_END,
        created_at: new Date().toISOString(),
        cover_ask_expires_at: null,
      },
    ]);

    const { result } = renderHookWithProviders(() => useInboxItems());

    await waitFor(() =>
      expect(result.current.items).toContainEqual(
        expect.objectContaining({
          kind: 'cover_ask_sent',
          carerDisplayName: 'Andrea',
        })
      )
    );
  });

  it('never fetches household shifts for a nanny', async () => {
    mockUseIsOnboarded.mockImplementation(() => ({
      role: 'nanny' as const,
      status: 'onboarded' as const,
    }));
    const { result } = renderHookWithProviders(() => useInboxItems());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(rangeShifts).not.toHaveBeenCalled();
  });

  it('surfaces isError when the cover-ask fan-in fails — never empty-success', async () => {
    rangeShifts.mockRejectedValue(new Error('shifts boom'));
    const { result } = renderHookWithProviders(() => useInboxItems());
    await waitFor(() => expect(result.current.isError).toBe(true), {
      timeout: 5000,
    });
  });

  it('returns recently approved weeks as doneItems, never in items', async () => {
    listTimesheets.mockResolvedValue([
      {
        id: 'ts-approved',
        household_id: HOUSEHOLD.id,
        carer_id: CARER,
        week_start: '2026-08-03',
        status: 'approved',
        query_note: null,
        total_minutes: 600,
        approved_at: new Date(Date.now() - 86_400_000).toISOString(),
        updated_at: new Date().toISOString(),
      },
    ]);
    const { result } = renderHookWithProviders(() => useInboxItems());
    await waitFor(() => expect(result.current.doneItems.length).toBe(1));
    expect(result.current.doneItems[0]?.kind).toBe('approved_week');
    expect(result.current.items).toEqual([]);
  });

  it('asks a parent for the second number when the household has a carer and none saved', async () => {
    mockUseActiveHousehold.mockImplementation(() => ({
      household: { ...HOUSEHOLD, state: 'live', emergency_contact_name: null },
      householdId: HOUSEHOLD.id,
      households: [
        { ...HOUSEHOLD, state: 'live', emergency_contact_name: null },
      ],
      pastHouseholds: [],
      setActiveHouseholdId: mock(),
      isLoading: false,
      isError: false,
    }));
    listMembers.mockResolvedValue([
      { user_id: 'user-1', role: 'parent', status: 'active' },
      {
        user_id: CARER,
        role: 'nanny',
        status: 'active',
        display_name_override: null,
        profile_name: 'Andrea',
      },
    ]);
    const { result } = renderHookWithProviders(() => useInboxItems());
    await waitFor(() =>
      expect(result.current.items).toContainEqual(
        expect.objectContaining({
          kind: 'emergency_contact_missing',
          householdId: HOUSEHOLD.id,
          carerDisplayName: 'Andrea',
        })
      )
    );
  });
});
