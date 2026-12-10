// File: src/api/endpoints/liveActivities.ts
// Token registration for the server-driven shift Live Activity.

import {
  type RegisterLiveActivityStartToken,
  RegisterLiveActivityStartTokenSchema,
  type RegisterLiveActivityUpdateToken,
  RegisterLiveActivityUpdateTokenSchema,
} from '@steadily-nanny/shared-types/schemas/liveActivity.schema';
import { apiClient } from '@/src/api/client';

export const liveActivityEndpoints = {
  // API-CONTRACT: POST the device's push-to-start token (one per device).
  startToken: '/v1/live-activities/start-token',
  // API-CONTRACT: POST one running ShiftActivity's update token.
  updateToken: '/v1/live-activities/update-token',
} as const;

export const liveActivitiesApi = {
  registerStartToken: async (
    input: RegisterLiveActivityStartToken
  ): Promise<void> => {
    const body = RegisterLiveActivityStartTokenSchema.parse(input);
    await apiClient.post(liveActivityEndpoints.startToken, body);
  },

  registerUpdateToken: async (
    input: RegisterLiveActivityUpdateToken
  ): Promise<void> => {
    const body = RegisterLiveActivityUpdateTokenSchema.parse(input);
    await apiClient.post(liveActivityEndpoints.updateToken, body);
  },
};
