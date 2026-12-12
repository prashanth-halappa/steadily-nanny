/**
 * @module domains/timesheet/__tests__/NannyWeekView.addHours.test
 *
 * Forgotten clock-in recovery on her Hours week (WS-MOBILE Task 8): the
 * "not logged yet" lines, the standing "Add hours you worked" action, the
 * pre-submit week note, the paid-week ask route into the week thread, the
 * missed-hours push's deep link, and the added-by forks of the D79 paid
 * copy. Nothing here may state something false — so every claim is also
 * tested against a loading or failed read.
 *
 * `MissedHoursSheet` is stubbed: its own behaviour is
 * `domains/today/__tests__/MissedHoursSheet.test.tsx`'s. This file asserts
 * what the week view HANDS it, and what the view does with its callbacks.
 */
import { beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import * as expenseSchemaModule from '@steadily-nanny/shared-types/schemas/expense.schema';
import * as timesheetSchemaModule from '@steadily-nanny/shared-types/schemas/timesheet.schema';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import type React from 'react';
import { useAuthStore } from '@/src/store/auth';
import type { OpenAddHoursSignal } from '../components/NannyWeekView';
import { positionOf, testIDOrder } from './statementOrder';

mock.module('@/src/components/ui/loading-indicator', () => {
  const R = require('react');
  return {
    LoadingIndicator: (props?: { testID?: string }) =>
      R.createElement('View', {
        testID: props?.testID ?? 'loading-indicator-container',
      }),
  };
});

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

let sheetProps: Record<string, any> | null = null;
mock.module('@/src/domains/today/components/MissedHoursSheet', () => {
  const R = require('react');
  return {
    MissedHoursSheet: (props: Record<string, unknown>) => {
      sheetProps = props;
      return R.createElement('View', { testID: 'today-missed-hours-sheet' });
    },
  };
});

mock.module('@rn-primitives/alert-dialog', () => {
  const pass = ({ children }: { children?: React.ReactNode }) => children;
  return {
    Root: pass,
    Trigger: pass,
    Portal: pass,
    Overlay: () => null,
    Content: () => null,
    Title: pass,
    Description: pass,
    Cancel: pass,
    Action: pass,
    useRootContext: () => ({ open: false, setOpen: () => {} }),
  };
});

mock.module('@/src/domains/expenses/components/ExpenseDateField', () => {
  const R = require('react');
  return { ExpenseDateField: () => R.createElement('View', {}) };
});

mock.module('expo-router', () => ({
  router: { push: mock(), replace: mock(), back: mock(), navigate: mock() },
  useRouter: () => ({ push: mock(), back: mock(), replace: mock() }),
}));

mock.module('../utils/weekExport', () => ({
  ExportUnavailableError: class extends Error {},
  weekExportFileName: () => 'week.csv',
  shareCsv: mock(() => Promise.resolve()),
  sharePdfFromHtml: mock(() => Promise.resolve()),
}));

const CARER_ID = 'carer-amara';
const PARENT_ID = 'parent-1';
const HOUSEHOLD_ID = 'household-1';
const WEEK_START = '2026-08-03';
const TIMESHEET_ID = 'ts-1';
const now = '2026-08-01T00:00:00.000Z';
// The whole week is behind her.
const NOW_MS = Date.parse('2026-08-12T12:00:00.000Z');

function makeEntry(overrides: Record<string, unknown> = {}) {
  return {
    id: 'entry-1',
    household_id: HOUSEHOLD_ID,
    carer_id: CARER_ID,
    carer_display_name: 'Amara',
    shift_id: null,
    clock_in_at: '2026-08-03T08:00:00.000Z',
    clock_out_at: '2026-08-03T16:00:00.000Z',
    break_minutes: 0,
    scheduled_minutes: 480,
    kind: 'worked',
    note: null,
    clock_in_location_ok: null,
    clock_out_location_ok: null,
    status: 'submitted',
    local_date: '2026-08-03',
    timezone: 'UTC',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeShift(overrides: Record<string, unknown> = {}) {
  return {
    id: 'shift-1',
    household_id: HOUSEHOLD_ID,
    carer_id: CARER_ID,
    starts_at: '2026-08-05T08:00:00.000Z',
    ends_at: '2026-08-05T16:00:00.000Z',
    timezone: 'UTC',
    local_date: '2026-08-05',
    kind: 'recurring',
    status: 'confirmed',
    ...overrides,
  };
}

const okEarnings = {
  status: 'ok' as const,
  week_start: WEEK_START,
  currency: 'GBP',
  lines: [],
  gross_minor: 23612,
  reimbursements_minor: 0,
  worked_minutes: 2460,
  payable_minutes: 2460,
  guaranteed_minutes_per_week: null,
};

function makeTimesheetWeek(overrides: Record<string, unknown> = {}) {
  return {
    id: TIMESHEET_ID,
    household_id: HOUSEHOLD_ID,
    carer_id: CARER_ID,
    carer_display_name: 'Amara',
    week_start: WEEK_START,
    total_minutes: 2460,
    status: 'submitted',
    approved_by: null,
    approved_at: null,
    query_note: null,
    created_at: now,
    updated_at: now,
    earnings: okEarnings,
    ...overrides,
  };
}

const APPROVED = {
  status: 'approved',
  approved_by: PARENT_ID,
  approved_at: '2026-08-10T09:00:00.000Z',
};

function makePayment() {
  return {
    id: 'pay-1',
    timesheet_id: TIMESHEET_ID,
    household_id: HOUSEHOLD_ID,
    carer_id: CARER_ID,
    amount_minor: 23612,
    currency: 'GBP',
    paid_at: '2026-08-11',
    method_note: null,
    recorded_by: PARENT_ID,
    created_at: '2026-08-11T09:30:00.000Z',
  };
}

const never = () => new Promise<never>(() => {});

const listEntriesMock = mock((): Promise<unknown[]> => Promise.resolve([]));
const getWeekMock = mock((): Promise<unknown[]> => Promise.resolve([]));
const listShiftsMock = mock((): Promise<unknown[]> => Promise.resolve([]));
const listPaymentsMock = mock((): Promise<unknown[]> => Promise.resolve([]));
const addThreadMessageMock = mock((_id: string, _body: unknown) =>
  Promise.resolve({ messages: [] })
);

mock.module('@/src/api/endpoints/payments', () => ({
  paymentApi: { list: listPaymentsMock, create: mock() },
}));
mock.module('@/src/api/endpoints/shifts', () => ({
  shiftApi: { range: listShiftsMock, getById: mock() },
}));
mock.module('@/src/api/endpoints/reimbursementSettlements', () => ({
  reimbursementSettlementApi: {
    listForWeek: mock(() => Promise.resolve([])),
    create: mock(),
  },
}));
mock.module('@/src/api/endpoints/expenses', () => ({
  ...expenseSchemaModule,
  expenseApi: {
    listForWeek: mock(() => Promise.resolve([])),
    listPending: mock(() => Promise.resolve([])),
    create: mock(),
    update: mock(),
    withdraw: mock(),
    review: mock(),
  },
}));
mock.module('@/src/api/endpoints/timeEntries', () => ({
  ...timesheetSchemaModule,
  timeEntryApi: { listForWeek: listEntriesMock },
}));
mock.module('@/src/api/endpoints/timesheets', () => ({
  ...timesheetSchemaModule,
  timesheetApi: {
    list: mock(() => Promise.resolve([])),
    getById: mock(),
    getWeek: getWeekMock,
    getThread: mock(() => Promise.resolve({ messages: [] })),
    addThreadMessage: addThreadMessageMock,
  },
}));
mock.module('@/src/api/endpoints/payArrangements', () => ({
  payArrangementApi: {
    getCurrent: mock(() => Promise.resolve(null)),
    listHistory: mock(() => Promise.resolve([])),
  },
}));
mock.module('@/src/api/endpoints/household', () => ({
  householdApi: {
    list: mock(() =>
      Promise.resolve([
        {
          id: HOUSEHOLD_ID,
          name: 'The Smiths',
          timezone: 'UTC',
          currency: 'GBP',
          created_at: now,
          updated_at: now,
        },
      ])
    ),
    listPast: mock(() => Promise.resolve([])),
    listMembers: mock(() => Promise.resolve([])),
  },
}));
mock.module('@/src/api/endpoints/user', () => ({
  userApi: {
    listMemberships: mock(() =>
      Promise.resolve([
        {
          id: 'membership-1',
          household_id: HOUSEHOLD_ID,
          user_id: CARER_ID,
          role: 'nanny',
          status: 'active',
        },
      ])
    ),
  },
}));

let NannyWeekView: typeof import('../components/NannyWeekView').NannyWeekView;
let getWeekDates: typeof import('../utils/week').getWeekDates;

beforeAll(async () => {
  NannyWeekView = (await import('../components/NannyWeekView')).NannyWeekView;
  getWeekDates = (await import('../utils/week')).getWeekDates;
});

interface ViewOptions {
  weekStart?: string;
  nowMs?: number;
  timeZone?: string;
  readOnly?: boolean;
  signal?: OpenAddHoursSignal | null;
}

function renderView(initial: ViewOptions = {}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const tree = (o: ViewOptions) => {
    const weekStart = o.weekStart ?? WEEK_START;
    const weekDates = getWeekDates(weekStart);
    return (
      <QueryClientProvider client={queryClient}>
        <NannyWeekView
          householdId={HOUSEHOLD_ID}
          weekStartISO={weekStart}
          weekDates={weekDates}
          weekRangeLabel="Aug 3 – 9"
          nowMs={o.nowMs ?? NOW_MS}
          timeZone={o.timeZone ?? 'UTC'}
          onPreviousWeek={() => {}}
          onNextWeek={() => {}}
          isNextWeekDisabled={false}
          isPreviousWeekDisabled={false}
          readOnly={o.readOnly ?? false}
          openAddHoursSignal={o.signal ?? null}
        />
      </QueryClientProvider>
    );
  };
  const view = render(tree(initial));
  return {
    ...view,
    rerenderWith: (o: ViewOptions) => view.rerender(tree({ ...initial, ...o })),
  };
}

beforeEach(() => {
  sheetProps = null;
  listEntriesMock.mockReset();
  getWeekMock.mockReset();
  listShiftsMock.mockReset();
  listPaymentsMock.mockReset();
  addThreadMessageMock.mockClear();
  listEntriesMock.mockImplementation(() => Promise.resolve([makeEntry()]));
  getWeekMock.mockImplementation(() => Promise.resolve([makeTimesheetWeek()]));
  listShiftsMock.mockImplementation(() => Promise.resolve([makeShift()]));
  listPaymentsMock.mockImplementation(() => Promise.resolve([]));
  useAuthStore.setState({
    session: { user: { id: CARER_ID } } as unknown as never,
    user: { id: CARER_ID } as unknown as never,
    isInitialized: true,
  } as never);
});

// Lets every query settle before asserting an ABSENCE — otherwise "nothing
// rendered" passes for free while the reads are still in flight.
async function settle(view: ReturnType<typeof renderView>) {
  await waitFor(() =>
    expect(view.getByTestId('hours-week-total')).toBeTruthy()
  );
  await waitFor(() => expect(listShiftsMock).toHaveBeenCalled());
  await act(async () => {
    await new Promise(r => setTimeout(r, 20));
  });
}

describe('NannyWeekView — "not logged yet" lines', () => {
  it('shows hours-unlogged-shift-<id> for an ended shift on an empty past day', async () => {
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-unlogged-shift-shift-1')).toBeTruthy()
    );
    expect(view.getByTestId('hours-day-2026-08-05')).toBeTruthy();
  });

  it('shows no unlogged line while shifts are loading', async () => {
    listShiftsMock.mockImplementation(never);
    const view = renderView();
    await settle(view);
    expect(view.queryByTestId('hours-unlogged-shift-shift-1')).toBeNull();
    expect(view.queryByTestId('hours-day-2026-08-05')).toBeNull();
  });

  it('shows no unlogged line when shifts error', async () => {
    listShiftsMock.mockImplementation(() => Promise.reject(new Error('down')));
    const view = renderView();
    await settle(view);
    expect(view.queryByTestId('hours-unlogged-shift-shift-1')).toBeNull();
    expect(view.queryByTestId('hours-day-2026-08-05')).toBeNull();
  });

  it('shows no unlogged line or hours-add-hours when readOnly', async () => {
    const view = renderView({ readOnly: true });
    await settle(view);
    expect(view.queryByTestId('hours-unlogged-shift-shift-1')).toBeNull();
    expect(view.queryByTestId('hours-add-hours')).toBeNull();
  });

  it("tapping an unlogged line opens the sheet prefilled with the shift's date and household-zone times", async () => {
    listShiftsMock.mockImplementation(() =>
      Promise.resolve([
        makeShift({
          starts_at: '2026-08-05T12:00:00.000Z',
          ends_at: '2026-08-05T20:00:00.000Z',
          timezone: 'America/New_York',
        }),
      ])
    );
    const view = renderView({ timeZone: 'America/New_York' });
    await waitFor(() =>
      expect(view.getByTestId('hours-unlogged-shift-shift-1')).toBeTruthy()
    );
    expect(view.queryByTestId('today-missed-hours-sheet')).toBeNull();
    fireEvent.press(view.getByTestId('hours-unlogged-shift-shift-1'));

    expect(view.getByTestId('today-missed-hours-sheet')).toBeTruthy();
    expect(sheetProps).toMatchObject({
      householdId: HOUSEHOLD_ID,
      timeZone: 'America/New_York',
      initialDate: '2026-08-05',
      initialStart: '08:00',
      initialEnd: '16:00',
      shiftId: 'shift-1',
      minimumDate: WEEK_START,
      maximumDate: '2026-08-09',
    });
  });

  it('dismissing the sheet unmounts it', async () => {
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-unlogged-shift-shift-1')).toBeTruthy()
    );
    fireEvent.press(view.getByTestId('hours-unlogged-shift-shift-1'));
    act(() => sheetProps?.onDismiss());
    expect(view.queryByTestId('today-missed-hours-sheet')).toBeNull();
  });
});

describe('NannyWeekView — the standing "Add hours you worked" action', () => {
  it('opens the sheet with defaultAddHoursDraft and no shiftId', async () => {
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-add-hours')).toBeTruthy()
    );
    fireEvent.press(view.getByTestId('hours-add-hours'));

    expect(view.getByTestId('today-missed-hours-sheet')).toBeTruthy();
    // A past week: its last day, 09:00–17:00.
    expect(sheetProps).toMatchObject({
      initialDate: '2026-08-09',
      initialStart: '09:00',
      initialEnd: '17:00',
      minimumDate: WEEK_START,
      maximumDate: '2026-08-09',
    });
    expect(sheetProps?.shiftId).toBeUndefined();
  });

  it('is hidden on a wholly future week', async () => {
    const view = renderView({ weekStart: '2026-08-17' });
    await settle(view);
    expect(view.queryByTestId('hours-add-hours')).toBeNull();
  });

  it('sits directly under the day rows, before the expenses card', async () => {
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-add-hours')).toBeTruthy()
    );
    const order = testIDOrder(view.toJSON());
    const action = positionOf(order, 'hours-add-hours');
    const lastDay = Math.max(
      ...order
        .map((id, i) => (/^hours-day-\d{4}-\d{2}-\d{2}$/.test(id) ? i : -1))
        .filter(i => i >= 0)
    );
    expect(lastDay).toBeGreaterThan(-1);
    expect(action).toBeGreaterThan(lastDay);
    expect(action).toBeLessThan(positionOf(order, 'expenses-add'));
  });
});

