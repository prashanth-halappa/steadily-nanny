/**
 * @module domains/setup/components/HouseholdScreen
 *
 * Parent · create, step 1 (spec §3.3): name the family and yourself, give
 * your mobile number, then create the household.
 *
 * The number lives here because this is the one moment the parent is already
 * thinking about who is in the household. Required: a parent without a
 * number leaves the nanny with no one to call.
 *
 * WHY THIS SCREEN EXISTS. Both inputs used to live inside `ChildrenScreen`,
 * rendered ONLY while the auto-create call was in flight (`isLoadingHousehold`)
 * — a window measured in network latency, not a screen. Whether a parent got
 * to name their own family depended on how fast the API answered. The create
 * is now an explicit act on an explicit screen.
 *
 * `ChildrenScreen` keeps its auto-create effect as a FALLBACK: a returning
 * parent who signs out mid-wizard lands there with a server-side household and
 * no local wizard state, and that path must still work. This screen is where a
 * name is TYPED; that one is where a household is guaranteed to EXIST.
 */
import { PhoneNumberSchema } from '@steadily-nanny/shared-types/schemas/contact.schema';
import {
  HOUSEHOLD_MEMBER_STATUSES,
  HOUSEHOLD_ROLES,
  HOUSEHOLD_STATES,
} from '@steadily-nanny/shared-types/schemas/household.schema';
import { type Href, useRouter } from 'expo-router';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type TextInput, View } from 'react-native';
import { FieldError } from '@/src/components/ui/field-error';
import { FieldLabel } from '@/src/components/ui/field-label';
import { Input } from '@/src/components/ui/input';
import { Small } from '@/src/components/ui/typography';
import { resolveCarerName } from '@/src/domains/schedule/utils/memberDisplayName';
import { SetupScreenShell } from '@/src/domains/setup/components/SetupScreenShell';
import {
  getSetupStepRoute,
  getStepProgress,
  SETUP_STEPS,
} from '@/src/domains/setup/types';
import { useCreateHousehold } from '@/src/hooks/mutations/useCreateHousehold';
import { useUpdateHousehold } from '@/src/hooks/mutations/useUpdateHousehold';
import { useUpsertProfile } from '@/src/hooks/mutations/useUpsertProfile';
import { useHouseholdMembers } from '@/src/hooks/queries/useHouseholdMembers';
import { useHouseholds } from '@/src/hooks/queries/useHouseholds';
import { useUserProfile } from '@/src/hooks/queries/useUserProfile';
import {
  buildBootstrapProfileRequest,
  deriveBootstrapName,
  deriveSeedName,
} from '@/src/lib/bootstrapUserProfile';
import { getDeviceCurrency, getDeviceRegion } from '@/src/lib/deviceLocale';
import { getDeviceTimeZone } from '@/src/lib/deviceTimeZone';
import { useAuthStore } from '@/src/store/auth';
import { useSetupProgressStore } from '@/src/store/setupProgress';

