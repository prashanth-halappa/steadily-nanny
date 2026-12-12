/**
 * Household-nested time-entry routes — routing + middleware wiring only.
 * Mounted at `/api/v1/households/:householdId/time-entries` in
 * `routes/index.ts`. Membership checks live in the service layer (see
 * `timesheetQueryService`), same as the schedule/shift domains'
 * household-nested routes, rather than the generic single-param ownership
 * middleware.
 *
 * @module domains/timesheet/routes/householdTimeEntryRoutes
 */
import { Router } from 'express';
import { authWithValidation } from '../../../middlewares/presets';
import { validate } from '../../../middlewares/validator';
import { asyncHandler } from '../../../utils/asyncHandler';
import { TimesheetController } from '../controllers/timesheetController';
import {
  CreateTimeEntryForCarerSchema,
  HouseholdIdParamSchema,
  WeekQuerySchema,
} from '../schemas';

// mergeParams so `:householdId` from the parent mount is visible on req.params.
const router = Router({ mergeParams: true });

router.get(
  '/',
  ...authWithValidation(HouseholdIdParamSchema, 'params'),
  validate(WeekQuerySchema, 'query'),
  asyncHandler(TimesheetController.listForHouseholdWeek)
);

// A parent adds hours for the nanny. The service gates (parent role, carer
// is an active nanny here), same as the GET.
router.post(
  '/',
  ...authWithValidation(HouseholdIdParamSchema, 'params'),
  validate(CreateTimeEntryForCarerSchema, 'body'),
  asyncHandler(TimesheetController.createEntryForCarer)
);

export default router;
