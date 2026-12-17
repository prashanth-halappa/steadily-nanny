/**
 * @module domains/settings/components/EmergencyContactRow
 *
 * Parent-only Settings row for the household's "next person down the list"
 * (`households.emergency_contact_*`). Before Direction C the only writer was
 * Today's dismissible prompt card, so a parent who dismissed it could never
 * add or edit the number again — this row is that missing door. Opens the
 * shared `EmergencyContactSheet`, prefilled to edit.
 *
 * Household comes from the entity it edits (`useActiveHousehold`), and the
 * value is a fact ("Not added" / a name): it shows a skeleton while the
 * household is loading and nothing at all if the read failed.
 *
 * Label never says "emergency" (docs/design/02-VOICE.md; the sheet's own
 * header carries the same rule).
 */
import { Heart } from 'lucide-react-native';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EmergencyContactSheet } from '@/src/domains/household/components/EmergencyContactSheet';
import { useActiveHousehold } from '@/src/hooks/queries/useActiveHousehold';
import { SettingsNavRow } from './SettingsRows';

export function EmergencyContactRow() {
  const { t } = useTranslation();
  const { household, isLoading, isError } = useActiveHousehold();
  const [open, setOpen] = useState(false);

  const value =
    isError || !household
      ? undefined
      : (household.emergency_contact_name ?? t('settings:rows.notAdded'));

  return (
    <>
      <SettingsNavRow
        testID="settings-emergency-contact"
        label={t('settings:rows.emergencyContact')}
        icon={Heart}
        tone="people"
        value={value}
        valuePending={isLoading}
        onPress={() => {
          if (household) setOpen(true);
        }}
      />
      {household ? (
        <EmergencyContactSheet
          visible={open}
          onDismiss={() => setOpen(false)}
          householdId={household.id}
          householdName={household.name}
          initialName={household.emergency_contact_name}
          initialPhone={household.emergency_contact_phone}
          initialRelationship={household.emergency_contact_relationship}
        />
      ) : null}
    </>
  );
}
