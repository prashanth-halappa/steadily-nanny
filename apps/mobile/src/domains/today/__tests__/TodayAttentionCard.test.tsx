/**
 * @module domains/today/__tests__/TodayAttentionCard
 *
 * Direction C's one action card. Two headline kinds get a C presentation —
 * `submitted_week` (hours + £ + rate, money only on `ok` earnings,
 * docs/11-MONEY.md §3/§4) and `pending_shift` (inline Accept / Decline) —
 * and every other kind falls through to the unchanged `NeedsAttentionCard`.
 * Items span every household, so zone/currency/name come from the item.
 */
import { beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

const HH_A = '11111111-1111-4111-8111-111111111111';
const HH_B = '22222222-2222-4222-8222-222222222222';
const SHEET_ID = 'ts-1';

let TodayAttentionCard: typeof import('../components/TodayAttentionCard').TodayAttentionCard;
let mockItems: () => { items: unknown[]; isLoading: boolean };
let mockWeek: ReturnType<typeof mock>;
let mockPush: ReturnType<typeof mock>;
let mockAccept: ReturnType<typeof mock>;
let mockDecline: ReturnType<typeof mock>;
let mockCanWrite: ReturnType<typeof mock>;
let mockHouseholds: { id: string; name: string }[];

const OK_EARNINGS = {
  status: 'ok',
  currency: 'GBP',
  gross_minor: 58050,
  lines: [
    {
      kind: 'regular',
      minutes: 1935,
      rate_minor: 1800,
      multiplier: null,
      amount_minor: 58050,
    },
  ],
};

function submittedWeek(householdId = HH_A) {
  return {
    kind: 'submitted_week',
    id: SHEET_ID,
    householdId,
    weekStart: '2026-12-07',
    carerDisplayName: 'Andrea',
    totalMinutes: 1935,
  };
}

const PENDING_SHIFT = {
  kind: 'pending_shift',
  id: 'shift-9',
  householdId: HH_B,
  localDate: '2026-12-18',
  startsAt: '2026-12-18T18:00:00.000Z',
  endsAt: '2026-12-18T21:00:00.000Z',
  createdAt: '2026-12-17T09:00:00.000Z',
  coverAskExpiresAt: null,
};

beforeAll(async () => {
  mock.module('react-i18next', () => ({
    useTranslation: (ns: string) => ({
      t: (key: string, options?: Record<string, unknown>) =>
        options ? `${ns}:${key}::${JSON.stringify(options)}` : `${ns}:${key}`,
      i18n: { language: 'en', changeLanguage: mock(() => Promise.resolve()) },
    }),
    Trans: ({ children }: { children: unknown }) => children,
    initReactI18next: { type: '3rdParty', init: mock() },
  }));
  mockPush = mock();
  mock.module('expo-router', () => ({
    useRouter: () => ({ push: mockPush, back: mock(), replace: mock() }),
    router: { push: mockPush },
  }));
  mock.module('@/src/domains/inbox', () => {
    const React = require('react');
    return {
      NeedsAttentionCard: () =>
        React.createElement('View', { testID: 'needs-attention-stub' }),
      useInboxItems: () => mockItems(),
    };
  });
  mockWeek = mock(() => ({ data: [], isLoading: false, isError: false }));
  mock.module('@/src/hooks/queries/useWeekTimesheet', () => ({
    useWeekTimesheet: mockWeek,
  }));
  mock.module('@/src/hooks/queries/useHouseholdById', () => ({
    useHouseholdLookup: () => ({
      timeZoneFor: (id: string) =>
        id === HH_B ? 'America/New_York' : 'Europe/London',
      nameFor: (id: string) => (id === HH_B ? 'The Okafors' : 'The Ruiz'),
    }),
  }));
  mock.module('@/src/hooks/queries/useActiveHousehold', () => ({
    useActiveHousehold: () => ({
      households: mockHouseholds,
      householdId: HH_A,
    }),
  }));
  mockCanWrite = mock(() => ({
    canWrite: true,
    isPastMember: false,
    isLoading: false,
  }));
  mock.module('@/src/hooks/queries/useCanWriteHousehold', () => ({
    useCanWriteHousehold: mockCanWrite,
  }));
  mockAccept = mock(() => Promise.resolve({}));
  mockDecline = mock(() => Promise.resolve({}));
  mock.module('@/src/hooks/mutations/useAcceptShift', () => ({
    useAcceptShift: () => ({ mutateAsync: mockAccept, isPending: false }),
  }));
  mock.module('@/src/hooks/mutations/useDeclineShift', () => ({
    useDeclineShift: () => ({ mutateAsync: mockDecline, isPending: false }),
  }));

  TodayAttentionCard = (await import('../components/TodayAttentionCard'))
    .TodayAttentionCard;
});

beforeEach(() => {
  mockHouseholds = [{ id: HH_A, name: 'The Ruiz' }];
  mockItems = () => ({ items: [submittedWeek()], isLoading: false });
  mockWeek.mockImplementation(() => ({
    data: [{ id: SHEET_ID, earnings: OK_EARNINGS }],
    isLoading: false,
    isError: false,
  }));
  mockPush.mockClear();
  mockAccept.mockClear();
  mockDecline.mockClear();
  mockAccept.mockImplementation(() => Promise.resolve({}));
  mockCanWrite.mockImplementation(() => ({
    canWrite: true,
    isPastMember: false,
    isLoading: false,
  }));
});

describe('TodayAttentionCard — approve week', () => {
  it('shows hours, the gross and the rate when earnings are ok', () => {
    const tree = render(<TodayAttentionCard />);
    expect(tree.getByTestId('today-needs-attention-card')).toBeTruthy();
    expect(tree.getByTestId('today-approve-week-hours').props.children).toBe(
      '32h 15m'
    );
    expect(tree.getByTestId('today-approve-week-amount').props.children).toBe(
      '£580.50'
    );
    expect(
      String(tree.getByTestId('today-approve-week-rate').props.children)
    ).toContain('£18.00');
    expect(mockWeek).toHaveBeenCalledWith(HH_A, '2026-12-07');
  });

  it('renders no money while the earnings read is loading', () => {
    mockWeek.mockImplementation(() => ({
      data: undefined,
      isLoading: true,
      isError: false,
    }));
    const tree = render(<TodayAttentionCard />);
    expect(tree.getByTestId('today-approve-week-hours')).toBeTruthy();
    expect(tree.queryByTestId('today-approve-week-amount')).toBeNull();
    expect(JSON.stringify(tree.toJSON())).not.toContain('£');
  });

  it('renders no money when the read errors or the week is not ok', () => {
    mockWeek.mockImplementation(() => ({
      data: undefined,
      isLoading: false,
      isError: true,
    }));
    const errored = render(<TodayAttentionCard />);
    expect(errored.queryByTestId('today-approve-week-amount')).toBeNull();
    errored.unmount();

    mockWeek.mockImplementation(() => ({
      data: [{ id: SHEET_ID, earnings: { status: 'no_arrangement' } }],
      isLoading: false,
      isError: false,
    }));
    const noArrangement = render(<TodayAttentionCard />);
    expect(noArrangement.queryByTestId('today-approve-week-amount')).toBeNull();
    expect(noArrangement.queryByTestId('today-approve-week-rate')).toBeNull();
  });

  it('routes the CTA to the Hours week of the item’s own household', () => {
    const tree = render(<TodayAttentionCard />);
    fireEvent.press(tree.getByTestId('today-needs-attention-cta'));
    expect(String(mockPush.mock.calls[0]?.[0])).toContain(
      `householdId=${HH_A}`
    );
    expect(String(mockPush.mock.calls[0]?.[0])).toContain(
      'weekStart=2026-12-07'
    );
  });

  it('keeps "See all" when more items wait, and the count is the on-you count', () => {
    mockItems = () => ({
      items: [
        submittedWeek(),
        { kind: 'change_request', id: 'c1', householdId: HH_A },
        { kind: 'pending_pattern', id: 'p1', householdId: HH_A },
        { kind: 'terms_proposal', id: 't1', householdId: HH_A },
      ],
      isLoading: false,
    });
    const tree = render(<TodayAttentionCard />);
    expect(
      String(tree.getByTestId('today-needs-attention-see-all').props.children)
    ).toBeTruthy();
    expect(
      tree.getByText('inbox:needsAttentionCard.seeAll::{"count":4}')
    ).toBeTruthy();
  });

  it('never names another household’s family or reads the active one’s week', () => {
    mockHouseholds = [
      { id: HH_A, name: 'The Ruiz' },
      { id: HH_B, name: 'The Okafors' },
    ];
    mockItems = () => ({ items: [submittedWeek(HH_B)], isLoading: false });
    const tree = render(<TodayAttentionCard />);
    expect(mockWeek).toHaveBeenCalledWith(HH_B, '2026-12-07');
    const json = JSON.stringify(tree.toJSON());
    expect(json).toContain('The Okafors');
    expect(json).not.toContain('The Ruiz');
  });
});

describe('TodayAttentionCard — pending shift', () => {
  beforeEach(() => {
    mockItems = () => ({ items: [PENDING_SHIFT], isLoading: false });
  });

  it('accepts inline with the same mutation the shift detail uses', async () => {
    const tree = render(<TodayAttentionCard />);
    fireEvent.press(tree.getByTestId('today-pending-shift-accept'));
    await waitFor(() =>
      expect(mockAccept).toHaveBeenCalledWith({ shiftId: 'shift-9' })
    );
  });

  it('declines only after the same confirm step as the detail screen', async () => {
    const tree = render(<TodayAttentionCard />);
    fireEvent.press(tree.getByTestId('today-pending-shift-decline'));
    expect(mockDecline).not.toHaveBeenCalled();
    fireEvent.press(tree.getByTestId('today-pending-shift-decline-confirm'));
    await waitFor(() =>
      expect(mockDecline).toHaveBeenCalledWith({ shiftId: 'shift-9' })
    );
  });

  it('shows a refusal inline instead of swallowing it', async () => {
    mockAccept.mockImplementation(() => Promise.reject(new Error('nope')));
    const tree = render(<TodayAttentionCard />);
    fireEvent.press(tree.getByTestId('today-pending-shift-accept'));
    await waitFor(() =>
      expect(tree.getByTestId('today-pending-shift-error')).toBeTruthy()
    );
  });

  it('reads the item’s own household for the write gate and the clock', () => {
    const tree = render(<TodayAttentionCard />);
    expect(mockCanWrite).toHaveBeenCalledWith(HH_B);
    // 18:00Z is 13:00 in New York (the item's zone), 18:00 in London (the
    // active household's) — the card must say 13:00.
    const json = JSON.stringify(tree.toJSON());
    expect(json).toMatch(/start\\":\\"(1:00|13:00)/);
    expect(json).not.toMatch(/start\\":\\"(6:00|18:00)/);
  });

  it('disables Accept and Decline with a reason on a closed household', () => {
    mockCanWrite.mockImplementation(() => ({
      canWrite: false,
      isPastMember: true,
      isLoading: false,
    }));
    const tree = render(<TodayAttentionCard />);
    expect(tree.getByTestId('today-pending-shift-accept').props.disabled).toBe(
      true
    );
    expect(tree.getByTestId('today-pending-shift-decline').props.disabled).toBe(
      true
    );
    expect(tree.getByTestId('today-pending-shift-accept-reason')).toBeTruthy();
  });

  it('still opens the shift from the card', () => {
    const tree = render(<TodayAttentionCard />);
    fireEvent.press(tree.getByTestId('today-needs-attention-cta'));
    expect(String(mockPush.mock.calls[0]?.[0])).toContain('shift-9');
  });
});

describe('TodayAttentionCard — every other kind', () => {
  it('falls through to the unchanged NeedsAttentionCard', () => {
    mockItems = () => ({
      items: [{ kind: 'change_request', id: 'c1', householdId: HH_A }],
      isLoading: false,
    });
    const tree = render(<TodayAttentionCard />);
    expect(tree.getByTestId('needs-attention-stub')).toBeTruthy();
  });

  it('leaves loading and empty to NeedsAttentionCard (which renders nothing)', () => {
    mockItems = () => ({ items: [submittedWeek()], isLoading: true });
    const loading = render(<TodayAttentionCard />);
    expect(loading.getByTestId('needs-attention-stub')).toBeTruthy();
    expect(loading.queryByTestId('today-approve-week-hours')).toBeNull();
    loading.unmount();
    mockItems = () => ({ items: [], isLoading: false });
    expect(
      render(<TodayAttentionCard />).getByTestId('needs-attention-stub')
    ).toBeTruthy();
  });
});

describe('TodayAttentionCard — on-you bucket only', () => {
  const WAITING = [
    { kind: 'cover_ask_sent' },
    { kind: 'stale_submitted_week' },
    { kind: 'submitted_week_waiting' },
  ];

  it('never headlines a Waiting item and does not count it', () => {
    mockItems = () => ({
      items: [...WAITING, PENDING_SHIFT],
      isLoading: false,
    });
    const tree = render(<TodayAttentionCard />);
    expect(tree.getByTestId('today-pending-shift-accept')).toBeTruthy();
    expect(tree.queryByTestId('today-needs-attention-see-all')).toBeNull();
  });

  it('count equals the on-you count and skips emergency_contact_missing as headline', () => {
    mockItems = () => ({
      items: [
        ...WAITING,
        { kind: 'emergency_contact_missing' },
        submittedWeek(),
        PENDING_SHIFT,
      ],
      isLoading: false,
    });
    const tree = render(<TodayAttentionCard />);
    expect(tree.getByTestId('today-approve-week-hours')).toBeTruthy();
    // on-you: emergency + week + shift = 3 total, "2 more".
    expect(JSON.stringify(tree.toJSON())).toContain('\\"count\\":2}');
    expect(JSON.stringify(tree.toJSON())).toContain('\\"count\\":3}');
  });
});
