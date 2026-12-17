/**
 * @module domains/today/__tests__/RestOfWeekSection
 *
 * Direction C's parent "Rest of the week". The claims it prints ("Not
 * booked", "No care planned") are facts, so nothing renders until shifts,
 * commitments, closures and patterns have ALL settled; a failed read is a
 * retry, never an empty week. With no shift left this week it falls back to
 * the existing next-up card (which also explains a week never set).
 */
import { beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { fireEvent, render } from '@testing-library/react-native';

const HH = '11111111-1111-4111-8111-111111111111';

let RestOfWeekSection: typeof import('../components/RestOfWeekSection').RestOfWeekSection;
let remainingWeekDates: typeof import('../utils/restOfWeek').remainingWeekDates;
let mockPush: ReturnType<typeof mock>;
let refetch: ReturnType<typeof mock>;
let shiftsState: Record<string, unknown>;
let commitmentsState: Record<string, unknown>;
let carers: { user_id: string; profile_name: string }[];
let firstDate: string;
// Today is always the FIRST day of this test's week, so there are six days
// left to show whatever day the suite runs on.
const WEEK_STARTS_ON = new Date().getUTCDay();

function q(data: unknown, over: Record<string, unknown> = {}) {
  return { data, isLoading: false, isError: false, refetch, ...over };
}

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
  refetch = mock();
  mock.module('expo-router', () => ({
    useRouter: () => ({ push: mockPush, back: mock(), replace: mock() }),
    router: { push: mockPush },
  }));
  mock.module('@/src/domains/schedule', () => {
    const React = require('react');
    return {
      ThisWeeksShiftsCard: () =>
        React.createElement('View', { testID: 'next-up-fallback' }),
    };
  });
  mock.module('@/src/hooks/queries/useShiftsRange', () => ({
    useShiftsRange: () => shiftsState,
  }));
  mock.module('@/src/hooks/queries/useHouseholdCommitments', () => ({
    useHouseholdCommitments: () => commitmentsState,
  }));
  mock.module('@/src/hooks/queries/useHouseholdClosures', () => ({
    useHouseholdClosures: () => q([]),
  }));
  mock.module('@/src/hooks/queries/useSchedulePatterns', () => ({
    useSchedulePatterns: () => q([]),
  }));
  mock.module('@/src/hooks/queries/useSchedulePattern', () => ({
    useSchedulePattern: () => q(undefined),
  }));
  mock.module('@/src/hooks/queries/useChildren', () => ({
    useChildren: () => q([{ id: 'k1', name: 'Nia Ruiz' }]),
  }));
  mock.module('@/src/domains/schedule/hooks/useHouseholdCarers', () => ({
    useHouseholdCarers: () => q(carers),
  }));
  mock.module('@/src/hooks/queries/useCanWriteHousehold', () => ({
    useCanWriteHousehold: () => ({
      canWrite: true,
      isPastMember: false,
      isLoading: false,
    }),
  }));
  mock.module('@/src/hooks/queries/useRestrictedAction', () => ({
    useRestrictedAction: () => ({ reason: null }),
  }));
  // The gap computation is Phase 0's and has its own tests; here it is a
  // fixed answer so this file tests the section, not the maths.
  mock.module('@/src/domains/schedule/utils/coverDays', () => ({
    NO_COVER: { byDay: {}, awaitingByDay: {}, totalCount: 0, awaitingCount: 0 },
    buildCoverDays: (args: { commitments: unknown[]; dates: string[] }) =>
      args.commitments.length > 0
        ? {
            byDay: {
              [args.dates[0] as string]: [
                {
                  childId: 'k1',
                  commitmentId: 'cm1',
                  startsAt: `${args.dates[0]}T09:00:00.000Z`,
                  endsAt: `${args.dates[0]}T13:00:00.000Z`,
                  cause: 'nothingScheduled',
                },
              ],
            },
            awaitingByDay: {},
            totalCount: 1,
            awaitingCount: 0,
          }
        : { byDay: {}, awaitingByDay: {}, totalCount: 0, awaitingCount: 0 },
  }));

  RestOfWeekSection = (await import('../components/RestOfWeekSection'))
    .RestOfWeekSection;
  remainingWeekDates = (await import('../utils/restOfWeek')).remainingWeekDates;
});

