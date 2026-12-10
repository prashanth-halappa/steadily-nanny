/**
 * Live Activity controller — HTTP layer only.
 *
 * @module domains/liveActivity/controllers/liveActivityController
 */
import type {
  RegisterLiveActivityStartToken,
  RegisterLiveActivityUpdateToken,
} from '@steadily-nanny/shared-types/schemas/liveActivity.schema';
import type { NextFunction, Request, Response } from 'express';
import { getAuthUserId } from '../../../utils/asyncHandler';
import { sendSuccessResponse } from '../../../utils/responseHelpers';
import { liveActivityTokenService } from '../services/liveActivityTokenService';

export const LiveActivityController = {
  /** POST /api/v1/live-activities/start-token */
  async registerStartToken(req: Request, res: Response, next: NextFunction) {
    try {
      await liveActivityTokenService.registerStartToken(
        getAuthUserId(req),
        req.body as RegisterLiveActivityStartToken
      );
      sendSuccessResponse(res, 'Start token registered', null);
    } catch (error) {
      next(error);
    }
  },

  /** POST /api/v1/live-activities/update-token */
  async registerUpdateToken(req: Request, res: Response, next: NextFunction) {
    try {
      await liveActivityTokenService.registerUpdateToken(
        getAuthUserId(req),
        req.body as RegisterLiveActivityUpdateToken
      );
      sendSuccessResponse(res, 'Update token registered', null);
    } catch (error) {
      next(error);
    }
  },
};