describe('NannyWeekView — provenance', () => {
  it('passes viewerUserId to the day rows', async () => {
    listEntriesMock.mockImplementation(() =>
      Promise.resolve([
        makeEntry({ added_by_role: 'carer', added_by_user_id: CARER_ID }),
        makeEntry({
          id: 'entry-2',
          clock_in_at: '2026-08-04T08:00:00.000Z',
          clock_out_at: '2026-08-04T16:00:00.000Z',
          local_date: '2026-08-04',
          added_by_role: 'parent',
          added_by_user_id: CARER_ID,
          added_by_display_name: 'Amara',
        }),
      ])
    );
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-entry-added-entry-1')).toBeTruthy()
    );
    expect(view.getByTestId('hours-entry-added-entry-1').props.children).toBe(
      'addedLaterMarker'
    );
    // Only resolvable to "you" when the viewer's id reached the row.
    expect(view.getByTestId('hours-entry-added-entry-2').props.children).toBe(
      'addedByYouMarker'
    );
  });
});

describe('NannyWeekView — the pre-submit week note', () => {
  async function openFromLine(view: ReturnType<typeof renderView>) {
    await waitFor(() =>
      expect(view.getByTestId('hours-unlogged-shift-shift-1')).toBeTruthy()
    );
    fireEvent.press(view.getByTestId('hours-unlogged-shift-shift-1'));
  }

  it('shows weekNoteApprovedNanny on an approved week with no payments', async () => {
    getWeekMock.mockImplementation(() =>
      Promise.resolve([makeTimesheetWeek(APPROVED)])
    );
    const view = renderView();
    await waitFor(() => expect(listPaymentsMock).toHaveBeenCalled());
    await openFromLine(view);
    await waitFor(() =>
      expect(sheetProps?.weekNote).toBe('missedHours.weekNoteApprovedNanny')
    );
    expect(sheetProps?.familyName).toBe('The Smiths');
  });

  it('no week note while payments load', async () => {
    getWeekMock.mockImplementation(() =>
      Promise.resolve([makeTimesheetWeek(APPROVED)])
    );
    listPaymentsMock.mockImplementation(never);
    const view = renderView();
    await waitFor(() => expect(listPaymentsMock).toHaveBeenCalled());
    await openFromLine(view);
    expect(sheetProps?.weekNote ?? null).toBeNull();
  });

  it('no week note when payments error', async () => {
    getWeekMock.mockImplementation(() =>
      Promise.resolve([makeTimesheetWeek(APPROVED)])
    );
    listPaymentsMock.mockImplementation(() =>
      Promise.reject(new Error('down'))
    );
    const view = renderView();
    await waitFor(() => expect(listPaymentsMock).toHaveBeenCalled());
    await openFromLine(view);
    await act(async () => {
      await new Promise(r => setTimeout(r, 20));
    });
    expect(sheetProps?.weekNote ?? null).toBeNull();
  });

  it('no week note on a paid week, nor on a submitted one', async () => {
    getWeekMock.mockImplementation(() =>
      Promise.resolve([makeTimesheetWeek(APPROVED)])
    );
    listPaymentsMock.mockImplementation(() => Promise.resolve([makePayment()]));
    const paid = renderView();
    await waitFor(() => expect(listPaymentsMock).toHaveBeenCalled());
    await openFromLine(paid);
    await act(async () => {
      await new Promise(r => setTimeout(r, 20));
    });
    expect(sheetProps?.weekNote ?? null).toBeNull();
    paid.unmount();

    getWeekMock.mockImplementation(() =>
      Promise.resolve([makeTimesheetWeek()])
    );
    const submitted = renderView();
    await openFromLine(submitted);
    expect(sheetProps?.weekNote ?? null).toBeNull();
  });
});

