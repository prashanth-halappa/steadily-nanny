/**
 * @module domains/timesheet/__tests__/HoursScreen.openAddHours.test
 *
 * Missed-hours push -> Hours: `shiftId` / `localDate` ride the same one-shot
 * deep-link effect as `weekStart` / `breakdown` and become an
 * `openAddHoursSignal` for the NANNY week view. Both week views are stubbed
 * to capture the props HoursScreen hands them; `HoursScreen.test.tsx` covers
 * the real views. Also pins the `nowMs` refresh on tab focus.
 */
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
} from 'bun:test';
import { act, render } from '@testing-library/react-native';
import { addWeeks, getWeekStartISO } from '../utils/week';

const HOUSEHOLD_ID = '5d4b0b70-edd9-4218-b7df-a28d234f7e06';
const OTHER_HOUSEHOLD_ID = '11111111-1111-4111-8111-111111111111';
const TIMEZONE = 'UTC';

type Captured = Record<string, unknown>;
const nannyProps: Captured[] = [];
const parentProps: Captured[] = [];
const lastNanny = () => nannyProps.at(-1) as Captured;

mock.module('@/src/domains/timesheet/components/NannyWeekView', () => ({
  NannyWeekView: (props: Captured) => {
    nannyProps.push(props);
    return null;
  },
}));
mock.module('@/src/domains/timesheet/components/ParentWeekView', () => ({
  ParentWeekView: (props: Captured) => {
    parentProps.push(props);
    return null;
  },
}));
mock.module('@/src/hooks/useDeepLinkHousehold', () => ({
  useDeepLinkHousehold: () => ({ notMember: false }),
}));
mock.module('@/src/domains/household/components/HouseholdSwitcher', () => ({
  HouseholdSwitcher: () => null,
}));

let HoursScreen: typeof import('../components/HoursScreen').HoursScreen;
let mockRole: 'nanny' | 'parent' = 'nanny';
let mockActiveHouseholdId = HOUSEHOLD_ID;
let mockParams: Record<string, string | undefined> = {};
const mockSetParams = mock((_p: Record<string, unknown>) => {});
// Every focus callback HoursScreen registers, so a test can fire "the tab
// gained focus" without a navigator.
const focusCallbacks = new Set<() => undefined | (() => void)>();

beforeAll(async () => {
  mock.module('@/src/hooks/queries/useIsOnboarded', () => ({
    useIsOnboarded: () => ({
      status: 'onboarded',
      role: mockRole,
      householdId: HOUSEHOLD_ID,
    }),
  }));
  mock.module('@/src/hooks/queries/useActiveHousehold', () => {
    // Stable object per household id: a fresh `household` each render would
    // re-run the consume effect through `activeHousehold.householdId` churn.
    const cache = new Map<string, unknown>();
    return {
      useActiveHousehold: () => {
        if (!cache.has(mockActiveHouseholdId)) {
          const household = {
            id: mockActiveHouseholdId,
            timezone: TIMEZONE,
            week_starts_on: 1,
          };
          cache.set(mockActiveHouseholdId, {
            household,
            householdId: mockActiveHouseholdId,
            households: [household],
            setActiveHouseholdId: () => {},
            isLoading: false,
          });
        }
        return cache.get(mockActiveHouseholdId);
      },
    };
  });
  mock.module('expo-router', () => {
    const React = require('react');
    const routerApi = {
      push: mock(),
      replace: mock(),
      back: mock(),
      navigate: mock(),
      setParams: mockSetParams,
    };
    return {
      useRouter: () => routerApi,
      useLocalSearchParams: () => mockParams,
      useSegments: () => [],
      usePathname: () => '',
      useFocusEffect: (effect: () => undefined | (() => void)) => {
        React.useEffect(() => {
          focusCallbacks.add(effect);
          const cleanup = effect();
          return () => {
            focusCallbacks.delete(effect);
            if (typeof cleanup === 'function') cleanup();
          };
        }, [effect]);
      },
      router: routerApi,
      Link: 'Link',
      Redirect: 'Redirect',
      Stack: { Screen: 'StackScreen' },
      Tabs: { Screen: 'TabsScreen' },
    };
  });
  HoursScreen = (await import('../components/HoursScreen')).HoursScreen;
});

const currentWeek = () => getWeekStartISO(new Date(), TIMEZONE, 1);

beforeEach(() => {
  mockRole = 'nanny';
  mockActiveHouseholdId = HOUSEHOLD_ID;
  mockParams = {};
  nannyProps.length = 0;
  parentProps.length = 0;
  mockSetParams.mockClear();
});

