/**
 * @module domains/settings/components/CarerGroups
 *
 * Parent Settings: one group per ACTIVE carer (nanny or helper), named after
 * her, whose row opens `/settings/carer/[id]` — her availability, time off
 * and pay in one place. A household can have two or more carers
 * (GOLDEN-FIXES #55), so this is a list, never "the nanny".
 *
 * With no active carer, or when the members read failed, the two
 * household-wide rows the screen always had come back instead
 * (`settings-view-availability`, `settings-view-time-off`): their screens
 * still hold past carers' time off, so they must never become unreachable.
 * Nothing renders while members are loading.
 */
import {
  HOUSEHOLD_MEMBER_STATUSES,
  HOUSEHOLD_ROLES,
  type HouseholdMember,
} from '@steadily-nanny/shared-types/schemas/household.schema';
import { type Href, router } from 'expo-router';
import { CalendarClock, CalendarOff } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { Card } from '@/src/components/ui/card';
import { Section } from '@/src/components/ui/section';
import { resolveCarerName } from '@/src/domains/schedule/utils/memberDisplayName';
import { SettingsNavRow } from './SettingsRows';

export function CarerGroups({
  members,
  isPending,
  isError,
}: {
  members: HouseholdMember[] | undefined;
  isPending: boolean;
  isError: boolean;
}) {
  const { t } = useTranslation();
  if (isPending) return null;

  const carers = (members ?? []).filter(
    m =>
      (m.role === HOUSEHOLD_ROLES.NANNY || m.role === HOUSEHOLD_ROLES.HELPER) &&
      m.status === HOUSEHOLD_MEMBER_STATUSES.ACTIVE
  );

  if (isError || carers.length === 0) {
    return (
      <Section
        title={t('settings:groups.carers')}
        testID="settings-carers-section"
      >
        <Card tone="default" className="overflow-hidden p-0">
          <SettingsNavRow
            testID="settings-view-availability"
            label={t('settings:carerAvailability')}
            icon={CalendarClock}
            tone="schedule"
            onPress={() => router.push('/settings/carer-availability' as Href)}
          />
          <SettingsNavRow
            testID="settings-view-time-off"
            label={t('settings:carerTimeOff')}
            icon={CalendarOff}
            tone="schedule"
            onPress={() => router.push('/settings/household-time-off' as Href)}
          />
        </Card>
      </Section>
    );
  }

  return (
    <>
      {carers.map(carer => (
        <Section
          key={carer.id}
          title={resolveCarerName(carer, t(`settings:role.${carer.role}`))}
          testID={`settings-carer-group-${carer.user_id}`}
        >
          <Card tone="default" className="overflow-hidden p-0">
            <SettingsNavRow
              testID={`settings-carer-${carer.user_id}`}
              label={t('settings:rows.availabilityAndTimeOff')}
              icon={CalendarClock}
              tone="schedule"
              onPress={() =>
                router.push(`/settings/carer/${carer.user_id}` as Href)
              }
            />
          </Card>
        </Section>
      ))}
    </>
  );
}