describe('NannyWeekView — the paid-week ask route', () => {
  it('closes the add sheet, then opens hours-flag-sheet with the askToAddPrefill text plus her note', async () => {
    getWeekMock.mockImplementation(() =>
      Promise.resolve([makeTimesheetWeek(APPROVED)])
    );
    listPaymentsMock.mockImplementation(() => Promise.resolve([makePayment()]));
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-unlogged-shift-shift-1')).toBeTruthy()
    );
    fireEvent.press(view.getByTestId('hours-unlogged-shift-shift-1'));
    expect(sheetProps?.familyName).toBe('The Smiths');

    act(() =>
      sheetProps?.onAskFamily({
        date: '2026-08-05',
        start: '08:00',
        end: '16:00',
        note: 'We were at the park.',
      })
    );

    // HIDDEN, never unmounted, while the composer presents: unmounting a
    // presented iOS Modal in the tick another one opens strands the second
    // as an empty, touch-blocking window (GOLDEN-FIXES #1's family).
    expect(view.getByTestId('today-missed-hours-sheet')).toBeTruthy();
    expect(sheetProps?.visible).toBe(false);
    expect(view.getByTestId('hours-flag-sheet')).toBeTruthy();
    expect(view.getByText('thread.askToAddTitle')).toBeTruthy();
    expect(view.getByTestId('hours-query-note-input').props.value).toBe(
      'thread.askToAddPrefill We were at the park.'
    );

    fireEvent.press(view.getByTestId('hours-query-submit'));
    await waitFor(() => expect(addThreadMessageMock).toHaveBeenCalledTimes(1));
    expect(addThreadMessageMock.mock.calls[0]).toEqual([
      TIMESHEET_ID,
      { message: 'thread.askToAddPrefill We were at the park.' },
    ]);
    // The composer has gone: now the hidden add sheet is unmounted too.
    await waitFor(() =>
      expect(view.queryByTestId('today-missed-hours-sheet')).toBeNull()
    );
  });

  it('prefills the prefill alone when she wrote no note', async () => {
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-unlogged-shift-shift-1')).toBeTruthy()
    );
    fireEvent.press(view.getByTestId('hours-unlogged-shift-shift-1'));
    act(() =>
      sheetProps?.onAskFamily({
        date: '2026-08-05',
        start: '08:00',
        end: '16:00',
        note: '',
      })
    );
    expect(view.getByTestId('hours-query-note-input').props.value).toBe(
      'thread.askToAddPrefill'
    );
  });
});

