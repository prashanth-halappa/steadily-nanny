/**
 * @module domains/today/components/EmergencyContactPromptCard
 *
 * Direction §6. THE NEXT PERSON DOWN THE LIST — a third party, not the
 * parent's own alternate number. Asked the day a real carer joins, not
 * during onboarding, where it collects "my other mobile" instead. Renders
 * once, dismissibly, in the Today FEED (never the pinned slot) — this is
 * reference material, not an obligation.
 *
 * NEVER "emergency" in a field label — that word is what produces the
 * useless answer. It appears exactly once in the product, as the
 * nanny-side section heading "If something happens"
 * (`ThisFamilyScreen.tsx`).
 *
 * Parent-only, self-contained (no props), same shape as `SendMyTermsCard`:
 * dismissal persisted through the shared `todayCardDismissalStore`, keyed
 * by household so a second live household is offered its own prompt.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import { Text } from '@/src/components/ui/text';
import { Body, H4 } from '@/src/components/ui/typography';
import { EmergencyContactSheet } from '@/src/domains/household/components/EmergencyContactSheet';
import { resolveCarerName } from '@/src/domains/schedule/utils/memberDisplayName';
import { SETUP_ROLES } from '@/src/domains/setup/types';
import { useActiveHousehold } from '@/src/hooks/queries/useActiveHousehold';
import { useHouseholdMembers } from '@/src/hooks/queries/useHouseholdMembers';
import { useIsOnboarded } from '@/src/hooks/queries/useIsOnboarded';
import { useCardDismissal } from '@/src/store/todayCardDismissalStore';

function dismissalKey(householdId: string) {
  return `emergencyContact:${householdId}`;
}

export function EmergencyContactPromptCard() {
  const { t } = useTranslation('today');
  const { t: tSettings } = useTranslation('settings');
  const [sheetOpen, setSheetOpen] = useState(false);

  const onboarding = useIsOnboarded();
  const active = useActiveHousehold();
  const household = active.household;
  const members = useHouseholdMembers(household?.id);
  const { isDismissed, dismiss } = useCardDismissal();

  const activeCarer = (members.data ?? []).find(
    m => m.status === 'active' && (m.role === 'nanny' || m.role === 'helper')
  );
  const hasActiveCarer = !!activeCarer;
  const carerName = resolveCarerName(activeCarer, tSettings('role.nanny'));
  const key = household ? dismissalKey(household.id) : null;

  const shouldRender =
    onboarding.role === SETUP_ROLES.PARENT &&
    !onboarding.isPastMember &&
    !!household &&
    household.state === 'live' &&
    hasActiveCarer &&
    !household.emergency_contact_name &&
    !!key &&
    !isDismissed(key);

  if (!shouldRender || !household || !key) {
    return null;
  }

  return (
    <Card testID="emergency-contact-prompt-card" tone="default">
      <CardContent className="gap-3">
        <H4>{t('emergencyContactPrompt.title', { name: household.name })}</H4>
        <Body className="text-muted-foreground">
          {t('emergencyContactPrompt.body', { name: carerName })}
        </Body>
        <View className="flex-row gap-2">
          <Button
            testID="emergency-contact-cta"
            variant="ghost"
            onPress={() => setSheetOpen(true)}
          >
            <Text className="text-foreground">
              {t('emergencyContactPrompt.cta')}
            </Text>
          </Button>
          <Button
            testID="emergency-contact-not-now"
            variant="ghost"
            onPress={() => dismiss(key)}
          >
            <Text className="text-foreground">
              {t('emergencyContactPrompt.notNow')}
            </Text>
          </Button>
        </View>

        <EmergencyContactSheet
          visible={sheetOpen}
          onDismiss={() => setSheetOpen(false)}
          householdId={household.id}
          householdName={household.name}
        />
      </CardContent>
    </Card>
  );
}
