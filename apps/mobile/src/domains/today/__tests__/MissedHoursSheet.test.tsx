/**
 * @module domains/today/__tests__/MissedHoursSheet.test
 *
 * The shared add-hours sheet: shift_id handling, date bounds, the paid-week
 * refusal + ask route, on-behalf (parent) mode, the pre-submit week note and
 * overnight ranges. t() echoes keys, so assertions are on keys/testIDs.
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
import { fireEvent, render, waitFor } from '@testing-library/react-native';

const HOUSEHOLD_ID = '22222222-2222-4222-8222-222222222222';
const CARER_ID = '33333333-3333-4333-8333-333333333333';
const SHIFT_ID = '44444444-4444-4444-8444-444444444444';
const TIME_ZONE = 'Europe/London';

setSystemTime(new Date('2026-08-06T12:00:00.000Z'));
afterAll(() => setSystemTime());

let mockSelfMutate: ReturnType<typeof mock>;
let mockCarerMutate: ReturnType<typeof mock>;

mock.module('@/src/hooks/mutations/useCreateRetroactiveEntry', () => ({
  useCreateRetroactiveEntry: () => ({
    mutateAsync: mockSelfMutate,
    isPending: false,
  }),
}));
mock.module('@/src/hooks/mutations/useCreateEntryForCarer', () => ({
  useCreateEntryForCarer: () => ({
    mutateAsync: mockCarerMutate,
    isPending: false,
  }),
}));

let MissedHoursSheet: typeof import('../components/MissedHoursSheet').MissedHoursSheet;

beforeAll(async () => {
  MissedHoursSheet = (await import('../components/MissedHoursSheet'))
    .MissedHoursSheet;
});

beforeEach(() => {
  mockSelfMutate = mock(() => Promise.resolve({}));
  mockCarerMutate = mock(() => Promise.resolve({}));
});

const paidRefusal = {
  response: {
    status: 409,
    data: {
      error: {
        metadata: {
          reason: 'TIME_ENTRY_NOT_EDITABLE',
          editableReason: 'week_paid',
        },
      },
    },
  },
};

const bareOverlap = {
  response: {
    status: 409,
    data: { error: { metadata: { reason: 'TIME_ENTRY_OVERLAPS' } } },
  },
};

function renderSheet(props: Record<string, unknown> = {}) {
  return render(
    <MissedHoursSheet
      householdId={HOUSEHOLD_ID}
      timeZone={TIME_ZONE}
      onDismiss={() => {}}
      initialDate="2026-08-05"
      initialStart="09:00"
      initialEnd="17:00"
      {...props}
    />
  );
}

const changeDate = (r: ReturnType<typeof render>, d: Date) =>
  fireEvent(r.getByTestId('today-missed-hours-date'), 'change', {}, d);
const changeEnd = (r: ReturnType<typeof render>, d: Date) =>
  fireEvent(r.getByTestId('today-missed-hours-times-end'), 'change', {}, d);
const isDisabled = (el: { props: Record<string, any> }) =>
  el.props.disabled ?? el.props.accessibilityState?.disabled;

describe('MissedHoursSheet — shift_id', () => {
  it('sends shift_id when the date is unchanged', async () => {
    const r = renderSheet({ shiftId: SHIFT_ID });
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() => expect(mockSelfMutate).toHaveBeenCalledTimes(1));
    expect(mockSelfMutate.mock.calls[0]?.[0]).toMatchObject({
      shift_id: SHIFT_ID,
    });
  });

  it('drops shift_id once the date is moved', async () => {
    const r = renderSheet({ shiftId: SHIFT_ID });
    changeDate(r, new Date(2026, 7, 4));
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() => expect(mockSelfMutate).toHaveBeenCalledTimes(1));
    const call = mockSelfMutate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(call.shift_id).toBeUndefined();
  });

  it('sends no shift_id when none was passed', async () => {
    const r = renderSheet();
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() => expect(mockSelfMutate).toHaveBeenCalledTimes(1));
    const call = mockSelfMutate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('shift_id' in call).toBe(false);
  });
});

describe('MissedHoursSheet — date bounds', () => {
  it('maximumDate is today (household-local), minimumDate comes from the prop', () => {
    const r = renderSheet({ minimumDate: '2026-08-03' });
    const field = r.getByTestId('today-missed-hours-date');
    expect(field.props.maximumDate).toEqual(new Date(2026, 7, 6));
    expect(field.props.minimumDate).toEqual(new Date(2026, 7, 3));
  });

  it('maximumDate prop earlier than today caps the picker', () => {
    const r = renderSheet({ maximumDate: '2026-08-05' });
    expect(r.getByTestId('today-missed-hours-date').props.maximumDate).toEqual(
      new Date(2026, 7, 5)
    );
  });

  it('maximumDate prop later than today is ignored in favour of today', () => {
    const r = renderSheet({ maximumDate: '2026-08-09' });
    expect(r.getByTestId('today-missed-hours-date').props.maximumDate).toEqual(
      new Date(2026, 7, 6)
    );
  });

  it('sets no minimumDate when none is passed', () => {
    const r = renderSheet();
    expect(
      r.getByTestId('today-missed-hours-date').props.minimumDate
    ).toBeUndefined();
  });
});

describe('MissedHoursSheet — paid week', () => {
  it('shows the refusal and the ask button; pressing it hands over the draft and keeps the fields', async () => {
    mockSelfMutate = mock(() => Promise.reject(paidRefusal));
    const onAskFamily = mock(() => {});
    const r = renderSheet({ onAskFamily });
    fireEvent.changeText(r.getByTestId('today-missed-hours-note'), 'Late bus');
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));

    await waitFor(() =>
      expect(r.getByTestId('today-missed-hours-error')).toBeTruthy()
    );
    expect(
      String(r.getByTestId('today-missed-hours-error').props.children)
    ).toBe('errors:entryNotEditablePaid');
    expect(r.getByTestId('today-missed-hours-note').props.value).toBe(
      'Late bus'
    );
    expect(r.getByTestId('today-missed-hours-sheet')).toBeTruthy();

    fireEvent.press(r.getByTestId('today-missed-hours-ask'));
    expect(onAskFamily).toHaveBeenCalledWith({
      date: '2026-08-05',
      start: '09:00',
      end: '17:00',
      note: 'Late bus',
    });
    expect(r.getByTestId('today-missed-hours-note').props.value).toBe(
      'Late bus'
    );
  });

  it('offers no ask button without onAskFamily', async () => {
    mockSelfMutate = mock(() => Promise.reject(paidRefusal));
    const r = renderSheet();
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() =>
      expect(r.getByTestId('today-missed-hours-error')).toBeTruthy()
    );
    expect(r.queryByTestId('today-missed-hours-ask')).toBeNull();
  });

  it('offers no ask button for a different refusal', async () => {
    mockSelfMutate = mock(() =>
      Promise.reject({
        response: {
          status: 400,
          data: { error: { metadata: { reason: 'CLOCK_CROSSES_WEEK' } } },
        },
      })
    );
    const r = renderSheet({ onAskFamily: () => {} });
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() =>
      expect(r.getByTestId('today-missed-hours-error')).toBeTruthy()
    );
    expect(r.queryByTestId('today-missed-hours-ask')).toBeNull();
  });
});

describe('MissedHoursSheet — on behalf of the nanny', () => {
  const onBehalfOf = { carerId: CARER_ID, carerName: 'Ines' };

  it('submits through useCreateEntryForCarer with the household and carer_id', async () => {
    const r = renderSheet({ onBehalfOf, shiftId: SHIFT_ID });
    fireEvent.changeText(r.getByTestId('today-missed-hours-note'), ' Hi ');
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() => expect(mockCarerMutate).toHaveBeenCalledTimes(1));
    expect(mockSelfMutate).not.toHaveBeenCalled();
    const call = mockCarerMutate.mock.calls[0]?.[0] as {
      householdId: string;
      entry: Record<string, unknown>;
    };
    expect(call.householdId).toBe(HOUSEHOLD_ID);
    expect(call.entry).toMatchObject({
      carer_id: CARER_ID,
      shift_id: SHIFT_ID,
      note: 'Hi',
    });
    expect('household_id' in call.entry).toBe(false);
  });

  it('shows the parent hint', () => {
    const r = renderSheet({ onBehalfOf });
    expect(r.getByText('missedHours.sheetHintParent')).toBeTruthy();
  });

  it('never offers the ask button, even on a week_paid refusal', async () => {
    mockCarerMutate = mock(() => Promise.reject(paidRefusal));
    const r = renderSheet({ onBehalfOf, onAskFamily: () => {} });
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() =>
      expect(r.getByTestId('today-missed-hours-error')).toBeTruthy()
    );
    expect(r.queryByTestId('today-missed-hours-ask')).toBeNull();
  });

  it('words the terms refusal for a parent', async () => {
    mockCarerMutate = mock(() =>
      Promise.reject({
        response: {
          status: 409,
          data: { error: { metadata: { reason: 'TERMS_NOT_AGREED' } } },
        },
      })
    );
    const r = renderSheet({ onBehalfOf });
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() =>
      expect(
        String(r.getByTestId('today-missed-hours-error').props.children)
      ).toBe('errors:termsNotAgreedForCarer')
    );
  });

  it("keeps the nanny's terms sentence when she adds her own", async () => {
    mockSelfMutate = mock(() =>
      Promise.reject({
        response: {
          status: 409,
          data: { error: { metadata: { reason: 'TERMS_NOT_AGREED' } } },
        },
      })
    );
    const r = renderSheet();
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() =>
      expect(
        String(r.getByTestId('today-missed-hours-error').props.children)
      ).toBe('errors:termsNotAgreed')
    );
  });

  it('maps a time-less overlap to the ask-her sentence', async () => {
    mockCarerMutate = mock(() => Promise.reject(bareOverlap));
    const r = renderSheet({ onBehalfOf });
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() =>
      expect(
        String(r.getByTestId('today-missed-hours-error').props.children)
      ).toBe('errors:entryOverlapsForCarer')
    );
  });

  it('leaves an overlap that carries times, and the nanny path, alone', async () => {
    mockCarerMutate = mock(() =>
      Promise.reject({
        response: {
          status: 409,
          data: {
            error: {
              metadata: {
                reason: 'TIME_ENTRY_OVERLAPS',
                overlappingEntryId: 'e1',
                overlappingClockInAt: '2026-08-05T08:00:00.000Z',
                overlappingClockOutAt: '2026-08-05T12:00:00.000Z',
              },
            },
          },
        },
      })
    );
    const r = renderSheet({ onBehalfOf });
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() =>
      expect(r.getByTestId('today-missed-hours-error')).toBeTruthy()
    );
    expect(
      String(r.getByTestId('today-missed-hours-error').props.children)
    ).not.toContain('entryOverlapsForCarer');

    mockSelfMutate = mock(() => Promise.reject(bareOverlap));
    const own = renderSheet();
    fireEvent.press(own.getAllByTestId('today-missed-hours-submit').at(-1)!);
    await waitFor(() =>
      expect(own.getByTestId('today-missed-hours-error')).toBeTruthy()
    );
    expect(
      String(own.getByTestId('today-missed-hours-error').props.children)
    ).not.toContain('entryOverlapsForCarer');
  });

  it('reads sensibly when the overlap 409 carries no times', async () => {
    mockCarerMutate = mock(() =>
      Promise.reject({
        response: {
          status: 409,
          data: { error: { metadata: { reason: 'TIME_ENTRY_OVERLAPS' } } },
        },
      })
    );
    const r = renderSheet({ onBehalfOf });
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() =>
      expect(r.getByTestId('today-missed-hours-error')).toBeTruthy()
    );
    const text = String(
      r.getByTestId('today-missed-hours-error').props.children
    );
    expect(text).not.toContain('undefined');
    expect(text).not.toContain('timeEntryOverlaps');
  });
});

describe('MissedHoursSheet — week note', () => {
  it('renders the note above submit when given', () => {
    const r = renderSheet({ weekNote: 'This week is approved.' });
    expect(
      String(r.getByTestId('today-missed-hours-week-note').props.children)
    ).toBe('This week is approved.');
  });

  it.each([[null], [undefined]])('renders nothing for %p', value => {
    const r = renderSheet({ weekNote: value });
    expect(r.queryByTestId('today-missed-hours-week-note')).toBeNull();
  });
});

describe('MissedHoursSheet — overnight', () => {
  it('enables submit and says it ends the next day when end < start', () => {
    const r = renderSheet({
      initialStart: '22:00',
      initialEnd: '23:00',
    });
    changeEnd(r, new Date(2026, 0, 1, 6, 0));
    expect(isDisabled(r.getByTestId('today-missed-hours-submit'))).toBeFalsy();
    expect(
      String(r.getByTestId('today-missed-hours-next-day').props.children)
    ).toBe('missedHours.endsNextDay');
    expect(r.queryByTestId('today-missed-hours-times-error')).toBeNull();
  });

  it('sends a clock-out on the following day', async () => {
    const r = renderSheet({
      initialStart: '22:00',
      initialEnd: '23:00',
    });
    changeEnd(r, new Date(2026, 0, 1, 6, 0));
    fireEvent.press(r.getByTestId('today-missed-hours-submit'));
    await waitFor(() => expect(mockSelfMutate).toHaveBeenCalledTimes(1));
    const call = mockSelfMutate.mock.calls[0]?.[0] as Record<string, string>;
    expect(call.clock_in_at).toBe('2026-08-05T21:00:00.000Z');
    expect(call.clock_out_at).toBe('2026-08-06T05:00:00.000Z');
  });

  it('keeps submit disabled and hides the line when start equals end', () => {
    const r = renderSheet({
      initialStart: '09:00',
      initialEnd: '09:00',
    });
    expect(isDisabled(r.getByTestId('today-missed-hours-submit'))).toBe(true);
    expect(r.queryByTestId('today-missed-hours-next-day')).toBeNull();
  });

  it('hides the line for an ordinary same-day range', () => {
    const r = renderSheet();
    expect(r.queryByTestId('today-missed-hours-next-day')).toBeNull();
  });
});
