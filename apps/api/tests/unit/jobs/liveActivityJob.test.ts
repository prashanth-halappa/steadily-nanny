/**
 * liveActivityJob — off without APNs config, syncs every candidate, and one
 * failing shift is counted without stopping the rest.
 */
import { describe, expect, it, mock } from 'bun:test';

const { runLiveActivityJob } = await import(
  '../../../src/jobs/liveActivityJob'
);
const NOW = new Date('2026-08-03T11:41:00.000Z');

describe('runLiveActivityJob', () => {
  it('does nothing when APNs is not configured', async () => {
    const list = mock(async () => ['a']);
    const result = await runLiveActivityJob(
      {
        configured: () => false,
        listCandidateShiftIds: list,
        syncShift: mock(),
      },
      NOW
    );
    expect(result).toEqual({
      configured: false,
      candidates: 0,
      synced: 0,
      errorCount: 0,
    });
    expect(list).not.toHaveBeenCalled();
  });

  it('syncs every candidate at the tick instant and counts failures', async () => {
    const sync = mock(async (id: string, _now: Date) => {
      if (id === 'b') throw new Error('d1 down');
    });
    const result = await runLiveActivityJob(
      {
        configured: () => true,
        listCandidateShiftIds: async now => {
          expect(now).toBe(NOW);
          return ['a', 'b', 'c'];
        },
        syncShift: sync,
      },
      NOW
    );
    expect(sync.mock.calls.map(c => c[0])).toEqual(['a', 'b', 'c']);
    expect(sync.mock.calls[0]?.[1]).toBe(NOW);
    expect(result).toEqual({
      configured: true,
      candidates: 3,
      synced: 2,
      errorCount: 1,
    });
  });

  it('the default deps are a no-op in tests (no APNs env)', async () => {
    expect(await runLiveActivityJob()).toEqual({
      configured: false,
      candidates: 0,
      synced: 0,
      errorCount: 0,
    });
  });
});