export function HouseholdScreen() {
  const phoneRef = useRef<ComponentRef<typeof TextInput>>(null);
  const householdNameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const router = useRouter();
  const { t } = useTranslation('household');
  const session = useAuthStore(s => s.session);
  const role = useSetupProgressStore(s => s.role);
  const path = useSetupProgressStore(s => s.path);
  const setCurrentStep = useSetupProgressStore(s => s.setCurrentStep);
  const setHouseholdId = useSetupProgressStore(s => s.setHouseholdId);

  const households = useHouseholds();
  const profile = useUserProfile();
  const upsertProfile = useUpsertProfile();
  const createHousehold = useCreateHousehold();
  const updateHousehold = useUpdateHousehold();

  const existing = households.data?.[0] ?? null;
  // §8a (direction workstream 8) — he already owns a LIVE household, so this
  // step is a RENAME, not a second create. A draft (`existing.state` absent
  // or `draft`) never reaches here for a parent, but the gate is explicit
  // rather than assumed.
  const isRenameMode = existing?.state === HOUSEHOLD_STATES.LIVE;
  const existingMembers = useHouseholdMembers(
    isRenameMode ? existing.id : undefined
  );
  const attachedNanny = (existingMembers.data ?? []).find(
    member =>
      member.role === HOUSEHOLD_ROLES.NANNY &&
      member.status === HOUSEHOLD_MEMBER_STATUSES.ACTIVE
  );
  const nannyName = attachedNanny
    ? resolveCarerName(attachedNanny, t('invite.absorb.carerFallback'))
    : null;

  const [householdName, setHouseholdName] = useState('');
  const [displayName, setDisplayName] = useState(() =>
    deriveSeedName(session?.user)
  );
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<'required' | 'invalid' | null>(
    null
  );

  // Adopt an existing household's name into the field once the list resolves.
  // A parent who signed out mid-wizard comes back to a household that already
  // exists on the server; showing them an empty box would read as "your family
  // is gone". `name` is nullable only for a nanny-authored draft, which a
  // parent never owns — `?? ''` here is the empty-box case, not a draft.
  useEffect(() => {
    if (existing) setHouseholdName(current => current || (existing.name ?? ''));
  }, [existing]);

  // Same reason as the phone below: a parent who already saved a name should
  // see it. This runs after the profile query resolves, so it can only ever
  // fill an untouched box — `current ||` keeps whatever they have typed.
  useEffect(() => {
    const saved = profile.data?.name;
    if (saved) setDisplayName(current => current || saved);
  }, [profile.data?.name]);

  // A returning parent who already saved a number should see it, not an
  // empty box that looks like we lost it.
  useEffect(() => {
    const saved = profile.data?.phone;
    if (saved) setPhone(current => current || saved);
  }, [profile.data?.phone]);

  const trimmedHouseholdName = householdName.trim();
  const canContinue =
    trimmedHouseholdName.length > 0 && displayName.trim().length > 0;
  const isBusy =
    createHousehold.isPending ||
    updateHousehold.isPending ||
    upsertProfile.isPending;

  const advance = () => {
    setCurrentStep(SETUP_STEPS.CHILDREN);
    router.push(getSetupStepRoute(SETUP_STEPS.CHILDREN) as Href);
  };

  /**
   * Phone is required on this step, so every continue path has to persist it
   * — including rename/adopt, which previously skipped the profile write.
   * When a row already exists, reuse its city/country rather than the
   * bootstrap placeholders that would overwrite a real location.
   */
  const persistProfile = async (validatedPhone: string) => {
    const authUser = session?.user;
    if (!authUser) return;
    const trimmedName = displayName.trim();
    if (!profile.data?.user_id) {
      await upsertProfile.mutateAsync({
        ...buildBootstrapProfileRequest(authUser, { name: trimmedName }),
        phone: validatedPhone,
      });
      return;
    }
    await upsertProfile.mutateAsync({
      name: trimmedName || profile.data.name || deriveBootstrapName(authUser),
      city: profile.data.city?.trim() || '—',
      country: profile.data.country?.trim() || '—',
      phone: validatedPhone,
    });
  };

  const onContinue = () => {
    if (!canContinue || isBusy) {
      return;
    }

    if (!phone.trim()) {
      setPhoneError('required');
      return;
    }
    const parsedPhone = PhoneNumberSchema.safeParse(phone);
    if (!parsedPhone.success) {
      setPhoneError('invalid');
      return;
    }
    const validatedPhone = parsedPhone.data;

    // Already have one: adopt it rather than minting a second family.
    // §8a — a LIVE household also gets the typed name PATCHed here (only
    // when it actually changed), because this IS its rename screen now.
    if (existing) {
      setHouseholdId(existing.id);
      void (async () => {
        try {
          await persistProfile(validatedPhone);
          if (isRenameMode && trimmedHouseholdName !== (existing.name ?? '')) {
            await updateHousehold.mutateAsync({
              householdId: existing.id,
              input: { name: trimmedHouseholdName },
            });
          }
          advance();
        } catch {
          // `useUpdateHousehold`/`useUpsertProfile` toast their own failure;
          // staying put with the typed values intact IS the retry affordance.
        }
      })();
      return;
    }

    const authUser = session?.user;
    if (!authUser) return;

    void (async () => {
      try {
        await persistProfile(validatedPhone);
        await createHousehold.mutateAsync({
          name: trimmedHouseholdName,
          // Device-derived prefills, same "seed, never final word" discipline
          // as `PaySetupScreen`'s currency chip — correctable from Settings ->
          // Manage household. `jurisdiction` is deliberately absent:
          // expo-localization only gives country-level region, never a US
          // state, so there is nothing honest to prefill.
          timezone: getDeviceTimeZone(),
          currency: getDeviceCurrency(),
          // D-8: a US-region device gets a Sunday-start pay week; every other
          // region keeps the SQL default (1, Monday) by omission.
          ...(getDeviceRegion() === 'US' ? { week_starts_on: 0 } : {}),
        });
        advance();
      } catch {
        // `useCreateHousehold`/`useUpsertProfile` each toast their own failure;
        // staying put with the typed names intact IS the retry affordance.
      }
    })();
  };

  // `replace`, not `back()` — StartScreen navigated here with `replace`.
  const onBack = () => {
    router.replace(getSetupStepRoute(SETUP_STEPS.START) as Href);
  };

  return (
    <SetupScreenShell
      testID="household-screen"
      progress={getStepProgress(role, path, SETUP_STEPS.HOUSEHOLD)}
      onBack={onBack}
      backLabel={t('common:back')}
      title={t('setup.wizardTitle')}
      subtitle={t('setup.wizardSubtitle')}
      ctaLabel={t(isRenameMode ? 'setup.saveButton' : 'setup.continueButton')}
      ctaDisabled={!canContinue || isBusy}
      onCta={onContinue}
    >
      <View className="gap-2">
        <FieldLabel>{t('setup.parentNameLabel')}</FieldLabel>
        <Input
          testID="parent-name-input"
          accessibilityLabel={t('setup.parentNameLabel')}
          value={displayName}
          onChangeText={setDisplayName}
          placeholder={t('setup.parentNamePlaceholder')}
          autoCapitalize="words"
          returnKeyType="next"
          blurOnSubmit={false}
          onSubmitEditing={() => phoneRef.current?.focus()}
        />
        <Small testID="parent-name-hint" className="text-muted-foreground">
          {t('setup.parentNameHint')}
        </Small>
      </View>
      <View className="gap-2">
        <FieldLabel>{t('setup.phoneLabel')}</FieldLabel>
        <Input
          ref={phoneRef}
          testID="phone-input"
          accessibilityLabel={t('setup.phoneLabel')}
          value={phone}
          onChangeText={text => {
            setPhone(text);
            if (phoneError) setPhoneError(null);
          }}
          placeholder={t('setup.phonePlaceholder')}
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel"
          error={phoneError !== null}
          returnKeyType="next"
          onSubmitEditing={() => householdNameRef.current?.focus()}
        />
        <Small testID="phone-hint" className="text-muted-foreground">
          {t('setup.phoneHint')}
        </Small>
        {phoneError === 'required' ? (
          <FieldError testID="phone-error">
            {t('setup.phoneRequired')}
          </FieldError>
        ) : null}
        {phoneError === 'invalid' ? (
          <FieldError testID="phone-error">
            {t('setup.phoneInvalid')}
          </FieldError>
        ) : null}
      </View>
      <View className="gap-2">
        <FieldLabel>{t('setup.householdNameLabel')}</FieldLabel>
        <Input
          ref={householdNameRef}
          testID="household-name-input"
          accessibilityLabel={t('setup.householdNameLabel')}
          value={householdName}
          onChangeText={setHouseholdName}
          placeholder={t('setup.householdNamePlaceholder')}
          autoCapitalize="words"
          returnKeyType="done"
        />
        {/* §8a — omitted entirely when there is no active nanny yet: naming
            nobody in particular is worse than saying nothing. */}
        {isRenameMode && nannyName ? (
          <Small testID="household-name-hint" className="text-muted-foreground">
            {t('setup.householdNameHint', { nannyName })}
          </Small>
        ) : null}
      </View>
    </SetupScreenShell>
  );
}
