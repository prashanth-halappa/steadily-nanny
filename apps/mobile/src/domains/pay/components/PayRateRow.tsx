/**
 * @module domains/pay/components/PayRateRow
 *
 * Direction C: the one-line rate summary at the top of Hours & pay —
 * `Rate · £18.00/hr · [Agreed]`. An ADDITIONAL door into the existing pay
 * screens; it owns no write and replaces no Settings row.
 *
 * Context is the WEEK's, never the active household's (CLAUDE.md "Household
 * context vs entity context"): the caller passes the timesheet's household
 * and carer, and the currency comes from the arrangement row itself.
 *
 * Same derivations as the pay screens, not a re-implementation:
 * `payTermsState` decides what terms exist (a future-dated row is still a
 * rate), `resolveTermsAgreement` decides agreed vs grandfathered. A pending
 * read states nothing: no figure while terms load, no pill while proposals
 * load or fail (never "Agreed" unproven), never "£0.00" for "no terms".
 */
import { type Href, useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { SkeletonShimmer } from '@/src/components/ui/skeleton-shimmer';
import {
  StatusPill,
  type StatusPillProps,
} from '@/src/components/ui/status-pill';
import { Body, Small } from '@/src/components/ui/typography';
import { useCurrentPayArrangement } from '@/src/hooks/queries/useCurrentPayArrangement';
import { useHouseholdById } from '@/src/hooks/queries/useHouseholdById';
import { usePayArrangementHistory } from '@/src/hooks/queries/usePayArrangementHistory';
import {
  findOpenTermsProposal,
  useTermsProposals,
} from '@/src/hooks/queries/useTermsProposals';
import { localDateInZone } from '@/src/lib/localDate';
import { formatRate } from '@/src/lib/money';
import { proposalReviewHref } from '@/src/lib/notificationRouteMap';
import { useElevation } from '~/lib/design-tokens/elevation';
import { formatDisplayDateWithWeekday } from '../utils/payArrangementForm';
import { payTermsState } from '../utils/payTermsState';
import { resolveTermsAgreement } from '../utils/termsAgreement';

/** 44pt touch floor. */
const ROW_MIN_HEIGHT = 44;

export interface PayRateRowProps {
  householdId: string;
  carerId: string | null;
  viewerRole: 'parent' | 'nanny';
  /** False for helpers and past members: no CTA, no tap into the parent
   * pay screen (which renders "not available" for them). */
  canEdit: boolean;
  /** Nanny copy: the family whose rate it is. */
  familyName?: string | null;
  /** Parent copy: the carer a sent round is waiting on. */
  carerName?: string | null;
  departed?: boolean;
  testID?: string;
}

export function PayRateRow(props: PayRateRowProps) {
  // Hooks can't be conditional; the inner component only mounts with a carer.
  if (!props.carerId || props.departed) return null;
  return <PayRateRowInner {...props} carerId={props.carerId} />;
}

function PayRateRowInner({
  householdId,
  carerId,
  viewerRole,
  canEdit,
  familyName,
  carerName,
  testID = 'hours-rate-row',
}: PayRateRowProps & { carerId: string }) {
  const { t } = useTranslation('hours');
  const router = useRouter();
  const elevation = useElevation();
  const current = useCurrentPayArrangement(householdId, carerId);
  const history = usePayArrangementHistory(householdId, carerId);
  const proposals = useTermsProposals(householdId, carerId);
  const { household } = useHouseholdById(householdId);
  // ponytail: UTC until the household resolves; only shifts the
  // scheduled-vs-in-effect boundary by a day around midnight.
  const todayISO = localDateInZone(household?.timezone ?? 'UTC');

  const openProposal = proposals.isPending
    ? undefined
    : findOpenTermsProposal(proposals.data);
  const terms = payTermsState({
    current: current.data,
    history: history.data,
    openProposal,
    todayISO,
  });
  const arrangement = terms.shown;

  const label = t('rateRow.label');
  let content: ReactNode;
  let a11y = label;
  let onPress: (() => void) | undefined;

  if (current.isPending || history.isPending) {
    content = (
      <SkeletonShimmer testID={`${testID}-skeleton`} width={72} height={16} />
    );
  } else if (current.isError || history.isError) {
    const message = t('rateRow.couldntLoad');
    a11y = `${label}, ${message}`;
    content = (
      <View className="flex-shrink flex-row items-center gap-3">
        <Small className="flex-shrink text-muted-foreground">{message}</Small>
        <Pressable
          testID={`${testID}-retry`}
          accessibilityRole="button"
          accessibilityLabel={t('rateRow.retry')}
          hitSlop={12}
          onPress={() => {
            void current.refetch();
            void history.refetch();
          }}
        >
          <Small weight="bold" className="text-primary">
            {t('rateRow.retry')}
          </Small>
        </Pressable>
      </View>
    );
  } else if (!arrangement) {
    if (viewerRole === 'parent' && canEdit) {
      const cta = t('rateRow.setRate');
      a11y = `${label}, ${cta}`;
      content = (
        <Pressable
          testID={`${testID}-cta`}
          accessibilityRole="button"
          accessibilityLabel={cta}
          hitSlop={12}
          onPress={() => router.push(`/settings/pay/setup/${carerId}` as Href)}
        >
          <Small weight="bold" className="text-primary">
            {cta}
          </Small>
        </Pressable>
      );
    } else {
      const message =
        viewerRole === 'nanny'
          ? t('rateRow.noRateNanny', { family: familyName ?? '' })
          : t('rateRow.noRateParent');
      a11y = `${label}, ${message}`;
      content = (
        <Small className="flex-shrink text-muted-foreground">{message}</Small>
      );
    }
  } else {
    const amount = formatRate(arrangement.rate_minor, arrangement.currency);
    const pill = proposals.isPending || proposals.isError ? null : pillFor();
    a11y = [label, amount, pill?.label].filter(Boolean).join(', ');
    content = (
      <View className="flex-shrink flex-row items-center gap-2">
        <Body testID={`${testID}-amount`} weight="bold" tabular>
          {amount}
        </Body>
        {pill ? (
          <StatusPill
            testID={`${testID}-pill`}
            variant={pill.variant}
            label={pill.label}
          />
        ) : null}
      </View>
    );
    if (viewerRole === 'nanny') {
      // A round waiting on her opens that round; otherwise My pay.
      const waiting =
        openProposal?.direction === 'parent'
          ? proposalReviewHref({ proposalId: openProposal.id })
          : null;
      onPress = () => router.push((waiting ?? '/settings/my-pay') as Href);
    } else if (canEdit) {
      onPress = () => router.push(`/settings/pay/${carerId}` as Href);
    }
  }

  function pillFor(): {
    variant: StatusPillProps['variant'];
    label: string;
  } | null {
    if (!arrangement) return null;
    if (openProposal) {
      // `direction` is who authored the open round; the other side owes it.
      const waitingOnViewer =
        (openProposal.direction === 'parent') === (viewerRole === 'nanny');
      // Hoisted: the i18n key extractor reads the first string literal inside
      // `t(` as the key, so a comparison in its args reads as a key.
      const otherSide =
        (viewerRole === 'parent' ? carerName : familyName) ?? '';
      return {
        variant: 'pending',
        label: waitingOnViewer
          ? t('rateRow.waitingForYou')
          : t('rateRow.waitingFor', {
              name: otherSide,
            }),
      };
    }
    const changeFrom =
      terms.scheduled?.valid_from ??
      (terms.kind === 'startsLater' ? arrangement.valid_from : null);
    if (changeFrom) {
      return {
        variant: 'cancelled',
        label: t('rateRow.changesOn', {
          date: formatDisplayDateWithWeekday(changeFrom),
        }),
      };
    }
    return resolveTermsAgreement(arrangement, proposals.data, history.data, t)
      .kind === 'agreed'
      ? { variant: 'confirmed', label: t('rateRow.agreed') }
      : { variant: 'cancelled', label: t('rateRow.notAgreed') };
  }

  return (
    <Pressable
      testID={testID}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={a11y}
      onPress={onPress}
      disabled={!onPress}
      className="flex-row items-center gap-3 rounded-row bg-card px-4 py-3"
      style={[{ minHeight: ROW_MIN_HEIGHT }, elevation.row]}
    >
      <Small className="flex-1 text-muted-foreground">{label}</Small>
      {content}
    </Pressable>
  );
}
