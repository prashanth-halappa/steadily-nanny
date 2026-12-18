/**
 * @module app/(private)/settings/index
 *
 * Route: `/settings`. Pushed from the `header-settings` icon on every root
 * screen (WP-C) — it used to be the fourth tab, but it is visited monthly
 * while the Inbox that replaced it is visited daily.
 */

import {
  HOUSEHOLD_MEMBER_STATUSES,
  HOUSEHOLD_ROLES,
  HOUSEHOLD_STATES,
  PARENT_ROLES,
} from '@steadily-nanny/shared-types/schemas/household.schema';
import Constants from 'expo-constants';
import { type Href, router } from 'expo-router';
import {
  Banknote,
  Bell,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  Clock,
  DoorClosed,
  FileText,
  HelpCircle,
  Home,
  KeyRound,
  PartyPopper,
  Shield,
  User,
  UserPlus,
  Users,
} from 'lucide-react-native';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { AnimatedPressable } from '@/lib/animations';
import { SCREEN_CONTENT_STYLE, spacing } from '@/lib/design-tokens';
import { usePullToRefresh } from '@/lib/layout/usePullToRefresh';
import { cn } from '@/lib/utils';
import { BottomSheetBase } from '@/src/components/custom/BottomSheetBase';
import { BackButton } from '@/src/components/ui/back-button';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { PersonAvatar } from '@/src/components/ui/person-avatar';
import { ScreenWash } from '@/src/components/ui/screen-wash';
import { Section } from '@/src/components/ui/section';
import { SkeletonShimmer } from '@/src/components/ui/skeleton-shimmer';
import { Text } from '@/src/components/ui/text';
import { Body, H1, H3, H4, Small } from '@/src/components/ui/typography';
import { appIdentity } from '@/src/config/appIdentity';
import { HouseholdSwitcher } from '@/src/domains/household';
import { resolveCarerName } from '@/src/domains/schedule/utils/memberDisplayName';
import { CarerGroups } from '@/src/domains/settings/components/CarerGroups';
import { EmergencyContactRow } from '@/src/domains/settings/components/EmergencyContactRow';
import {
  SettingsExternalRow,
  SettingsNavRow,
} from '@/src/domains/settings/components/SettingsRows';
import { SETUP_ROLES } from '@/src/domains/setup/types';
import { useDeleteAccount } from '@/src/hooks/mutations/useDeleteAccount';
import { useUpdatePreferredLocale } from '@/src/hooks/mutations/useUpdatePreferredLocale';
import { useActiveHousehold } from '@/src/hooks/queries/useActiveHousehold';
import { useChildren } from '@/src/hooks/queries/useChildren';
import { useHasActiveMembership } from '@/src/hooks/queries/useHasActiveMembership';
import { useHouseholdInvites } from '@/src/hooks/queries/useHouseholdInvites';
import { useHouseholdMembers } from '@/src/hooks/queries/useHouseholdMembers';
import { useIsOnboarded } from '@/src/hooks/queries/useIsOnboarded';
import { useUserProfile } from '@/src/hooks/queries/useUserProfile';
import { SUPPORTED_LANGUAGES } from '@/src/i18n/constants';
import { useLanguageStore } from '@/src/i18n/languageStore';
import { useAuthStore } from '@/src/store/auth';
import { openExternalUrl } from '@/src/utils/openExternalUrl';
import { useThemeColors } from '~/lib/design-tokens/useThemeColors';

// SETUP: point these at your real hosted legal pages.
const PRIVACY_URL = `https://${appIdentity.associatedDomain}/privacy`;
const TERMS_URL = `https://${appIdentity.associatedDomain}/terms`;
const HELP_URL = 'mailto:ops@jettohq.com';

