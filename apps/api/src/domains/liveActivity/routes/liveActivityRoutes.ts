/**
 * Live Activity token routes — mounted at `/api/v1/live-activities`.
 *
 * @module domains/liveActivity/routes/liveActivityRoutes
 */
import {
  RegisterLiveActivityStartTokenSchema,
  RegisterLiveActivityUpdateTokenSchema,
} from '@steadily-nanny/shared-types/schemas/liveActivity.schema';
import { Router } from 'express';
import { authWithValidation } from '../../../middlewares/presets';
import { asyncHandler } from '../../../utils/asyncHandler';
import { LiveActivityController } from '../controllers/liveActivityController';

const router = Router();

router.post(
  '/start-token',
  ...authWithValidation(RegisterLiveActivityStartTokenSchema, 'body'),
  asyncHandler(LiveActivityController.registerStartToken)
);
router.post(
  '/update-token',
  ...authWithValidation(RegisterLiveActivityUpdateTokenSchema, 'body'),
  asyncHandler(LiveActivityController.registerUpdateToken)
);

export default router;
