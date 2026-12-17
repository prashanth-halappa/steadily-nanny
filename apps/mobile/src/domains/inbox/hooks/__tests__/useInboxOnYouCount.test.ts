/**
 * @module domains/inbox/hooks/__tests__/useInboxOnYouCount.test
 *
 * One count everywhere (D6): the tab badge, Today's card and the Inbox "On
 * you" segment. Never a number while the inbox is loading or errored — an
 * ungated count is a fact stated on no evidence.
 */
import { beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { renderHook } from '@testing-library/react-native';

const state = {
  items: [] as { kind: string }[],
  isLoading: false,
  isError: false,
};
let useInboxOnYouCount: typeof import('../useInboxOnYouCount').useInboxOnYouCount;

beforeAll(async () => {
  mock.module('@/src/domains/inbox/hooks/useInboxItems', () => ({
    useInboxItems: () => ({ ...state, doneItems: [], refetch: mock() }),
  }));
  useInboxOnYouCount = (await import('../useInboxOnYouCount'))
    .useInboxOnYouCount;
});

beforeEach(() => {
  state.items = [];
  state.isLoading = false;
  state.isError = false;
});

describe('useInboxOnYouCount', () => {
  it('counts only on_you items', () => {
    state.items = [
      { kind: 'submitted_week' },
      { kind: 'pending_pattern' },
      { kind: 'terms_proposal_sent' },
      { kind: 'cover_ask_sent' },
    ];
    const { result } = renderHook(() => useInboxOnYouCount());
    expect(result.current).toBe(2);
  });

  it('is 0 when nothing waits on the reader', () => {
    state.items = [{ kind: 'terms_proposal_sent' }];
    expect(renderHook(() => useInboxOnYouCount()).result.current).toBe(0);
  });

  it('is undefined while loading or on error', () => {
    state.items = [{ kind: 'submitted_week' }];
    state.isLoading = true;
    expect(renderHook(() => useInboxOnYouCount()).result.current).toBe(
      undefined
    );
    state.isLoading = false;
    state.isError = true;
    expect(renderHook(() => useInboxOnYouCount()).result.current).toBe(
      undefined
    );
  });
});
