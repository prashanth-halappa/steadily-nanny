/**
 * @module domains/today/__tests__/ClockInCard.hero
 *
 * Direction C's nanny clock hero: "On the clock · with {children}", a
 * since/until progress bar when the matched shift has an end, a filled
 * Clock out, and "Your hours are saved as you go" ONLY once the running
 * entry is server-confirmed (D-T15 — an optimistic entry is not saved yet).
 * Discard stays visible (owner decision: not behind a menu).
 *
 * Real card + real QueryClient; only the API leaves are mocked.
 */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { fireEvent, waitFor } from '@testing-library/react-native';
import { useAuthStore } from '@/src/store/auth';
import { renderWithProviders } from '@/src/test-utils';
import { ClockInCard, shiftProgressPercent } from '../components/ClockInCard';

mock.module('@/lib/animations/useReducedMotion', () => ({
  useReducedMotion: mock(() => false),
}));
mock.module('@/lib/useColorScheme', () => ({
  useColorScheme: () => ({
    colorScheme: 'light' as const,
    isDarkColorScheme: false,
    setColorScheme: () => {},
    toggleColorScheme: () => {},
  }),
}));
mock.module('expo-notifications', () => ({
  getAllScheduledNotificationsAsync: mock(async () => []),
  cancelScheduledNotificationAsync: mock(async () => undefined),
  scheduleNotificationAsync: mock(async () => 'id'),
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
}));

const HOUSEHOLD_ID = '11111111-1111-4111-8111-111111111111';
const SHIFT_ID = '44444444-4444-4444-8444-444444444444';
const CHILD_ID = '55555555-5555-4555-8555-555555555555';
const CLOCK_IN_ISO = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
const SHIFT_END_ISO = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();

const RUNNING_ENTRY = {
  id: 'entry-1',
  household_id: HOUSEHOLD_ID,
  shift_id: SHIFT_ID,
  carer_id: 'user-1',
  clock_in_at: CLOCK_IN_ISO,
  status: 'running',
};

const getRunningMock = mock(() => Promise.resolve<unknown>(RUNNING_ENTRY));
const clockInMock = mock(() => new Promise<unknown>(() => {}));

mock.module('@/src/api/endpoints/timeEntries', () => ({
  timeEntryApi: {
    getRunning: getRunningMock,
    clockIn: clockInMock,
    clockOut: mock(),
  },
}));
mock.module('@/src/api/endpoints/shifts', () => ({
  shiftApi: {
    getById: mock(() =>
      Promise.resolve({
        id: SHIFT_ID,
        household_id: HOUSEHOLD_ID,
        starts_at: CLOCK_IN_ISO,
        ends_at: SHIFT_END_ISO,
        status: 'confirmed',
        shift_children: [{ child_id: CHILD_ID }],
      })
    ),
    list: mock(() => Promise.resolve([])),
  },
}));
mock.module('@/src/api/endpoints/children', () => ({
  childrenApi: {
    list: mock(() =>
      Promise.resolve([
        { id: CHILD_ID, household_id: HOUSEHOLD_ID, name: 'Nia Ruiz' },
      ])
    ),
  },
}));

beforeEach(() => {
  getRunningMock.mockImplementation(() => Promise.resolve(RUNNING_ENTRY));
  useAuthStore.setState({
    session: { user: { id: 'user-1' } } as unknown as never,
    isInitialized: true,
  } as never);
});

function renderCard() {
  return renderWithProviders(
    <ClockInCard householdId={HOUSEHOLD_ID} timeZone="UTC" weekStartsOn={1} />
  );
}

describe('ClockInCard — C clock hero', () => {
  it('names the children it is with once the shift is known', async () => {
    const { getByTestId } = renderCard();
    await waitFor(() =>
      expect(String(getByTestId('today-live-caption').props.children)).toBe(
        'onTheClockWith'
      )
    );
  });

  it('draws the since/until bar when the shift has an end', async () => {
    const { getByTestId } = renderCard();
    await waitFor(() =>
      expect(getByTestId('today-live-progress')).toBeTruthy()
    );
    expect(getByTestId('today-live-until')).toBeTruthy();
    // The start row stays the pressable correction affordance.
    expect(getByTestId('today-start-time-row')).toBeTruthy();
  });

  it('says the hours are saved only for a server-confirmed entry', async () => {
    const { getByTestId } = renderCard();
    await waitFor(() => expect(getByTestId('today-live-saved')).toBeTruthy());
  });

  it('fills Clock out and keeps Discard visible on the card', async () => {
    const { getByTestId } = renderCard();
    await waitFor(() => expect(getByTestId('today-clock-out')).toBeTruthy());
    expect(getByTestId('today-clock-out').props.variant).toBe('default');
    await waitFor(() =>
      expect(getByTestId('today-discard-entry')).toBeTruthy()
    );
  });

  it('does not claim the hours are saved for an optimistic entry', async () => {
    getRunningMock.mockImplementation(() => Promise.resolve(null));
    const { getByTestId, queryByTestId } = renderCard();
    await waitFor(() => expect(getByTestId('today-clock-in')).toBeTruthy());
    fireEvent.press(getByTestId('today-clock-in'));
    await waitFor(() => expect(getByTestId('today-clock-out')).toBeTruthy());
    expect(queryByTestId('today-live-saved')).toBeNull();
  });
});

describe('shiftProgressPercent', () => {
  it('is the worked share of clock-in to scheduled end, clamped', () => {
    const start = '2026-12-17T08:00:00.000Z';
    const end = '2026-12-17T16:00:00.000Z';
    expect(
      shiftProgressPercent(start, end, Date.parse('2026-12-17T10:00:00Z'))
    ).toBe(25);
    expect(
      shiftProgressPercent(start, end, Date.parse('2026-12-17T20:00:00Z'))
    ).toBe(100);
    expect(
      shiftProgressPercent(start, end, Date.parse('2026-12-17T07:00:00Z'))
    ).toBe(0);
    expect(shiftProgressPercent(end, start, Date.now())).toBe(100);
  });
});
