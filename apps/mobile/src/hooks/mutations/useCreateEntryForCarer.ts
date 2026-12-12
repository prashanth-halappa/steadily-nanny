/**
 * @module hooks/mutations/useCreateEntryForCarer
 *
 * A parent adds hours the nanny worked but didn't clock. Same shape as
 * `useCreateRetroactiveEntry` (no optimistic write; the sheet stays open until
 * the server answers), but the terms refusal reads as a parent sentence.
 */
import type { CreateTimeEntryForCarerInput } from '@steadily-nanny/shared-types/schemas/timesheet.schema';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TimeEntry } from '@/src/api/endpoints/timeEntries';
import { timeEntryApi } from '@/src/api/endpoints/timeEntries';
import { queryKeys } from '@/src/api/queryKeys';
import { getLocalizedErrorMessage } from '@/src/lib/errorLocalization';
import { useIsOnline } from '@/src/lib/network';
import { showErrorToast, showSuccessToast } from '@/src/lib/toast';
import {
  getClockMutationErrorKey,
  getTimeEntryEditErrorKey,
} from './timeEntryMutationUtils';

export interface CreateEntryForCarerVariables {
  householdId: string;
  entry: CreateTimeEntryForCarerInput;
}

export function useCreateEntryForCarer() {
  const queryClient = useQueryClient();
  const { t } = useTranslation(['errors', 'today']);
  const isOnline = useIsOnline();

  return useMutation<TimeEntry, Error, CreateEntryForCarerVariables>({
    mutationFn: ({ householdId, entry }) =>
      timeEntryApi.createForCarer(householdId, entry),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.timeEntry.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.timesheet.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.me.all });
      showSuccessToast(t('today:missedHours.addedToast'));
    },
    onError: error => {
      showErrorToast(
        getLocalizedErrorMessage(
          error,
          t,
          getClockMutationErrorKey(
            error,
            isOnline,
            getTimeEntryEditErrorKey(error, { onBehalf: true })
          )
        )
      );
    },
  });
}
