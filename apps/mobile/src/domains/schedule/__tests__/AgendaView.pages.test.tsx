/**
 * @module domains/schedule/__tests__/AgendaView.pages.test
 *
 * Direction C (D-S2/D-S4): the Agenda shows ONE week, paged by the screen's
 * arrows. Its header rides as the list header (`schedule-agenda-now`), a
 * "Show the next week" footer pages forward, "Today" scrolls to today's day,
 * consecutive identical plain days fold into one row that expands on tap,
 * and consecutive empty days fold into one line.
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test';
import type { Shift } from '@steadily-nanny/shared-types/schemas/shift.schema';
import { fireEvent, render } from '@testing-library/react-native';
import { Text } from 'react-native';
import { localDateInZone } from '@/src/lib/localDate';

const HOUSEHOLD_ID = '11111111-1111-4111-8111-111111111111';
const TZ = 'America/New_York';
const ANCHOR = '2026-08-03';

function weekDates(start: string): string[] {
  const [y, m, d] = start.split('-').map(Number);
  return Array.from({ length: 7 }, (_, i) =>
    new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + i))
      .toISOString()
      .slice(0, 10)
  );
}

beforeAll(() => {
  mock.module('expo-router', () => ({
    useRouter: () => ({ push: () => {} }),
    router: { push: () => {}, replace: () => {}, back: () => {} },
  }));
  mock.module('@/src/hooks/queries/useHouseholdMembers', () => ({
    useHouseholdMembers: () => ({ data: [] }),
  }));
  mock.module('@/src/hooks/queries/useChildren', () => ({
    useChildren: () => ({ data: [], isLoading: false }),
  }));
  mock.module('@/src/domains/schedule/hooks/useHouseholdCarers', () => ({
    useHouseholdCarers: () => ({ data: [] }),
  }));
  mock.module('@/src/hooks/mutations/useCreateParentCover', () => ({
    useCreateParentCover: () => ({
      mutateAsync: async () => {},
      isPending: false,
    }),
  }));
  mock.module('@/src/hooks/mutations/useRemoveParentCover', () => ({
    useRemoveParentCover: () => ({
      mutateAsync: async () => {},
      isPending: false,
    }),
  }));
  mock.module('@/src/hooks/queries/useCanWriteHousehold', () => ({
    useCanWriteHousehold: () => ({
      canWrite: true,
      isPastMember: false,
      isLoading: false,
    }),
  }));
});

let AgendaView: typeof import('../components/AgendaView').AgendaView;

beforeAll(async () => {
  AgendaView = (await import('../components/AgendaView')).AgendaView;
});

function makeShift(id: string, localDate: string): Shift {
  return {
    id,
    household_id: HOUSEHOLD_ID,
    carer_id: null,
    starts_at: `${localDate}T13:00:00.000Z`,
    ends_at: `${localDate}T21:00:00.000Z`,
    timezone: TZ,
    local_date: localDate,
    kind: 'recurring',
    status: 'confirmed',
    source_pattern_id: null,
    origin: 'system_generated',
    is_short_notice: false,
    note: null,
    reason: null,
    cancelled_at: null,
    cancelled_by: null,
    cancellation_paid: false,
    cancellation_message: null,
    ical_uid: `${id}@steadily`,
    sequence: 0,
    created_by: null,
    created_at: '2026-08-01T00:00:00.000Z',
    updated_at: '2026-08-01T00:00:00.000Z',
    shift_children: [],
  } as Shift;
}

function renderWeek(
  shifts: Shift[],
  extra: Partial<Parameters<typeof AgendaView>[0]> = {}
) {
  return render(
    <AgendaView
      shifts={shifts}
      householdId={HOUSEHOLD_ID}
      displayTimeZone={TZ}
      householdTimeZone={TZ}
      weekDates={weekDates(ANCHOR)}
      listHeader={<Text testID="hero">hero</Text>}
      {...extra}
    />
  );
}

type ListProps = {
  data: { key: string; type: string }[];
  initialScrollIndex?: number;
  onStartReached?: () => void;
  onEndReached?: () => void;
};
function listProps(utils: ReturnType<typeof render>): ListProps {
  return utils.UNSAFE_root.findAll(
    node => Array.isArray(node.props.data) && 'getItemType' in node.props
  )[0]?.props as ListProps;
}

describe('AgendaView: one paged week', () => {
  it('the screen header rides as the list header, wrapped as schedule-agenda-now', () => {
    const utils = renderWeek([makeShift('s1', '2026-08-04')]);
    expect(utils.getByTestId('schedule-agenda-now')).toBeTruthy();
    expect(utils.getByTestId('hero')).toBeTruthy();
    // No continuous paging: nothing loads on reaching either end.
    expect(listProps(utils).onStartReached).toBeUndefined();
    expect(listProps(utils).onEndReached).toBeUndefined();
  });

  it('offers the next week at the foot of the list when the screen can page', () => {
    const onShowNextWeek = mock();
    const utils = renderWeek([makeShift('s1', '2026-08-04')], {
      onShowNextWeek,
    });
    fireEvent.press(utils.getByTestId('schedule-agenda-load-later'));
    expect(onShowNextWeek).toHaveBeenCalledTimes(1);
  });

  it('no footer at the range cap', () => {
    const utils = renderWeek([makeShift('s1', '2026-08-04')]);
    expect(utils.queryByTestId('schedule-agenda-load-later')).toBeNull();
  });

  it('"Today" (nowRequest) scrolls to today\'s day header, animated', () => {
    const today = localDateInZone(TZ);
    const scrollToIndex = mock();
    const listRef = { current: { scrollToIndex } } as never;
    const view = (nowRequest: number) => (
      <AgendaView
        shifts={[makeShift('s-today', today)]}
        householdId={HOUSEHOLD_ID}
        displayTimeZone={TZ}
        householdTimeZone={TZ}
        weekDates={[today]}
        listRef={listRef}
        nowRequest={nowRequest}
      />
    );
    const utils = render(view(0));
    expect(scrollToIndex).not.toHaveBeenCalled();
    utils.rerender(view(1));
    const index = listProps(utils).data.findIndex(
      item => item.key === `header-${today}`
    );
    expect(index).toBeGreaterThanOrEqual(0);
    expect(scrollToIndex).toHaveBeenCalledWith({ index, animated: true });
  });

  it('a deep-link focus jumps to its gap once', () => {
    const window = {
      childId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      commitmentId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      startsAt: '2026-08-04T13:00:00.000Z',
      endsAt: '2026-08-04T17:00:00.000Z',
      cause: 'nothingScheduled' as const,
    };
    const key = `${window.childId}|${window.commitmentId}|${window.startsAt}|${window.endsAt}`;
    const scrollToIndex = mock();
    const listRef = { current: { scrollToIndex } } as never;
    const view = (shifts: Shift[]) => (
      <AgendaView
        shifts={shifts}
        householdId={HOUSEHOLD_ID}
        displayTimeZone={TZ}
        householdTimeZone={TZ}
        weekDates={weekDates(ANCHOR)}
        uncoveredByDay={{ '2026-08-04': [window] }}
        focusUncoveredKey={key}
        listRef={listRef}
      />
    );
    const utils = render(view([]));
    expect(scrollToIndex).toHaveBeenCalledTimes(1);
    utils.rerender(view([makeShift('late', '2026-08-06')]));
    expect(scrollToIndex).toHaveBeenCalledTimes(1);
    expect(
      utils.getByTestId(`schedule-uncovered-${key}`).props.style
    ).toBeTruthy();
  });
});

describe('AgendaView: Direction C day folds', () => {
  it('three identical plain days fold into one row; a tap opens them back into per-day rows', () => {
    const shifts = ['2026-08-03', '2026-08-04', '2026-08-05'].map(d =>
      makeShift(`s-${d}`, d)
    );
    const utils = renderWeek(shifts);
    const row = utils.getByTestId('schedule-day-group-row-2026-08-03');
    expect(utils.getByTestId('schedule-day-group-2026-08-03')).toBeTruthy();
    // The folded days have no per-day rows until opened.
    expect(utils.queryByTestId('schedule-shift-s-2026-08-04')).toBeNull();
    expect(utils.getByText('agenda.groupDays')).toBeTruthy();

    fireEvent.press(row);
    expect(utils.queryByTestId('schedule-day-group-row-2026-08-03')).toBeNull();
    for (const d of ['2026-08-03', '2026-08-04', '2026-08-05']) {
      expect(utils.getByTestId(`schedule-shift-s-${d}`)).toBeTruthy();
      expect(utils.getByTestId(`schedule-day-${d}`)).toBeTruthy();
    }
  });

  it('a day with its own pill (short notice) never folds', () => {
    const shifts = [
      makeShift('a', '2026-08-03'),
      { ...makeShift('b', '2026-08-04'), is_short_notice: true },
      makeShift('c', '2026-08-05'),
    ];
    const utils = renderWeek(shifts);
    expect(utils.queryByTestId('schedule-day-group-row-2026-08-03')).toBeNull();
    for (const id of ['a', 'b', 'c']) {
      expect(utils.getByTestId(`schedule-shift-${id}`)).toBeTruthy();
    }
  });

  it('different times, or a pending (asked) day, never fold', () => {
    const shifts = [
      makeShift('a', '2026-08-03'),
      {
        ...makeShift('b', '2026-08-04'),
        ends_at: '2026-08-04T22:00:00.000Z',
      },
      { ...makeShift('c', '2026-08-05'), status: 'pending' as const },
      { ...makeShift('d', '2026-08-06'), status: 'pending' as const },
    ];
    const utils = renderWeek(shifts);
    expect(listProps(utils).data.some(item => item.type === 'group')).toBe(
      false
    );
  });

  it('today never folds, even when it matches its neighbours', () => {
    const today = localDateInZone(TZ);
    const [y, m, d] = today.split('-').map(Number);
    const next = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + 1))
      .toISOString()
      .slice(0, 10);
    const utils = render(
      <AgendaView
        shifts={[makeShift('t', today), makeShift('n', next)]}
        householdId={HOUSEHOLD_ID}
        displayTimeZone={TZ}
        householdTimeZone={TZ}
        weekDates={[today, next]}
      />
    );
    expect(utils.getByTestId('schedule-shift-t')).toBeTruthy();
    expect(utils.getByTestId('schedule-shift-n')).toBeTruthy();
  });

  it('consecutive empty days fold into one line with the screen-chosen label', () => {
    const utils = renderWeek([makeShift('s1', '2026-08-05')], {
      emptyDaysLabel: 'No care planned',
    });
    // Mon 3 + Tue 4 → one line; Thu 6 … Sun 9 → one line.
    expect(utils.getByTestId('schedule-empty-days-2026-08-03')).toBeTruthy();
    expect(utils.getByTestId('schedule-empty-days-2026-08-06')).toBeTruthy();
    expect(utils.queryByTestId('schedule-day-2026-08-04')).toBeNull();
    expect(utils.getAllByText('No care planned')).toHaveLength(2);
  });

  it('without a screen label, an empty run says only "No shifts" — never a care claim', () => {
    const utils = renderWeek([makeShift('s1', '2026-08-05')]);
    expect(utils.getAllByText('agenda.noShifts').length).toBeGreaterThan(0);
  });
});