describe('NannyWeekView — the missed-hours deep link', () => {
  const signal = (nonce: number, overrides = {}): OpenAddHoursSignal => ({
    shiftId: 'shift-1',
    weekStart: WEEK_START,
    nonce,
    ...overrides,
  });

  it('opens the sheet once per nonce for an unlogged shift, prefilled from it', async () => {
    const view = renderView({ signal: signal(1) });
    await waitFor(() =>
      expect(view.getByTestId('today-missed-hours-sheet')).toBeTruthy()
    );
    expect(sheetProps).toMatchObject({
      initialDate: '2026-08-05',
      initialStart: '08:00',
      initialEnd: '16:00',
      shiftId: 'shift-1',
    });

    act(() => sheetProps?.onDismiss());
    view.rerenderWith({ signal: signal(1) });
    await act(async () => {
      await new Promise(r => setTimeout(r, 20));
    });
    expect(view.queryByTestId('today-missed-hours-sheet')).toBeNull();

    view.rerenderWith({ signal: signal(2) });
    await waitFor(() =>
      expect(view.getByTestId('today-missed-hours-sheet')).toBeTruthy()
    );
  });

  it('opens for a shift whose end is after the nowMs prop (the server decided)', async () => {
    const view = renderView({
      nowMs: Date.parse('2026-08-05T10:00:00.000Z'),
      signal: signal(1),
    });
    await waitFor(() =>
      expect(view.getByTestId('today-missed-hours-sheet')).toBeTruthy()
    );
    expect(sheetProps?.shiftId).toBe('shift-1');
  });

  it('does not open for a logged shift', async () => {
    listEntriesMock.mockImplementation(() =>
      Promise.resolve([
        makeEntry({
          clock_in_at: '2026-08-05T08:05:00.000Z',
          clock_out_at: '2026-08-05T16:00:00.000Z',
          local_date: '2026-08-05',
        }),
      ])
    );
    const view = renderView({ signal: signal(1) });
    await settle(view);
    expect(view.queryByTestId('today-missed-hours-sheet')).toBeNull();
  });

  it('does not open on a paid approved week', async () => {
    getWeekMock.mockImplementation(() =>
      Promise.resolve([makeTimesheetWeek(APPROVED)])
    );
    listPaymentsMock.mockImplementation(() => Promise.resolve([makePayment()]));
    const view = renderView({ signal: signal(1) });
    await settle(view);
    await waitFor(() => expect(listPaymentsMock).toHaveBeenCalled());
    await act(async () => {
      await new Promise(r => setTimeout(r, 20));
    });
    expect(view.queryByTestId('today-missed-hours-sheet')).toBeNull();
  });

  it('does open on an approved, unpaid week once payments are known', async () => {
    getWeekMock.mockImplementation(() =>
      Promise.resolve([makeTimesheetWeek(APPROVED)])
    );
    const view = renderView({ signal: signal(1) });
    await waitFor(() =>
      expect(view.getByTestId('today-missed-hours-sheet')).toBeTruthy()
    );
  });

  it('does not open for a different week', async () => {
    const view = renderView({ signal: signal(1, { weekStart: '2026-07-27' }) });
    await settle(view);
    expect(view.queryByTestId('today-missed-hours-sheet')).toBeNull();
  });

  it('does not open when readOnly', async () => {
    const view = renderView({ readOnly: true, signal: signal(1) });
    await settle(view);
    expect(view.queryByTestId('today-missed-hours-sheet')).toBeNull();
  });

  it('does not open when shifts error', async () => {
    listShiftsMock.mockImplementation(() => Promise.reject(new Error('down')));
    const view = renderView({ signal: signal(1) });
    await settle(view);
    expect(view.queryByTestId('today-missed-hours-sheet')).toBeNull();
  });
});

