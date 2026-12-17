/**
 * @module domains/household/components/EmergencyContactSheet
 *
 * The "next person down the list" bottom sheet, shared by the Today prompt
 * card, Settings (edit) and Inbox (add). Writes through `useUpdateHousehold`;
 * prefill with the existing values to edit. GOLDEN-FIXES #1 (BottomSheetBase)
 * and #40 (a failed save renders inline and the sheet keeps what was typed).
 *
 * Copy stays in the `today` namespace (`emergencyContactPrompt.*`) — never
 * the word "emergency" in a field label (docs/design/02-VOICE.md).
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { BottomSheetBase } from '@/src/components/custom/BottomSheetBase';
import { Button } from '@/src/components/ui/button';
import { FieldLabel } from '@/src/components/ui/field-label';
import { InlineError } from '@/src/components/ui/inline-error';
import { Input } from '@/src/components/ui/input';
import { Text } from '@/src/components/ui/text';
import { H4 } from '@/src/components/ui/typography';
import { useUpdateHousehold } from '@/src/hooks/mutations/useUpdateHousehold';

export interface EmergencyContactSheetProps {
  visible: boolean;
  onDismiss: () => void;
  householdId: string;
  /** Interpolated into the sheet title. */
  householdName: string | null;
  initialName?: string | null;
  initialPhone?: string | null;
  initialRelationship?: string | null;
  /** Called after a successful save, before `onDismiss`. */
  onSaved?: () => void;
}

export function EmergencyContactSheet({
  visible,
  onDismiss,
  householdId,
  householdName,
  initialName,
  initialPhone,
  initialRelationship,
  onSaved,
}: EmergencyContactSheetProps) {
  const { t } = useTranslation('today');
  const updateHousehold = useUpdateHousehold();
  const [name, setName] = useState(initialName ?? '');
  const [phone, setPhone] = useState(initialPhone ?? '');
  const [relationship, setRelationship] = useState(initialRelationship ?? '');

  // Re-seed each time the sheet opens so edit always starts from the saved
  // values; typing while open is never clobbered.
  // biome-ignore lint/correctness/useExhaustiveDependencies: seed on open only
  useEffect(() => {
    if (!visible) return;
    setName(initialName ?? '');
    setPhone(initialPhone ?? '');
    setRelationship(initialRelationship ?? '');
  }, [visible]);

  const trimmedName = name.trim();
  const trimmedPhone = phone.trim();
  const canSave = trimmedName.length > 0 && trimmedPhone.length > 0;

  const handleSave = () => {
    if (!canSave) return;
    const trimmedRelationship = relationship.trim();
    void updateHousehold
      .mutateAsync({
        householdId,
        input: {
          emergency_contact_name: trimmedName,
          emergency_contact_phone: trimmedPhone,
          ...(trimmedRelationship
            ? { emergency_contact_relationship: trimmedRelationship }
            : {}),
        },
      })
      .then(() => {
        onSaved?.();
        onDismiss();
      })
      // GOLDEN-FIXES #40 — the failure renders inline inside the sheet; it
      // stays open with what she typed intact rather than losing it.
      .catch(() => undefined);
  };

  return (
    <BottomSheetBase
      sheetId="emergency-contact-prompt"
      testID="emergency-contact-sheet"
      visible={visible}
      onDismiss={onDismiss}
      fitContent
    >
      <View className="gap-4">
        <H4>{t('emergencyContactPrompt.title', { name: householdName })}</H4>

        <View className="gap-2">
          <FieldLabel>{t('emergencyContactPrompt.nameLabel')}</FieldLabel>
          <Input
            testID="emergency-contact-name-input"
            accessibilityLabel={t('emergencyContactPrompt.nameLabel')}
            value={name}
            onChangeText={setName}
          />
        </View>

        <View className="gap-2">
          <FieldLabel>{t('emergencyContactPrompt.phoneLabel')}</FieldLabel>
          <Input
            testID="emergency-contact-phone-input"
            accessibilityLabel={t('emergencyContactPrompt.phoneLabel')}
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
          />
        </View>

        <View className="gap-2">
          <FieldLabel>
            {t('emergencyContactPrompt.relationshipLabel')}
          </FieldLabel>
          <Input
            testID="emergency-contact-relationship-input"
            accessibilityLabel={t('emergencyContactPrompt.relationshipLabel')}
            value={relationship}
            onChangeText={setRelationship}
          />
        </View>

        {updateHousehold.isError ? (
          <InlineError
            testID="emergency-contact-error"
            message={t('emergencyContactPrompt.saveFailed')}
          />
        ) : null}

        <Button
          testID="emergency-contact-save"
          disabled={!canSave || updateHousehold.isPending}
          onPress={handleSave}
        >
          <Text>{t('emergencyContactPrompt.saveButton')}</Text>
        </Button>
      </View>
    </BottomSheetBase>
  );
}
