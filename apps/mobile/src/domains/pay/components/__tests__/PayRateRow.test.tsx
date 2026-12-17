/**
 * @module domains/pay/components/__tests__/PayRateRow
 *
 * Direction C's rate row at the top of Hours & pay. Every state either says
 * something proven or says nothing: no "£0.00" without an arrangement, no
 * "Agreed" while the proposals behind it are still loading or failed.
 */
import { beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fireEvent, render } from '@testing-library/react-native';

let PayRateRow: typeof import('../PayRateRow').PayRateRow;

const HOUSEHOLD_ID = 'household-1';
const CARER_ID = 'nanny-a';
const PARENT_ID = 'parent-1';
const now = '2026-08-01T00:00:00.000Z';

type Q = {
  data: unknown;
  isPending: boolean;
  isError: boolean;
  refetch: ReturnType<typeof mock>;
};
const q = (data: unknown, extra: Partial<Q> = {}): Q => ({
  data,
  isPending: false,
  isError: false,
  refetch: mock(() => Promise.resolve()),
  ...extra,
});

let current: Q;
let history: Q;
let proposals: Q;
const routerPush = mock();

function arrangement(over: Record<string, unknown> = {}) {
  return {
    id: 'arr-1',
    household_id: HOUSEHOLD_ID,
    carer_id: CARER_ID,
    rate_minor: 1800,
    currency: 'GBP',
    overtime_multiplier: 1.5,
    valid_from: '2026-01-01',
    created_at: now,
    created_by: PARENT_ID,
    carer_display_name: 'Amara',
    ...over,
  };
}

function proposal(over: Record<string, unknown> = {}) {
  return {
    id: 'prop-1',
    household_id: HOUSEHOLD_ID,
    carer_id: CARER_ID,
    proposed_by: PARENT_ID,
    direction: 'parent',
    status: 'proposed',
    terms: { rate_minor: 2000, currency: 'GBP', valid_from: '2026-09-01' },
    note: null,
    supersedes_id: null,
    accepted_arrangement_id: null,
    created_at: now,
    ...over,
  };
}