export default function SettingsScreen() {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const { refreshControl } = usePullToRefresh();
  const language = useLanguageStore(s => s.language);
  const setLanguage = useLanguageStore(s => s.setLanguage);
  const signOut = useAuthStore(s => s.signOut);
  const user = useAuthStore(s => s.user);
  const { mutateAsync: deleteAccount, isPending: isDeletingAccount } =
    useDeleteAccount();
  const updatePreferredLocale = useUpdatePreferredLocale();
  const profile = useUserProfile();
  const savedName = profile.data?.name ?? '';

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmEmail, setDeleteConfirmEmail] = useState('');
  const accountEmail = user?.email ?? '';
  const deleteUnlocked =
    accountEmail.length > 0 &&
    deleteConfirmEmail.trim().toLowerCase() === accountEmail.toLowerCase();

  // Apply the language change locally FIRST and unconditionally (MMKV +
  // i18next re-render) — the app must switch language even offline or if
  // this network call fails. Persisting server-side is separate, best-effort:
  // a failed sync here shouldn't undo (or block) the change the user just saw
  // happen. See useUpdatePreferredLocale's header comment.
  const handleLanguageChange = (lang: (typeof SUPPORTED_LANGUAGES)[number]) => {
    void setLanguage(lang);
    updatePreferredLocale.mutate({ preferred_locale: lang });
  };
  // Server-derived role, NOT the local setupProgress store — that's
  // in-flight wizard UI state and can be empty/stale here (see
  // useIsOnboarded's header comment / TodayScreen for the same pattern).
  const onboarding = useIsOnboarded();
  const members = useHouseholdMembers(onboarding.householdId);
  // Across ALL her households, not the resolved one — see the Availability
  // row below and `useHasActiveMembership`'s header for why the two differ.
  const { hasActiveMembership } = useHasActiveMembership();

  const appVersion =
    Constants.expoConfig?.version ?? Constants.nativeAppVersion ?? '—';

  // REVIEW-CHECKLIST.md §8 / App Store Guideline 5.1.1(v): the account must be
  // deletable in-app. On success, sign out and return to /welcome — a deleted
  // account has no session to keep around. On failure `useDeleteAccount`'s own
  // `onError` already toasts the user (see settings.deleteAccount.test.tsx —
  // fires on ANY mutateAsync rejection, network/5xx/timeout/contract-drift
  // alike, not just the F-B7-1 case) — don't ALSO toast here, that would
  // double up. Just stop before sign-out/nav, which belong to a genuine
  // success only. `signOut()` below can't itself throw and strand the
  // redirect — it swallows its own errors (see store/auth.ts's signOut).
  const confirmDeleteAccount = async () => {
    try {
      await deleteAccount();
    } catch (error) {
      if (__DEV__) console.error('[Settings] Account delete failed:', error);
      return;
    }
    await signOut();
    router.replace('/welcome' as Href);
  };

  const identityName = savedName || accountEmail;
  const showIdentitySkeleton = profile.isPending;
  const showIdentity = accountEmail || onboarding.role;
  const member = (members.data ?? []).find(m => m.user_id === user?.id);

  // The delete-account consequence sheet below: an active carer's hours are
  // hers to be named, not folded into "your household" (docs/design's
  // NAMES PEOPLE rule). Active only — a `removed` carer's own membership row
  // is gone, so there is no ongoing relationship left to disclose.
  const activeCarers = (members.data ?? []).filter(
    m =>
      m.role === HOUSEHOLD_ROLES.NANNY &&
      m.status === HOUSEHOLD_MEMBER_STATUSES.ACTIVE
  );
  const carerNames = activeCarers
    .map(m => resolveCarerName(m, t('settings:role.nanny')))
    .join(', ');
  // The two extra consequence lines (cancelled shifts, permanently-unapproved
  // weeks) are true only when deleting THIS account leaves nobody who can
  // write to the household at all — i.e. she is the last active owner/parent.
  // A co-parent staying behind means the household, and its ability to
  // approve a week, survives her deletion untouched.
  const activeWriteRoleMembers = (members.data ?? []).filter(
    m =>
      PARENT_ROLES.has(m.role) && m.status === HOUSEHOLD_MEMBER_STATUSES.ACTIVE
  );
  const isLastWriteRoleMember =
    !!member &&
    PARENT_ROLES.has(member.role) &&
    activeWriteRoleMembers.length === 1;
  const showCarerDeleteConsequences =
    isLastWriteRoleMember && activeCarers.length > 0;

  // Draft = a household she made to hold her own terms; she is its only
  // member and its author, so invite affordances belong to her here and
  // nowhere else.
  const isDraftAuthorNanny =
    onboarding.role === SETUP_ROLES.NANNY &&
    onboarding.householdState === HOUSEHOLD_STATES.DRAFT;
  const showHouseholdSection =
    onboarding.role === SETUP_ROLES.PARENT ||
    onboarding.role === SETUP_ROLES.NANNY ||
    onboarding.role === SETUP_ROLES.HELPER;
  const showCarerGroups =
    onboarding.role === SETUP_ROLES.NANNY ||
    onboarding.role === SETUP_ROLES.HELPER;

  // Parent-only row values. Each is a fact, so each shows a skeleton while
  // its read is in flight and nothing at all on error
  // (docs/design/screens-settings.md §5). `isLoading`, not `isPending`: the
  // reads are disabled for every other role and must not skeleton forever.
  const isParent = onboarding.role === SETUP_ROLES.PARENT;
  const parentHouseholdId = isParent
    ? (onboarding.householdId ?? undefined)
    : undefined;
  const children = useChildren(parentHouseholdId);
  const childNames = (children.data ?? []).map(c => c.name).join(', ');
  const invites = useHouseholdInvites(parentHouseholdId);
  const waitingInvites = (invites.data ?? []).filter(
    i => i.status === 'pending'
  ).length;
  const { household } = useActiveHousehold();

  return (
    <View className="flex-1 bg-background">
      <ScreenWash testID="settings-wash" kind="brand" />
      <ScrollView
        testID="settings-screen"
        className="flex-1"
        refreshControl={refreshControl}
        contentContainerStyle={SCREEN_CONTENT_STYLE}
      >
        <BackButton
          testID="settings-back"
          onPress={() => router.back()}
          label={t('common:back')}
        />
        {/* Direction C: the H1, then ONE lifted identity card — avatar,
            name, email, "Role · Family", and the household switcher. The
            card itself opens edit-name (the Name row in Account stays too). */}
        <H1>{t('settings:title')}</H1>

        {showIdentitySkeleton ? (
          <View
            className="mt-4 flex-row items-center gap-3"
            testID="settings-identity-skeleton"
          >
            <SkeletonShimmer width={48} height={48} borderRadius={24} />
            <View className="flex-1 gap-2">
              <SkeletonShimmer width="60%" height={18} />
              <SkeletonShimmer width="40%" height={14} />
            </View>
          </View>
        ) : showIdentity ? (
          <Card tone="default" className="mt-4 p-0">
            <View className="flex-row items-center gap-3 px-4 py-3.5">
              <AnimatedPressable
                testID="settings-identity"
                accessibilityRole="button"
                onPress={() => router.push('/settings/edit-name' as Href)}
                style={{ flex: 1 }}
              >
                <View className="flex-row items-center gap-3">
                  <PersonAvatar
                    name={identityName}
                    colour={member?.colour ?? undefined}
                    size="md"
                  />
                  <View className="flex-1 gap-0.5">
                    <H4 testID="settings-identity-name">{identityName}</H4>
                    {savedName && accountEmail ? (
                      <Small
                        testID="settings-identity-email"
                        numberOfLines={1}
                        ellipsizeMode="middle"
                        className="text-muted-strong"
                      >
                        {accountEmail}
                      </Small>
                    ) : null}
                    {onboarding.role ? (
                      <Small
                        testID="settings-role"
                        className="text-muted-foreground"
                      >
                        {household?.name
                          ? t('settings:identity.roleLine', {
                              role: t(`settings:role.${onboarding.role}`),
                              household: household.name,
                            })
                          : t(`settings:role.${onboarding.role}`)}
                      </Small>
                    ) : null}
                  </View>
                </View>
              </AnimatedPressable>
              {/* Renders nothing for one household (every parent, most
                  nannies) — see HouseholdSwitcher's header comment. */}
              <View testID="settings-identity-switch">
                <HouseholdSwitcher />
              </View>
            </View>
          </Card>
        ) : null}

        <View className="mt-8">
          {/* Role-scoped groups first for anyone who has a household — they
              are the only rows a person visits more than once a month
              (docs/design/01-LAWS.md). `settings-household-section` is the
              People group's id for every role. */}
          {onboarding.role === SETUP_ROLES.PARENT ? (
            <>
              <Section
                title={t('settings:groups.people')}
                first
                testID="settings-household-section"
              >
                <Card tone="default" className="overflow-hidden p-0">
                  <SettingsNavRow
                    testID="settings-manage-children"
                    label={t('household:children.manageTitle')}
                    icon={Users}
                    tone="people"
                    value={childNames || undefined}
                    valuePending={children.isLoading}
                    onPress={() => router.push('/settings/children' as Href)}
                  />
                  {/* Was two rows: "Invite someone" (/settings/invite) and
                      "Invite codes" (/settings/invites). One row now; the
                      invites screen's CTA (`invites-screen-cta`, every
                      state) opens /settings/invite. */}
                  <SettingsNavRow
                    testID="settings-invite-codes"
                    label={t('settings:rows.invites')}
                    icon={UserPlus}
                    tone="people"
                    value={
                      waitingInvites > 0
                        ? t('settings:rows.invitesWaiting', {
                            count: waitingInvites,
                          })
                        : undefined
                    }
                    valuePending={invites.isLoading}
                    onPress={() => router.push('/settings/invites' as Href)}
                  />
                  <EmergencyContactRow />
                  <SettingsNavRow
                    testID="settings-manage-household"
                    label={t('settings:rows.household')}
                    icon={Home}
                    tone="people"
                    onPress={() => router.push('/settings/household' as Href)}
                  />
                </Card>
              </Section>

              <Section
                title={t('settings:groups.care')}
                testID="settings-care-section"
              >
                <Card tone="default" className="overflow-hidden p-0">
                  <SettingsNavRow
                    testID="settings-usual-week"
                    label={t('settings:rows.usualWeek')}
                    icon={CalendarDays}
                    tone="schedule"
                    onPress={() =>
                      router.push('/(private)/schedule/usual-week' as Href)
                    }
                  />
                  <SettingsNavRow
                    testID="settings-household-holidays"
                    label={t('household:holidays.manageTitle')}
                    icon={PartyPopper}
                    tone="schedule"
                    onPress={() =>
                      router.push('/settings/household-holidays' as Href)
                    }
                  />
                  <SettingsNavRow
                    testID="settings-household-closures"
                    label={t('settings:rows.daysAway')}
                    icon={DoorClosed}
                    tone="schedule"
                    onPress={() =>
                      router.push('/settings/household-closures' as Href)
                    }
                  />
                </Card>
              </Section>

              <CarerGroups
                members={members.data}
                isPending={members.isLoading}
                isError={members.isError}
              />

              {/* A pointer: pay also lives in Hours & pay, but this route is
                  where push links land, so the row and route both stay. */}
              <Section
                title={t('settings:groups.pay')}
                testID="settings-pay-section"
              >
                <Card tone="default" className="overflow-hidden p-0">
                  <SettingsNavRow
                    testID="settings-pay"
                    label={t('settings:rows.payAndRate')}
                    icon={Banknote}
                    tone="hours"
                    value={t('settings:rows.payInHours')}
                    onPress={() => router.push('/settings/pay' as Href)}
                  />
                </Card>
              </Section>
            </>
          ) : showCarerGroups ? (
            <>
              <Section
                title={t('settings:groups.people')}
                first
                testID="settings-household-section"
              >
                <Card tone="default" className="overflow-hidden p-0">
                  {/* S9 / direction §4 — her map of where she works: the
                      family's address and who to call, above everything
                      else on the screen. */}
                  <SettingsNavRow
                    testID="settings-this-family"
                    label={t('household:thisFamily.navLabel')}
                    icon={Home}
                    tone="people"
                    onPress={() => router.push('/settings/this-family' as Href)}
                  />
                  {/* The nanny who AUTHORED a draft household is its write
                      authority — the server says so (`assertWriteRoleOrDraft
                      Author`), the client did not: both invite rows sat in
                      the parent-only arm, so the ONE place in the app she
                      could invite a family was a single button on the draft
                      home. When that button was disabled she had no route at
                      all, which is exactly where a real nanny got stuck.
                      Draft-only: a nanny inside somebody's live family
                      invites nobody. */}
                  {isDraftAuthorNanny ? (
                    <SettingsNavRow
                      testID="settings-draft-invites"
                      label={t('settings:rows.invites')}
                      icon={UserPlus}
                      tone="people"
                      onPress={() => router.push('/settings/invites' as Href)}
                    />
                  ) : null}
                </Card>
              </Section>

              {/* Rendered only when it has a row: a helper with no live
                  family anywhere has none of the three. */}
              {hasActiveMembership || onboarding.role === SETUP_ROLES.NANNY ? (
                <Section
                  title={t('settings:groups.work')}
                  testID="settings-work-section"
                >
                  <Card tone="default" className="overflow-hidden p-0">
                    {/* Nobody reads an availability she can no longer offer,
                        so the row would only dead-end her — but the fact
                        that decides it is "does she work for ANYONE", not
                        `onboarding.isPastMember`. `carer_availability`
                        carries no household id: it is ONE availability
                        shared across every family, and `isPastMember`
                        answers only for the household the switcher
                        resolved. A nanny with one ended family and one live
                        one reads as a past member whenever the ended one
                        resolves, and this row was hidden from her while she
                        was still working four days a week. Household
                        holidays and My pay stay either way: they still show
                        her something of her own. */}
                    {hasActiveMembership ? (
                      <SettingsNavRow
                        testID="settings-manage-availability"
                        label={t('household:availability.manageTitle')}
                        icon={CalendarClock}
                        tone="schedule"
                        onPress={() =>
                          router.push('/settings/availability' as Href)
                        }
                      />
                    ) : null}
                    {/* Same reasoning as Availability above, and the same
                        fact underneath: `POST /v1/time-off` is user-scoped —
                        time off is requested by the PERSON, not by one
                        household. A nanny with no live family anywhere would
                        only dead-end here; the two-family nanny needs this
                        row to book a week off from the family she still
                        works for. ponytail: TimeOffScreen's OWN refusal
                        still reads `onboarding.isPastMember`, so she reaches
                        it and is told read-only when the ended household is
                        the resolved one. That gate wants the same fact this
                        row now uses. */}
                    {hasActiveMembership ? (
                      <SettingsNavRow
                        testID="settings-request-time-off"
                        label={t('timeOff:screenTitle')}
                        icon={CalendarOff}
                        tone="schedule"
                        onPress={() =>
                          router.push('/settings/time-off' as Href)
                        }
                      />
                    ) : null}
                    {/* Nanny only (helpers never had it); ungated by
                        membership — still hers to read. */}
                    {onboarding.role === SETUP_ROLES.NANNY ? (
                      <SettingsNavRow
                        testID="settings-household-holidays"
                        label={t('household:holidays.manageTitle')}
                        icon={PartyPopper}
                        tone="schedule"
                        onPress={() =>
                          router.push('/settings/household-holidays' as Href)
                        }
                      />
                    ) : null}
                  </Card>
                </Section>
              ) : null}

              {/* Nanny only — a helper has no access to pay at all
                  (docs/TIER0-CX-SPEC.md §8 "Helper role"). */}
              {onboarding.role === SETUP_ROLES.NANNY ? (
                <Section
                  title={t('settings:groups.pay')}
                  testID="settings-pay-section"
                >
                  <Card tone="default" className="overflow-hidden p-0">
                    <SettingsNavRow
                      testID="settings-my-pay"
                      label={t('settings:rows.payAndRate')}
                      icon={Banknote}
                      tone="hours"
                      value={t('settings:rows.payInHours')}
                      onPress={() => router.push('/settings/my-pay' as Href)}
                    />
                  </Card>
                </Section>
              ) : null}
            </>
          ) : null}

          <Section
            title={t('settings:account')}
            first={!showHouseholdSection}
            testID="settings-account-section"
          >
            <Card tone="default" className="overflow-hidden p-0">
              <SettingsNavRow
                testID="settings-name-row"
                label={t('settings:name.label')}
                icon={User}
                tone="brand"
                value={savedName || undefined}
                valuePending={profile.isPending}
                onPress={() => router.push('/settings/edit-name' as Href)}
              />
              <SettingsNavRow
                testID="settings-notifications"
                label={t('settings:notifications')}
                icon={Bell}
                tone="brand"
                onPress={() => router.push('/settings/notifications' as Href)}
              />
              <SettingsNavRow
                testID="settings-time"
                label={t('settings:time.menuLabel')}
                icon={Clock}
                tone="brand"
                onPress={() => router.push('/settings/time' as Href)}
              />
              {/* OUTSIDE every role arm on purpose — every role can be
                  invited by a second family (a carer working for two
                  households, a co-parent joining one). Without this row that
                  invite code has nowhere to be typed: `/onboarding/code` is
                  sealed off the moment `useIsOnboarded` says onboarded. */}
              <SettingsNavRow
                testID="settings-join-household"
                label={t('settings:rows.joinAnotherFamily')}
                icon={KeyRound}
                tone="brand"
                onPress={() => router.push('/settings/join-household' as Href)}
              />
            </Card>
          </Section>

          <Section
            title={t('settings:language')}
            testID="settings-language-section"
          >
            <View
              className="flex-row rounded-chip p-1"
              style={{ backgroundColor: colors.chip.plum }}
            >
              {SUPPORTED_LANGUAGES.map(lang => {
                const selected = lang === language;
                return (
                  <AnimatedPressable
                    key={lang}
                    testID={`settings-language-${lang}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => handleLanguageChange(lang)}
                    style={{ flex: 1, minHeight: spacing.minTouchTarget }}
                  >
                    <View
                      className={cn(
                        'flex-1 items-center justify-center rounded-chip',
                        selected && 'bg-primary'
                      )}
                    >
                      <Small
                        className={cn(
                          'font-semibold',
                          selected
                            ? 'text-primary-foreground'
                            : 'text-foreground'
                        )}
                      >
                        {t(`settings:languageNames.${lang}`)}
                      </Small>
                    </View>
                  </AnimatedPressable>
                );
              })}
            </View>
          </Section>

          <Section title={t('settings:legal')} testID="settings-legal-section">
            <Card tone="default" className="overflow-hidden p-0">
              <SettingsExternalRow
                testID="settings-privacy"
                label={t('settings:privacyPolicy')}
                icon={Shield}
                tone="people"
                onPress={() => void openExternalUrl(PRIVACY_URL)}
              />
              <SettingsExternalRow
                testID="settings-terms"
                label={t('settings:termsOfService')}
                icon={FileText}
                tone="people"
                onPress={() => void openExternalUrl(TERMS_URL)}
              />
              <SettingsExternalRow
                testID="settings-get-help"
                label={t('settings:getHelp')}
                icon={HelpCircle}
                tone="people"
                onPress={() => void openExternalUrl(HELP_URL)}
              />
            </Card>
          </Section>
        </View>

        <Button
          testID="settings-sign-out"
          variant="outline"
          className="mt-8"
          onPress={() => void signOut()}
        >
          <Text>{t('settings:signOut')}</Text>
        </Button>

        {/* Delete-account confirm hosts a required email Input — must use
            BottomSheetBase (keyboard-aware), never AlertDialog. AlertDialog
            has no KeyboardAvoidingView/ScrollView; on device the keyboard
            covers Cancel + confirm and the flow is uncompletable (App Store
            Guideline 5.1.1(v)). Same migration as ReopenWeekDialog. */}
        <Button
          testID="settings-delete-account"
          variant="ghost"
          className="mt-4"
          onPress={() => setDeleteOpen(true)}
        >
          <Text className="text-error-inline-text">
            {t('settings:deleteAccount')}
          </Text>
        </Button>

        <Small
          testID="settings-app-version"
          className="mt-4 text-center text-muted-foreground"
        >
          {t('settings:appVersion', { version: appVersion })}
        </Small>

        <BottomSheetBase
          sheetId="settings-delete-account"
          visible={deleteOpen}
          onDismiss={() => setDeleteOpen(false)}
          fitContent
          showCloseButton
        >
          <View
            className="gap-4 pb-4"
            style={{ paddingHorizontal: SCREEN_CONTENT_STYLE.padding }}
          >
            <H3>{t('settings:deleteAccountConfirmTitle')}</H3>
            <Body className="text-muted-foreground">
              {t('settings:deleteAccountConfirmBody')}
            </Body>
            <View className="gap-1">
              <Body className="text-muted-strong">
                • {t('settings:deleteAccountConsequenceAccount')}
              </Body>
              <Body className="text-muted-strong">
                •{' '}
                {/* Literal `t()` per branch, never a ternary INSIDE `t(...)`
                    — the second key is invisible to the locale-key guard that
                    way (the same trap `ClockInBlockedCard` names). */}
                {activeCarers.length > 0
                  ? t('settings:deleteAccountConsequenceKeeps', {
                      names: carerNames,
                    })
                  : t('settings:deleteAccountConsequenceKeepsGeneric')}
              </Body>
              {showCarerDeleteConsequences ? (
                <>
                  <Body
                    testID="settings-delete-consequence-carer"
                    className="text-muted-strong"
                  >
                    •{' '}
                    {t('settings:deleteAccountConsequenceCarer', {
                      count: activeCarers.length,
                      names: carerNames,
                    })}
                  </Body>
                  <Body
                    testID="settings-delete-consequence-approval"
                    className="text-muted-strong"
                  >
                    • {t('settings:deleteAccountConsequenceApproval')}
                  </Body>
                </>
              ) : null}
            </View>
            {accountEmail ? (
              <View className="gap-2">
                <Small className="text-muted-foreground">
                  {t('settings:deleteAccountTypeEmail')}
                </Small>
                <Input
                  testID="settings-delete-confirm-email"
                  accessibilityLabel={t('settings:deleteAccountTypeEmail')}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  value={deleteConfirmEmail}
                  onChangeText={setDeleteConfirmEmail}
                  placeholder={accountEmail}
                />
              </View>
            ) : null}
            <View className="gap-2">
              <Button variant="outline" onPress={() => setDeleteOpen(false)}>
                <Text>{t('settings:deleteAccountCancel')}</Text>
              </Button>
              <Button
                testID="settings-delete-account-confirm"
                variant="destructive"
                disabled={
                  isDeletingAccount ||
                  (accountEmail.length > 0 && !deleteUnlocked)
                }
                onPress={() => void confirmDeleteAccount()}
              >
                <Text>{t('settings:deleteAccountConfirm')}</Text>
              </Button>
            </View>
          </View>
        </BottomSheetBase>

        {/* Dev-only entry point to the verification cockpit. */}
        {__DEV__ ? (
          <AnimatedPressable
            testID="settings-debug-link"
            onPress={() => router.push('/debug' as Href)}
          >
            <Body className="mt-6 text-primary">
              Debug / verification cockpit
            </Body>
          </AnimatedPressable>
        ) : null}
      </ScrollView>
    </View>
  );
}