// V4 + V19: on the paid shape the roll-up stamps
// `hours_changed_after_payment_at` AFTER the insert, so the parent-added
// entry is created AFTER `approved_at` and BEFORE the flag. Selecting the
// late entries against the flag would find none and never fork.
describe('NannyWeekView — the paid D79 copy names who added the hours', () => {
  const paidWeek = (extra: Record<string, unknown> = {}) =>
    makeTimesheetWeek({
      ...APPROVED,
      hours_changed_after_payment_at: '2026-08-12T09:00:00.000Z',
      ...extra,
    });
  const revisedOk = {
    ...okEarnings,
    gross_minor: 30_612,
    worked_minutes: 2940,
  };
  const parentAdded = makeEntry({
    id: 'entry-2',
    clock_in_at: '2026-08-05T08:00:00.000Z',
    clock_out_at: '2026-08-05T16:00:00.000Z',
    local_date: '2026-08-05',
    created_at: '2026-08-11T10:00:00.000Z',
    added_by_role: 'parent',
    added_by_user_id: PARENT_ID,
    added_by_display_name: 'Jo',
  });

  beforeEach(() => {
    listShiftsMock.mockImplementation(() => Promise.resolve([]));
    listPaymentsMock.mockImplementation(() => Promise.resolve([makePayment()]));
    listEntriesMock.mockImplementation(() =>
      Promise.resolve([makeEntry(), parentAdded])
    );
  });

  it('priced: changedHeadlineNannyAddedBy', async () => {
    getWeekMock.mockImplementation(() =>
      Promise.resolve([paidWeek({ revised_earnings: revisedOk })])
    );
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-week-changed-headline')).toBeTruthy()
    );
    expect(view.getByTestId('hours-week-changed-headline').props.children).toBe(
      'paidWeek.changedHeadlineNannyAddedBy'
    );
  });

  it('unpriced: changedHeadlineNannyUnpricedAddedBy', async () => {
    getWeekMock.mockImplementation(() => Promise.resolve([paidWeek()]));
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-week-changed-headline')).toBeTruthy()
    );
    expect(view.getByTestId('hours-week-changed-headline').props.children).toBe(
      'paidWeek.changedHeadlineNannyUnpricedAddedBy'
    );
  });

  it('her own late entry keeps "You logged…"', async () => {
    listEntriesMock.mockImplementation(() =>
      Promise.resolve([
        makeEntry(),
        { ...parentAdded, added_by_role: 'carer', added_by_user_id: CARER_ID },
      ])
    );
    getWeekMock.mockImplementation(() =>
      Promise.resolve([paidWeek({ revised_earnings: revisedOk })])
    );
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-week-changed-headline')).toBeTruthy()
    );
    expect(view.getByTestId('hours-week-changed-headline').props.children).toBe(
      'paidWeek.changedHeadlineNanny'
    );
  });

  it('the prefilled flag text uses flagExtraHoursPrefixAddedBy', async () => {
    getWeekMock.mockImplementation(() =>
      Promise.resolve([paidWeek({ revised_earnings: revisedOk })])
    );
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-flag-link')).toBeTruthy()
    );
    await waitFor(() =>
      expect(view.getByTestId('hours-week-changed-headline')).toBeTruthy()
    );
    fireEvent.press(view.getByTestId('hours-flag-link'));
    fireEvent.changeText(view.getByTestId('hours-query-note-input'), 'Thanks');
    fireEvent.press(view.getByTestId('hours-query-submit'));
    await waitFor(() => expect(addThreadMessageMock).toHaveBeenCalledTimes(1));
    expect(addThreadMessageMock.mock.calls[0]?.[1]).toEqual({
      message: 'thread.flagExtraHoursPrefixAddedByThanks',
    });
  });

  it('her own late entry keeps the flagExtraHoursPrefix flag text', async () => {
    listEntriesMock.mockImplementation(() =>
      Promise.resolve([makeEntry(), { ...parentAdded, added_by_role: 'carer' }])
    );
    getWeekMock.mockImplementation(() =>
      Promise.resolve([paidWeek({ revised_earnings: revisedOk })])
    );
    const view = renderView();
    await waitFor(() =>
      expect(view.getByTestId('hours-week-changed-headline')).toBeTruthy()
    );
    fireEvent.press(view.getByTestId('hours-flag-link'));
    fireEvent.changeText(view.getByTestId('hours-query-note-input'), 'Thanks');
    fireEvent.press(view.getByTestId('hours-query-submit'));
    await waitFor(() => expect(addThreadMessageMock).toHaveBeenCalledTimes(1));
    expect(addThreadMessageMock.mock.calls[0]?.[1]).toEqual({
      message: 'thread.flagExtraHoursPrefixThanks',
    });
  });
});
