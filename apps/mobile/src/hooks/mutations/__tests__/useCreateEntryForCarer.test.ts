/**
 * @module hooks/mutations/__tests__/useCreateEntryForCarer.test
 *
 * A parent adds hours for the nanny: POSTs via timeEntryApi.createForCarer,
 * invalidates the same caches as the nanny's retroactive add, toasts on
 * success, and gives a parent-worded sentence for the terms refusal.
 */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, waitFor } from '@testing-library/react-native';
import { queryKeys } from '@/src/api/queryKeys';
import {
  createTestQueryClient,
  renderHookWithProviders,
} from '@/src/test-utils';

const HOUSEHOLD_ID = '22222222-2222-4222-8222-222222222222';
const CARER_ID = '33333333-3333-4333-8333-333333333333';

const createdEntry = {
  id: '11111111-1111-4111-8111-111111111111',
  household_id: HOUSEHOLD_ID,
  carer_id: CARER_ID,
  status: 'submitted',
};

const createForCarerMock = mock((..._args: unknown[]) =>
  Promise.resolve(createdEntry)
);
const showErrorToastMock = mock(() => {});
const showSuccessToastMock = mock(() => {});

mock.module('@/src/api/endpoints/timeEntries', () => ({
  timeEntryApi: { createForCarer: createForCarerMock },
}));
mock.module('@/src/lib/toast', () => ({
  showErrorToast: showErrorToastMock,
  showSuccessToast: showSuccessToastMock,
}));

let useCreateEntryForCarer: typeof import('../useCreateEntryForCarer').useCreateEntryForCarer;

const input = {
  householdId: HOUSEHOLD_ID,
  entry: {
    carer_id: CARER_ID,
    clock_in_at: '2026-08-01T07:00:00.000Z',
    clock_out_at: '2026-08-01T15:00:00.000Z',
  },
};

beforeEach(async () => {
  createForCarerMock.mockReset();
  createForCarerMock.mockImplementation(() => Promise.resolve(createdEntry));
  showErrorToastMock.mockReset();
  showSuccessToastMock.mockReset();
  useCreateEntryForCarer = (await import('../useCreateEntryForCarer'))
    .useCreateEntryForCarer;
});

describe('useCreateEntryForCarer', () => {
  it('calls timeEntryApi.createForCarer with the household and entry', async () => {
    const { result } = renderHookWithProviders(() => useCreateEntryForCarer());
    await act(async () => {
      await result.current.mutateAsync(input);
    });
    expect(createForCarerMock).toHaveBeenCalledWith(HOUSEHOLD_ID, input.entry);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('invalidates timeEntry + timesheet + me and toasts addedToast', async () => {
    const client = createTestQueryClient();
    const spy = mock(() => Promise.resolve());
    client.invalidateQueries = spy as typeof client.invalidateQueries;
    const { result } = renderHookWithProviders(() => useCreateEntryForCarer(), {
      queryClient: client,
    });
    await act(async () => {
      await result.current.mutateAsync(input);
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: queryKeys.timeEntry.all });
    expect(spy).toHaveBeenCalledWith({ queryKey: queryKeys.timesheet.all });
    expect(spy).toHaveBeenCalledWith({ queryKey: queryKeys.me.all });
    expect(showSuccessToastMock).toHaveBeenCalledWith(
      'today:missedHours.addedToast'
    );
  });

  it.each([
    [400, { reason: 'CLOCK_CROSSES_WEEK' }, 'errors:clockCrossesWeek'],
    [409, { reason: 'TERMS_NOT_AGREED' }, 'errors:termsNotAgreedForCarer'],
  ])('toasts specific copy for a %s refusal', async (status, metadata, key) => {
    createForCarerMock.mockImplementation(() =>
      Promise.reject({ response: { status, data: { error: { metadata } } } })
    );
    const { result } = renderHookWithProviders(() => useCreateEntryForCarer());
    await act(async () => {
      await result.current.mutateAsync(input).catch(() => {});
    });
    await waitFor(() => expect(showErrorToastMock).toHaveBeenCalledWith(key));
  });
});
