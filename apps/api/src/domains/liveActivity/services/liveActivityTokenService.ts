/**
 * Token registration for shift Live Activities. Start tokens are the
 * caller's own; an update token must belong to a shift the caller is the
 * carer on or an active owner/parent of — anything else is the SAME
 * not-found as a missing shift (never leak existence).
 *
 * @module domains/liveActivity/services/liveActivityTokenService
 */
import { PARENT_ROLES } from '@steadily-nanny/shared-types/schemas/household.schema';
import type {
  RegisterLiveActivityStartToken,
  RegisterLiveActivityUpdateToken,
} from '@steadily-nanny/shared-types/schemas/liveActivity.schema';
import { ShiftNotFoundError } from '../../shift/errors/shiftErrors';
import { liveActivityRepository } from '../repositories/liveActivityRepository';

export const liveActivityTokenService = {
  registerStartToken(
    userId: string,
    body: RegisterLiveActivityStartToken,
    repo = liveActivityRepository
  ): Promise<void> {
    return repo.upsertStartToken(userId, body);
  },

  async registerUpdateToken(
    userId: string,
    body: RegisterLiveActivityUpdateToken,
    repo = liveActivityRepository
  ): Promise<void> {
    const access = await repo.findShiftAccess(body.shiftId, userId);
    const allowed =
      !!access?.role &&
      (access.carer_id === userId || PARENT_ROLES.has(access.role));
    if (!allowed) throw new ShiftNotFoundError(body.shiftId);
    await repo.upsertUpdateToken(userId, body);
  },
};
