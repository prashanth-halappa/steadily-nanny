/**
 * Live Activity sweep (every 5 min, `1-56/5`): `syncShift` every confirmed
 * shift whose window (start − 30 min … end + 30 min) contains now, plus every
 * shift with an activity not yet ended. This is what starts activities
 * 30 min ahead, flips upcoming → awaitingClockIn at start time, ends
 * never-clocked-in shifts at end + 30 min, and catches any write path that
 * does not call `syncShiftInBackground` itself (cancellations by job, pattern
 * reconcile, member removal) within 5 minutes.
 *
 * A no-op (no DB read) when APNs is not configured.
 *
 * @module jobs/liveActivityJob
 */
import { liveActivityRepository } from '../domains/liveActivity/repositories/liveActivityRepository';
import {
  currentApnsConfig,
  syncShift,
} from '../domains/liveActivity/services/shiftLiveActivityService';
import { logger } from '../middlewares/logger';

export interface LiveActivityJobResult {
  configured: boolean;
  candidates: number;
  synced: number;
  errorCount: number;
}

export interface LiveActivityJobDeps {
  configured: () => boolean;
  listCandidateShiftIds: (now: Date) => Promise<string[]>;
  syncShift: (shiftId: string, now: Date) => Promise<void>;
}

const defaultDeps: LiveActivityJobDeps = {
  configured: () => currentApnsConfig() !== null,
  listCandidateShiftIds: now =>
    liveActivityRepository.listCandidateShiftIds(now),
  syncShift: (shiftId, now) => syncShift(shiftId, { now }),
};

export async function runLiveActivityJob(
  deps: LiveActivityJobDeps = defaultDeps,
  now: Date = new Date()
): Promise<LiveActivityJobResult> {
  if (!deps.configured()) {
    return { configured: false, candidates: 0, synced: 0, errorCount: 0 };
  }
  const ids = await deps.listCandidateShiftIds(now);
  let synced = 0;
  let errorCount = 0;
  // Sequential on purpose: a handful of shifts per tick, and APNs prefers
  // fewer concurrent streams from one provider token.
  for (const id of ids) {
    try {
      await deps.syncShift(id, now);
      synced++;
    } catch (error) {
      errorCount++;
      logger.error('Live Activity sweep: sync failed', {
        shiftId: id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { configured: true, candidates: ids.length, synced, errorCount };
}