beforeAll(async () => {
  mock.module('react-i18next', () => ({
    useTranslation: () => ({
      t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}|${JSON.stringify(params)}` : key,
      i18n: { language: 'en' },
    }),
    Trans: ({ children }: { children: unknown }) => children,
    initReactI18next: { type: '3rdParty', init: mock() },
  }));
  mock.module('expo-router', () => ({
    useRouter: () => ({ push: routerPush, back: mock(), replace: mock() }),
  }));
  mock.module('@/src/hooks/queries/useCurrentPayArrangement', () => ({
    useCurrentPayArrangement: () => current,
  }));
  mock.module('@/src/hooks/queries/usePayArrangementHistory', () => ({
    usePayArrangementHistory: () => history,
  }));
  mock.module('@/src/hooks/queries/useTermsProposals', () => ({
    useTermsProposals: () => proposals,
    findOpenTermsProposal: (rows: readonly { status: string }[] | undefined) =>
      (rows ?? []).find(row => row.status === 'proposed'),
  }));
  mock.module('@/src/hooks/queries/useHouseholdById', () => ({
    useHouseholdById: () => ({
      household: { id: HOUSEHOLD_ID, timezone: 'Europe/London' },
      isLoading: false,
      isError: false,
      notMember: false,
    }),
  }));
  ({ PayRateRow } = await import('../PayRateRow'));
});

beforeEach(() => {
  routerPush.mockClear();
  const arr = arrangement();
  current = q(arr);
  history = q([arr]);
  proposals = q([]);
});

const parentProps = {
  householdId: HOUSEHOLD_ID,
  carerId: CARER_ID,
  viewerRole: 'parent' as const,
  canEdit: true,
  carerName: 'Amara',
};
const nannyProps = {
  householdId: HOUSEHOLD_ID,
  carerId: CARER_ID,
  viewerRole: 'nanny' as const,
  canEdit: true,
  familyName: 'The Ahmeds',
};

describe('PayRateRow', () => {
  it('renders nothing without a carer', () => {
    const r = render(<PayRateRow {...parentProps} carerId={null} />);
    expect(r.queryByTestId('hours-rate-row')).toBeNull();
  });

  it('renders nothing for a departed carer', () => {
    const r = render(<PayRateRow {...parentProps} departed />);
    expect(r.queryByTestId('hours-rate-row')).toBeNull();
  });

  it('loading: label + skeleton, no figure, no pill', () => {
    current = q(undefined, { isPending: true });
    const r = render(<PayRateRow {...parentProps} />);
    expect(r.getByText('rateRow.label')).toBeTruthy();
    expect(r.getByTestId('hours-rate-row-skeleton')).toBeTruthy();
    expect(r.queryByTestId('hours-rate-row-amount')).toBeNull();
    expect(r.queryByTestId('hours-rate-row-pill')).toBeNull();
  });

  it('history loading also counts as loading (a future row may exist)', () => {
    current = q(null);
    history = q(undefined, { isPending: true });
    const r = render(<PayRateRow {...parentProps} />);
    expect(r.getByTestId('hours-rate-row-skeleton')).toBeTruthy();
    expect(r.queryByTestId('hours-rate-row-cta')).toBeNull();
  });

  it('error: couldntLoad + retry refetches, no figure, no pill', () => {
    current = q(undefined, { isError: true });
    const r = render(<PayRateRow {...parentProps} />);
    expect(r.getByText('rateRow.couldntLoad')).toBeTruthy();
    expect(r.queryByTestId('hours-rate-row-amount')).toBeNull();
    expect(r.queryByTestId('hours-rate-row-pill')).toBeNull();
    fireEvent.press(r.getByTestId('hours-rate-row-retry'));
    expect(current.refetch).toHaveBeenCalled();
    expect(history.refetch).toHaveBeenCalled();
  });

  it('agreed: amount from the arrangement currency + Agreed pill', () => {
    const arr = arrangement({ id: 'arr-2', currency: 'EUR' });
    current = q(arr);
    history = q([arr]);
    proposals = q([
      proposal({ status: 'accepted', accepted_arrangement_id: 'arr-2' }),
    ]);
    const r = render(<PayRateRow {...parentProps} />);
    expect(r.getByTestId('hours-rate-row-amount').props.children).toBe(
      '€18.00/hr'
    );
    expect(r.getByText('rateRow.agreed')).toBeTruthy();
  });

  it('grandfathered: Not agreed in Steadily', () => {
    const r = render(<PayRateRow {...parentProps} />);
    expect(r.getByText('£18.00/hr')).toBeTruthy();
    expect(r.getByText('rateRow.notAgreed')).toBeTruthy();
  });

  it('pill absent while proposals load; amount still shows', () => {
    proposals = q(undefined, { isPending: true });
    const r = render(<PayRateRow {...parentProps} />);
    expect(r.getByText('£18.00/hr')).toBeTruthy();
    expect(r.queryByTestId('hours-rate-row-pill')).toBeNull();
  });

  it('pill absent while proposals errored', () => {
    proposals = q(undefined, { isError: true });
    const r = render(<PayRateRow {...parentProps} />);
    expect(r.queryByTestId('hours-rate-row-pill')).toBeNull();
  });

  it('parent sent a round: waiting for the carer', () => {
    proposals = q([proposal()]);
    const r = render(<PayRateRow {...parentProps} />);
    expect(r.getByText('rateRow.waitingFor|{"name":"Amara"}')).toBeTruthy();
  });

  it('carer sent a round: waiting for the parent', () => {
    proposals = q([proposal({ direction: 'carer', proposed_by: CARER_ID })]);
    const r = render(<PayRateRow {...parentProps} />);
    expect(r.getByText('rateRow.waitingForYou')).toBeTruthy();
  });

  it('nanny: parent round waits for her; her round waits for the family', () => {
    proposals = q([proposal()]);
    const a = render(<PayRateRow {...nannyProps} />);
    expect(a.getByText('rateRow.waitingForYou')).toBeTruthy();
    a.unmount();
    proposals = q([proposal({ direction: 'carer', proposed_by: CARER_ID })]);
    const b = render(<PayRateRow {...nannyProps} />);
    expect(
      b.getByText('rateRow.waitingFor|{"name":"The Ahmeds"}')
    ).toBeTruthy();
  });

  it('scheduled change over current terms: Changes on {date}', () => {
    const cur = arrangement();
    const next = arrangement({ id: 'arr-next', valid_from: '2099-03-01' });
    current = q(cur);
    history = q([next, cur]);
    const r = render(<PayRateRow {...parentProps} />);
    expect(r.getByText(/^rateRow\.changesOn\|.*2099/)).toBeTruthy();
    expect(r.getByText('£18.00/hr')).toBeTruthy();
  });

  it('terms that start later: amount + Changes on {date}', () => {
    const next = arrangement({ id: 'arr-next', valid_from: '2099-03-01' });
    current = q(null);
    history = q([next]);
    const r = render(<PayRateRow {...parentProps} />);
    expect(r.getByText('£18.00/hr')).toBeTruthy();
    expect(r.getByText(/^rateRow\.changesOn\|.*2099/)).toBeTruthy();
  });

  describe('no arrangement', () => {
    beforeEach(() => {
      current = q(null);
      history = q([]);
    });

    it('parent who can edit: Set a rate CTA to setup; never £0.00', () => {
      const r = render(<PayRateRow {...parentProps} />);
      expect(r.queryByText(/0\.00/)).toBeNull();
      expect(r.queryByTestId('hours-rate-row-pill')).toBeNull();
      fireEvent.press(r.getByTestId('hours-rate-row-cta'));
      expect(routerPush).toHaveBeenCalledWith(
        `/settings/pay/setup/${CARER_ID}`
      );
    });

    it('helper: No rate yet, no CTA', () => {
      const r = render(<PayRateRow {...parentProps} canEdit={false} />);
      expect(r.getByText('rateRow.noRateParent')).toBeTruthy();
      expect(r.queryByTestId('hours-rate-row-cta')).toBeNull();
      expect(r.queryByText(/0\.00/)).toBeNull();
    });

    it('nanny: family has not set a rate, never a CTA', () => {
      const r = render(<PayRateRow {...nannyProps} />);
      expect(
        r.getByText('rateRow.noRateNanny|{"family":"The Ahmeds"}')
      ).toBeTruthy();
      expect(r.queryByTestId('hours-rate-row-cta')).toBeNull();
      expect(r.queryByText(/0\.00/)).toBeNull();
    });
  });

  describe('tap target', () => {
    it('parent opens the carer pay screen', () => {
      const r = render(<PayRateRow {...parentProps} />);
      fireEvent.press(r.getByTestId('hours-rate-row'));
      expect(routerPush).toHaveBeenCalledWith(`/settings/pay/${CARER_ID}`);
    });

    it('helper row is not pressable', () => {
      const r = render(<PayRateRow {...parentProps} canEdit={false} />);
      fireEvent.press(r.getByTestId('hours-rate-row'));
      expect(routerPush).not.toHaveBeenCalled();
    });

    it('nanny opens My pay', () => {
      const r = render(<PayRateRow {...nannyProps} />);
      fireEvent.press(r.getByTestId('hours-rate-row'));
      expect(routerPush).toHaveBeenCalledWith('/settings/my-pay');
    });

    it('nanny with a round waiting on her opens the proposal', () => {
      proposals = q([proposal()]);
      const r = render(<PayRateRow {...nannyProps} />);
      fireEvent.press(r.getByTestId('hours-rate-row'));
      expect(routerPush).toHaveBeenCalledWith('/(private)/pay/proposal/prop-1');
    });

    it('accessibility label combines label, amount and status', () => {
      const r = render(<PayRateRow {...parentProps} />);
      expect(r.getByTestId('hours-rate-row').props.accessibilityLabel).toBe(
        'rateRow.label, £18.00/hr, rateRow.notAgreed'
      );
    });
  });
});