afterEach(() => {
  focusCallbacks.clear();
});

describe('HoursScreen — shiftId deep link', () => {
  it('consumes shiftId once: passes openAddHoursSignal to NannyWeekView and clears shiftId/localDate', () => {
    const weekStart = addWeeks(currentWeek(), -1);
    mockParams = {
      householdId: HOUSEHOLD_ID,
      weekStart,
      shiftId: 'shift-1',
      localDate: weekStart,
    };

    render(<HoursScreen />);

    expect(lastNanny().openAddHoursSignal).toEqual({
      shiftId: 'shift-1',
      weekStart,
      nonce: 1,
    });
    expect(lastNanny().weekStartISO).toBe(weekStart);
    expect(mockSetParams).toHaveBeenCalledWith(
      expect.objectContaining({
        weekStart: undefined,
        shiftId: undefined,
        localDate: undefined,
      })
    );
  });

  it('still consumes a link with shiftId but no weekStart, on the current week', () => {
    mockParams = { shiftId: 'shift-1' };

    render(<HoursScreen />);

    expect(lastNanny().openAddHoursSignal).toEqual({
      shiftId: 'shift-1',
      weekStart: currentWeek(),
      nonce: 1,
    });
    expect(mockSetParams).toHaveBeenCalledWith(
      expect.objectContaining({ shiftId: undefined, localDate: undefined })
    );
  });

  it('ignores shiftId when localDate is outside weekStart week, but still clears the params', () => {
    const weekStart = addWeeks(currentWeek(), -1);
    mockParams = {
      weekStart,
      shiftId: 'shift-1',
      localDate: addWeeks(weekStart, 1),
    };

    render(<HoursScreen />);

    expect(lastNanny().openAddHoursSignal ?? null).toBeNull();
    expect(lastNanny().weekStartISO).toBe(weekStart);
    expect(mockSetParams).toHaveBeenCalledWith(
      expect.objectContaining({ shiftId: undefined, localDate: undefined })
    );
  });

  it('waits for the deep-linked household before consuming', () => {
    const weekStart = addWeeks(currentWeek(), -1);
    mockActiveHouseholdId = OTHER_HOUSEHOLD_ID;
    mockParams = {
      householdId: HOUSEHOLD_ID,
      weekStart,
      shiftId: 'shift-1',
    };

    const { rerender } = render(<HoursScreen />);

    expect(lastNanny().openAddHoursSignal ?? null).toBeNull();
    expect(mockSetParams).not.toHaveBeenCalled();

    mockActiveHouseholdId = HOUSEHOLD_ID;
    rerender(<HoursScreen />);

    expect(lastNanny().openAddHoursSignal).toEqual({
      shiftId: 'shift-1',
      weekStart,
      nonce: 1,
    });
    expect(mockSetParams).toHaveBeenCalled();
  });

  it('bumps the nonce on a second push for the same shift', () => {
    const weekStart = addWeeks(currentWeek(), -1);
    mockParams = { weekStart, shiftId: 'shift-1' };
    const { rerender } = render(<HoursScreen />);
    expect((lastNanny().openAddHoursSignal as { nonce: number }).nonce).toBe(1);

    mockParams = {};
    rerender(<HoursScreen />);
    mockParams = { weekStart, shiftId: 'shift-1' };
    rerender(<HoursScreen />);

    expect(lastNanny().openAddHoursSignal).toEqual({
      shiftId: 'shift-1',
      weekStart,
      nonce: 2,
    });
  });

  it('never passes the signal to ParentWeekView', () => {
    mockRole = 'parent';
    mockParams = { weekStart: addWeeks(currentWeek(), -1), shiftId: 'shift-1' };

    render(<HoursScreen />);

    expect(parentProps.length).toBeGreaterThan(0);
    expect('openAddHoursSignal' in (parentProps.at(-1) as Captured)).toBe(
      false
    );
    expect(nannyProps).toHaveLength(0);
  });
});

describe('HoursScreen — nowMs refresh on focus', () => {
  it('advances the nowMs handed to the week view when the tab regains focus', () => {
    const realNow = Date.now;
    let clock = 1_800_000_000_000;
    Date.now = () => clock;
    try {
      render(<HoursScreen />);
      const first = lastNanny().nowMs as number;
      expect(first).toBe(clock);

      clock += 3 * 60 * 60 * 1000;
      act(() => {
        for (const cb of [...focusCallbacks]) cb();
      });

      expect(lastNanny().nowMs).toBe(clock);
    } finally {
      Date.now = realNow;
    }
  });
});