beforeEach(() => {
  firstDate = remainingWeekDates('UTC', WEEK_STARTS_ON, Date.now())[0] ?? '';
  mockPush.mockClear();
  refetch.mockClear();
  carers = [{ user_id: 'carer-1', profile_name: 'Andrea Lopez' }];
  commitmentsState = q([{ id: 'cm1' }]);
  shiftsState = q([
    {
      id: 'shift-1',
      kind: 'regular',
      carer_id: 'carer-1',
      status: 'pending',
      local_date: firstDate,
      starts_at: `${firstDate}T18:00:00.000Z`,
      ends_at: `${firstDate}T21:00:00.000Z`,
    },
  ]);
});

function renderSection(canAsk = true) {
  return render(
    <RestOfWeekSection
      householdId={HH}
      timeZone="UTC"
      weekStartsOn={WEEK_STARTS_ON}
      canAsk={canAsk}
    />
  );
}

describe('RestOfWeekSection', () => {
  it('renders a skeleton, and no claim, until every read settles', () => {
    commitmentsState = q(undefined, { isLoading: true });
    const tree = renderSection();
    expect(tree.getByTestId('today-shifts-skeleton')).toBeTruthy();
    expect(JSON.stringify(tree.toJSON())).not.toContain('noCare');
    expect(JSON.stringify(tree.toJSON())).not.toContain('notBooked');
  });

  it('offers a retry instead of an empty week when a read fails', () => {
    shiftsState = q(undefined, { isError: true });
    const tree = renderSection();
    fireEvent.press(tree.getByTestId('today-shifts-retry-button'));
    expect(refetch).toHaveBeenCalled();
    expect(JSON.stringify(tree.toJSON())).not.toContain('noCare');
  });

  it('lists a not-booked gap with Ask {carer}, a pending shift as Asked, and folds empty days', () => {
    const tree = renderSection();
    const json = JSON.stringify(tree.toJSON());
    expect(json).toContain('today:restOfWeek.notBooked');
    expect(json).toContain('today:restOfWeek.asked');
    expect(json).toContain('today:restOfWeek.noCare');
    expect(tree.getByTestId('today-shifts-card')).toBeTruthy();
    expect(tree.getByTestId('today-next-up-shift-1')).toBeTruthy();
    expect(tree.queryByTestId('next-up-fallback')).toBeNull();

    fireEvent.press(tree.getByTestId(`today-rest-of-week-ask-${firstDate}-0`));
    const href = String(mockPush.mock.calls[0]?.[0]);
    expect(href).toContain('/schedule/shifts/extra?');
    expect(href).toContain(`date=${firstDate}`);
    expect(href).toContain('carerId=carer-1');
    expect(href).toContain('childId=k1');
  });

  it('opens the shift from its row', () => {
    const tree = renderSection();
    fireEvent.press(tree.getByTestId('today-next-up-shift-1'));
    expect(String(mockPush.mock.calls[0]?.[0])).toContain('shift-1');
  });

  it('asks "someone" when there is more than one carer', () => {
    carers = [
      { user_id: 'carer-1', profile_name: 'Andrea Lopez' },
      { user_id: 'carer-2', profile_name: 'Bea' },
    ];
    const tree = renderSection();
    expect(JSON.stringify(tree.toJSON())).toContain(
      'today:restOfWeek.askSomeone'
    );
    fireEvent.press(tree.getByTestId(`today-rest-of-week-ask-${firstDate}-0`));
    expect(String(mockPush.mock.calls[0]?.[0])).not.toContain('carerId');
  });

  it('shows no Ask for a viewer who cannot book cover', () => {
    const tree = renderSection(false);
    expect(
      tree.queryByTestId(`today-rest-of-week-ask-${firstDate}-0`)
    ).toBeNull();
    expect(JSON.stringify(tree.toJSON())).toContain(
      'today:restOfWeek.notBooked'
    );
  });

  it('falls back to the next-up card when no shift is left this week', () => {
    shiftsState = q([]);
    commitmentsState = q([]);
    const tree = renderSection();
    expect(tree.getByTestId('next-up-fallback')).toBeTruthy();
    expect(tree.queryByTestId('today-shifts-card')).toBeNull();
  });
});
