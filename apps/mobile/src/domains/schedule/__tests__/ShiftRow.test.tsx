/**
 * @module domains/schedule/__tests__/ShiftRow.test
 *
 * Pattern B (mock rendering, docs/09-TESTING.md §5). The row used to live
 * inside AgendaView; these tests pin the extracted contract — time, status,
 * live dot, parent-cover undo — and the P1 additions: child chips and a
 * carer avatar gated the same way as the carer name.
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test';
import type { Shift } from '@steadily-nanny/shared-types/schemas/shift.schema';
import { fireEvent, render } from '@testing-library/react-native';
import { View } from 'react-native';
import { formatShiftTime } from '@/src/domains/schedule/utils/shiftGrouping';
import { serializeTree } from '@/src/test-utils';

mock.module('expo-router', () => ({
  useRouter: () => ({ push: () => {} }),
  router: { push: () => {}, replace: () => {}, back: () => {} },
}));

const mockMutateAsync = mock(async () => {});

mock.module('@/src/hooks/mutations/useRemoveParentCover', () => ({
  useRemoveParentCover: () => ({
    mutateAsync: mockMutateAsync,
    isPending: false,
  }),
}));

mock.module('@/lib/useColorScheme', () => ({
  useColorScheme: () => ({
    colorScheme: 'light' as const,
    isDarkColorScheme: false,
    setColorScheme: () => {},
    toggleColorScheme: () => {},
  }),
}));

let ShiftRow: typeof import('../components/ShiftRow').ShiftRow;

beforeAll(async () => {
  ShiftRow = (await import('../components/ShiftRow')).ShiftRow;
});

const TZ = 'America/New_York';

const MEMBER_LABELS = {
  you: 'You',
  someone: 'Someone',
  roleFallback: (role: 'owner' | 'parent' | 'nanny' | 'helper') => role,
};

function makeShift(overrides: Partial<Shift> = {}): Shift {
  return {
    id: 'shift-1',
    household_id: '11111111-1111-4111-8111-111111111111',
    carer_id: '22222222-2222-4222-8222-222222222222',
    starts_at: '2026-08-03T13:00:00.000Z',
    ends_at: '2026-08-03T21:00:00.000Z',
    timezone: TZ,
    local_date: '2026-08-03',
    kind: 'recurring',
    status: 'pending',
    source_pattern_id: null,
    origin: 'system_generated',
    is_short_notice: false,
    note: null,
    reason: null,
    cancelled_at: null,
    cancelled_by: null,
    cancellation_paid: false,
    cancellation_message: null,
    ical_uid: 'shift-1@steadily',
    sequence: 0,
    created_by: null,
    created_at: '2026-08-01T00:00:00.000Z',
    updated_at: '2026-08-01T00:00:00.000Z',
    ...overrides,
  } as Shift;
}

const defaultProps = {
  displayTimeZone: TZ,
  currentUserId: null as string | null,
  membersByUserId: new Map(),
  memberLabels: MEMBER_LABELS,
};

describe('ShiftRow', () => {
  it('renders the time range, the status pill and the live dot exactly as before', () => {
    const pending = makeShift({ id: 'pending-1', status: 'pending' });
    const pendingRender = render(
      <ShiftRow {...defaultProps} shift={pending} />
    );
    expect(pendingRender.getByTestId('schedule-shift-pending-1')).toBeTruthy();
    expect(
      pendingRender.getByTestId('schedule-shift-status-pending-1')
    ).toBeTruthy();
    const serialized = serializeTree(pendingRender.toJSON());
    expect(serialized).toContain(formatShiftTime(pending.starts_at, TZ));
    expect(serialized).toContain(formatShiftTime(pending.ends_at, TZ));
    pendingRender.unmount();

    const live = makeShift({
      id: 'live-1',
      status: 'confirmed',
      starts_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    const liveRender = render(
      <ShiftRow
        {...defaultProps}
        shift={live}
        runningShiftIds={new Set(['live-1'])}
      />
    );
    // Direction C: the live row keeps its Confirmed pill; the apricot bar
    // (same testID the LiveDot had) is what says "on the clock".
    expect(liveRender.getByTestId('schedule-shift-live-live-1')).toBeTruthy();
    expect(liveRender.getByTestId('schedule-shift-status-live-1')).toBeTruthy();
    liveRender.unmount();

    // Not running: a confirmed row carries its Confirmed pill.
    const confirmed = makeShift({ id: 'confirmed-1', status: 'confirmed' });
    const confirmedRender = render(
      <ShiftRow {...defaultProps} shift={confirmed} />
    );
    expect(
      confirmedRender.getByTestId('schedule-shift-status-confirmed-1')
    ).toBeTruthy();
    expect(
      confirmedRender.queryByTestId('schedule-shift-live-confirmed-1')
    ).toBeNull();
  });

  // P11: apricot is the design system's reservation for "on the clock". The
  // calendar saying the window straddles now is not the clock — a nanny
  // blocked from clocking in watched her row go apricot anyway.
  describe('apricot follows the clock, not the calendar', () => {
    function inProgress() {
      return makeShift({
        id: 'live-1',
        status: 'confirmed',
        starts_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      });
    }

    it('no running entry: no live dot, no live ground', () => {
      const { getByTestId, queryByTestId } = render(
        <ShiftRow {...defaultProps} shift={inProgress()} />
      );
      expect(queryByTestId('schedule-shift-live-live-1')).toBeNull();
      expect(getByTestId('schedule-shift-live-1').props.className).toContain(
        'bg-card'
      );
    });

    it('running entry for this shift: live dot and live ground', () => {
      const { getByTestId, queryByTestId } = render(
        <ShiftRow
          {...defaultProps}
          shift={inProgress()}
          runningShiftIds={new Set(['live-1'])}
        />
      );
      expect(getByTestId('schedule-shift-live-live-1')).toBeTruthy();
      const row = getByTestId('schedule-shift-live-1');
      expect(row.props.className).not.toContain('bg-card');
      expect(row.props.style).toBeTruthy();
    });

    it('running entry for a DIFFERENT shift leaves this row cold', () => {
      const { getByTestId, queryByTestId } = render(
        <ShiftRow
          {...defaultProps}
          shift={inProgress()}
          runningShiftIds={new Set(['some-other-shift'])}
        />
      );
      expect(queryByTestId('schedule-shift-live-live-1')).toBeNull();
      expect(getByTestId('schedule-shift-live-1').props.className).toContain(
        'bg-card'
      );
    });
  });

  it('renders a chip per child on the shift, coloured by the child', () => {
    const shift = makeShift();
    const { getByTestId, getByText } = render(
      <ShiftRow
        {...defaultProps}
        shift={shift}
        assignedChildren={[
          { id: 'child-wren', name: 'Wren', colour: '#14B8A6' },
          { id: 'child-leo', name: 'Leo', colour: '#112233' },
        ]}
      />
    );

    expect(getByTestId('schedule-shift-children-shift-1')).toBeTruthy();
    expect(getByText('Wren')).toBeTruthy();
    expect(getByText('Leo')).toBeTruthy();
    expect(
      getByTestId('schedule-shift-child-child-wren-dot').props.style
    ).toEqual(expect.objectContaining({ backgroundColor: '#4C7A6A' }));
    expect(
      getByTestId('schedule-shift-child-child-leo-dot').props.style
    ).toEqual(expect.objectContaining({ backgroundColor: '#112233' }));
  });

  it('renders no child chips when the shift carries none', () => {
    const { queryByTestId } = render(
      <ShiftRow {...defaultProps} shift={makeShift()} />
    );
    expect(queryByTestId('schedule-shift-children-shift-1')).toBeNull();
  });

  it('renders the carer avatar when carer names are shown', () => {
    const { getByTestId } = render(
      <ShiftRow
        {...defaultProps}
        shift={makeShift()}
        carerName="Amara"
        carerColour="#112233"
      />
    );
    const avatar = getByTestId('schedule-shift-avatar-shift-1');
    expect(avatar).toBeTruthy();
    expect(avatar.props.className).toContain('h-8');
    expect(avatar.props.style).toEqual(
      expect.objectContaining({ backgroundColor: '#112233' })
    );
    expect(getByTestId('schedule-shift-carer-shift-1').props.children).toBe(
      'Amara'
    );
  });

  it('renders no avatar when carer names are hidden', () => {
    const { queryByTestId } = render(
      <ShiftRow {...defaultProps} shift={makeShift()} />
    );
    expect(queryByTestId('schedule-shift-avatar-shift-1')).toBeNull();
    expect(queryByTestId('schedule-shift-carer-shift-1')).toBeNull();
  });

  it('keeps the parent-cover row non-pressable with its undo action', () => {
    const shift = makeShift({
      id: 'cover-1',
      kind: 'parent_cover',
      status: 'confirmed',
      created_by: 'parent-1',
    });
    const { getByTestId } = render(
      <ShiftRow
        {...defaultProps}
        shift={shift}
        currentUserId="parent-1"
        showParentCoverUndo
      />
    );

    const row = getByTestId('schedule-shift-cover-1');
    expect(row.props.accessibilityRole).toBe('text');
    expect(row.props.onPress).toBeUndefined();
    expect(String(row.type)).toBe('View');

    fireEvent.press(getByTestId('schedule-parent-cover-undo-cover-1'));
    expect(mockMutateAsync).toHaveBeenCalledTimes(1);
    expect(mockMutateAsync).toHaveBeenCalledWith({ shiftId: 'cover-1' });
  });

  it('the parent-cover row is ONE line: "time · You\'re covering", one child as a dot, Undo on the right', () => {
    const shift = makeShift({
      id: 'cover-1',
      kind: 'parent_cover',
      status: 'confirmed',
      created_by: 'parent-1',
    });
    const { getByTestId, queryByTestId, queryByText } = render(
      <ShiftRow
        {...defaultProps}
        shift={shift}
        currentUserId="parent-1"
        showParentCoverUndo
        assignedChildren={[{ id: 'child-1', name: 'Nia', colour: '#C08A3E' }]}
      />
    );

    const line = getByTestId('schedule-shift-line-cover-1');
    expect(line.props.numberOfLines).toBe(1);
    // The times moved into the left gutter (Direction C).
    expect(line.props.children).toBe('cover.parentCoveringRow');
    const gutter = serializeTree(getByTestId('schedule-shift-gutter-cover-1'));
    expect(gutter).toContain(formatShiftTime(shift.starts_at, TZ));
    expect(gutter).toContain(formatShiftTime(shift.ends_at, TZ));
    // One child: a colour dot, named for screen readers — not a chip line.
    const dot = getByTestId('schedule-shift-child-child-1');
    expect(dot.props.accessibilityLabel).toBe('Nia');
    expect(queryByText('Nia')).toBeNull();
    expect(queryByTestId('schedule-shift-children-cover-1')).toBeNull();
    expect(getByTestId('schedule-parent-cover-undo-cover-1')).toBeTruthy();
  });

  it('a parent-cover row with several children drops them rather than wrap', () => {
    const shift = makeShift({
      id: 'cover-2',
      kind: 'parent_cover',
      status: 'confirmed',
      created_by: 'parent-1',
    });
    const { queryByTestId } = render(
      <ShiftRow
        {...defaultProps}
        shift={shift}
        currentUserId="parent-1"
        assignedChildren={[
          { id: 'child-1', name: 'Nia', colour: '#C08A3E' },
          { id: 'child-2', name: 'Leo', colour: null },
        ]}
      />
    );
    expect(queryByTestId('schedule-shift-children-cover-2')).toBeNull();
    expect(queryByTestId('schedule-shift-child-child-1')).toBeNull();
  });

  describe('Direction C row layout', () => {
    it('puts start and end in a left time gutter, outside the card', () => {
      const shift = makeShift({ id: 'g-1', status: 'confirmed' });
      const { getByTestId } = render(
        <ShiftRow {...defaultProps} shift={shift} />
      );
      const gutter = serializeTree(getByTestId('schedule-shift-gutter-g-1'));
      expect(gutter).toContain(formatShiftTime(shift.starts_at, TZ));
      expect(gutter).toContain(formatShiftTime(shift.ends_at, TZ));
    });

    it('titles the card "carer · duration" when the carer is named', () => {
      const { getByTestId } = render(
        <ShiftRow
          {...defaultProps}
          shift={makeShift({ id: 't-1', status: 'confirmed' })}
          carerName="Andrea"
        />
      );
      expect(getByTestId('schedule-shift-title-t-1').props.children).toBe(
        'Andrea · 8h'
      );
    });

    it('titles the card with the duration alone when no carer is named', () => {
      const { getByTestId } = render(
        <ShiftRow
          {...defaultProps}
          shift={makeShift({ id: 't-2', status: 'confirmed' })}
        />
      );
      expect(getByTestId('schedule-shift-title-t-2').props.children).toBe('8h');
    });

    it('strikes the gutter times through on a cancelled row', () => {
      const { getByTestId } = render(
        <ShiftRow
          {...defaultProps}
          shift={makeShift({ id: 'x-1', status: 'cancelled' })}
        />
      );
      expect(serializeTree(getByTestId('schedule-shift-gutter-x-1'))).toContain(
        'line-through'
      );
    });

    it('a live row says who it is with now and when the clock started', () => {
      const live = makeShift({
        id: 'live-2',
        status: 'confirmed',
        starts_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      });
      const clockIn = new Date(Date.now() - 55 * 60 * 1000).toISOString();
      const { getByTestId } = render(
        <ShiftRow
          {...defaultProps}
          shift={live}
          carerName="Andrea"
          assignedChildren={[{ id: 'c1', name: 'Nia', colour: null }]}
          runningShiftIds={new Set(['live-2'])}
          clockedInAt={clockIn}
        />
      );
      expect(getByTestId('schedule-shift-title-live-2').props.children).toBe(
        'Andrea · shift.liveWith'
      );
      expect(
        String(getByTestId('schedule-shift-clocked-in-live-2').props.children)
      ).toContain('shift.clockedInAt');
    });

    it('no clock-in time, no "clocked in at" line (never invented)', () => {
      const live = makeShift({
        id: 'live-3',
        status: 'confirmed',
        starts_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      });
      const { queryByTestId } = render(
        <ShiftRow
          {...defaultProps}
          shift={live}
          runningShiftIds={new Set(['live-3'])}
        />
      );
      expect(queryByTestId('schedule-shift-clocked-in-live-3')).toBeNull();
    });

    it('an outstanding ask shows its reply-by line and keeps Change/Withdraw behind ⋯', () => {
      const ask = makeShift({
        id: 'ask-1',
        kind: 'extra',
        status: 'pending',
        cover_ask_expires_at: '2026-08-02T16:52:00.000Z',
      } as Partial<Shift>);
      const { getByTestId, queryByTestId } = render(
        <ShiftRow
          {...defaultProps}
          shift={ask}
          pendingAskActions={<View testID="ask-actions" />}
        />
      );
      expect(
        String(getByTestId('schedule-shift-reply-by-ask-1').props.children)
      ).toContain('shift.replyBy');
      expect(queryByTestId('ask-actions')).toBeNull();
      fireEvent.press(getByTestId('schedule-shift-ask-more-ask-1'));
      expect(getByTestId('ask-actions')).toBeTruthy();
    });
  });
});
