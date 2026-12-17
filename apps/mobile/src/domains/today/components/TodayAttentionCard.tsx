/**
 * @module domains/today/components/TodayAttentionCard
 *
 * Direction C's "one action card". Picks the SAME headline
 * `NeedsAttentionCard` picks (same kinds filtered out, same order) and
 * gives two kinds a C presentation:
 *
 * - `submitted_week` (parent): "Approve the week" with the hours, and the
 *   gross + rate ONLY when the week's earnings are `ok` (docs/11-MONEY.md
 *   §3/§4 — never a £0.00, never a figure while loading). The CTA opens the
 *   Hours week; review there stays the gate.
 * - `pending_shift` (nanny): inline Accept / Decline with the same mutations
 *   and the same decline confirm as `ShiftDetailScreen`. The card still opens
 *   the shift.
 *
 * Every other kind renders the unchanged `NeedsAttentionCard`. The count
 * logic ("and N more", "See all") is the same filter as that card's; both read
 * the Inbox's `useInboxOnYouCount`.
 *
 * Items span EVERY household (Pattern A), so zone, currency and family name
 * come from the item's own household, never `useActiveHousehold()`.
 */
import { type Href, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { RestrictedActionButton } from '@/src/components/custom/RestrictedActionButton';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/src/components/ui/alert-dialog';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import { InlineError } from '@/src/components/ui/inline-error';
import { Text } from '@/src/components/ui/text';
import {
  Body,
  Figure28,
  H3,
  MetadataLabel,
  Small,
} from '@/src/components/ui/typography';
import { NeedsAttentionCard, useInboxItems } from '@/src/domains/inbox';
import {
  bucketOf,
  type InboxItem,
} from '@/src/domains/inbox/utils/buildInboxItems';
import {
  deadlineForItem,
  hrefForItem,
  subtitleForItem,
  titleForItem,
} from '@/src/domains/inbox/utils/inboxItemCopy';
import { formatDuration } from '@/src/domains/timesheet/utils/duration';
import {
  formatWeekRangeLabel,
  getWeekDates,
} from '@/src/domains/timesheet/utils/week';
import { useAcceptShift } from '@/src/hooks/mutations/useAcceptShift';
import { useDeclineShift } from '@/src/hooks/mutations/useDeclineShift';
import { useActiveHousehold } from '@/src/hooks/queries/useActiveHousehold';
import { useCanWriteHousehold } from '@/src/hooks/queries/useCanWriteHousehold';
import { useHouseholdLookup } from '@/src/hooks/queries/useHouseholdById';
import { useWeekTimesheet } from '@/src/hooks/queries/useWeekTimesheet';
import { getLocalizedErrorMessage } from '@/src/lib/errorLocalization';
import { formatMoney } from '@/src/lib/money';
import { usePinnedTone } from './PinnedSlot';

type SubmittedWeek = Extract<InboxItem, { kind: 'submitted_week' }>;
type PendingShift = Extract<InboxItem, { kind: 'pending_shift' }>;

/** Kinds with their own Today card — same list as `NeedsAttentionCard`. */
function isOwnCardKind(kind: InboxItem['kind']): boolean {
  return (
    kind === 'pending_pattern' ||
    kind === 'terms_proposal' ||
    // Today keeps its dedicated EmergencyContactPromptCard: headline-excluded
    // only; the count below is the shared on-you count, which includes it.
    kind === 'emergency_contact_missing'
  );
}

/** "· N more" + "See all" — identical wording and count to NeedsAttentionCard. */
function MoreAndSeeAll({ total }: { total: number }) {
  const { t } = useTranslation('inbox');
  const router = useRouter();
  const moreCount = total - 1;
  if (moreCount <= 0) return null;
  return (
    <>
      <Body className="text-muted-foreground">
        {t('needsAttentionCard.moreItems', { count: moreCount })}
      </Body>
      <Button
        testID="today-needs-attention-see-all"
        variant="ghost"
        onPress={() => router.push('/inbox' as Href)}
      >
        <Text className="font-medium">
          {t('needsAttentionCard.seeAll', { count: total })}
        </Text>
      </Button>
    </>
  );
}

/** The family the item belongs to — only once she has more than one. */
function FamilyLabel({ householdId }: { householdId: string }) {
  const { households } = useActiveHousehold();
  const { nameFor } = useHouseholdLookup();
  const name = nameFor(householdId);
  if (households.length <= 1 || !name) return null;
  return (
    <Small testID="today-attention-family" className="text-muted-strong">
      {name}
    </Small>
  );
}

/** One rate when every non-overtime line agrees; otherwise none is honest. */
function singleRateMinor(
  lines: ReadonlyArray<{ rate_minor: number; multiplier: number | null }>
): number | null {
  const rates = new Set(
    lines.filter(line => line.multiplier === null).map(line => line.rate_minor)
  );
  const [only] = [...rates];
  return rates.size === 1 && only !== undefined && only > 0 ? only : null;
}

function ApproveWeekCard({
  item,
  total,
}: {
  item: SubmittedWeek;
  total: number;
}) {
  const { t: tToday } = useTranslation('today');
  const tone = usePinnedTone();
  const router = useRouter();
  const week = useWeekTimesheet(item.householdId, item.weekStart);
  const sheet = week.isError
    ? undefined
    : (week.data ?? []).find(row => row.id === item.id);
  const earnings = sheet?.earnings;
  const ok = earnings?.status === 'ok' ? earnings : null;
  const amount = ok ? formatMoney(ok.gross_minor, ok.currency) : null;
  const rateMinor = ok ? singleRateMinor(ok.lines) : null;

  return (
    <Card
      testID="today-needs-attention-card"
      tone={tone}
      className="gap-3 p-5.5"
    >
      <View className="flex-row items-baseline justify-between gap-3">
        <H3 className="flex-1">{tToday('approveWeek.title')}</H3>
        <MetadataLabel testID="today-approve-week-range">
          {formatWeekRangeLabel(getWeekDates(item.weekStart))}
        </MetadataLabel>
      </View>
      <FamilyLabel householdId={item.householdId} />
      <View className="flex-row flex-wrap gap-6">
        <View>
          <Figure28 testID="today-approve-week-hours" tabular>
            {formatDuration(item.totalMinutes)}
          </Figure28>
          {item.carerDisplayName ? (
            <Small className="text-muted-strong">
              {tToday('approveWeek.fromCarer', { name: item.carerDisplayName })}
            </Small>
          ) : null}
        </View>
        {amount && ok ? (
          <View>
            <Figure28 testID="today-approve-week-amount" tabular>
              {amount}
            </Figure28>
            {rateMinor !== null ? (
              <Small
                testID="today-approve-week-rate"
                className="text-muted-strong"
              >
                {tToday('approveWeek.atRate', {
                  rate: formatMoney(rateMinor, ok.currency),
                })}
              </Small>
            ) : null}
          </View>
        ) : null}
      </View>
      <Button
        testID="today-needs-attention-cta"
        size="lg"
        className="w-full"
        onPress={() => router.push(hrefForItem(item))}
      >
        <Text className="font-medium">{tToday('approveWeek.cta')}</Text>
      </Button>
      <MoreAndSeeAll total={total} />
    </Card>
  );
}

function PendingShiftCard({
  item,
  total,
}: {
  item: PendingShift;
  total: number;
}) {
  const { t } = useTranslation('inbox');
  const { t: tToday } = useTranslation('today');
  const { t: tSchedule } = useTranslation('schedule');
  const { t: tCommon } = useTranslation('common');
  const { t: tErrors } = useTranslation('errors');
  const tone = usePinnedTone();
  const router = useRouter();
  const { timeZoneFor } = useHouseholdLookup();
  const timeZone = timeZoneFor(item.householdId);
  const acceptShift = useAcceptShift();
  const declineShift = useDeclineShift();
  const canWrite = useCanWriteHousehold(item.householdId);
  const closedReason =
    !canWrite.isLoading && !canWrite.canWrite
      ? tCommon('householdClosedReason')
      : null;
  const [declineOpen, setDeclineOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deadline = deadlineForItem(item, t, timeZone, Date.now());
  const busy =
    acceptShift.isPending || declineShift.isPending || canWrite.isLoading;

  const run = (write: Promise<unknown>) => {
    setError(null);
    write.catch((err: unknown) => {
      setError(getLocalizedErrorMessage(err, tErrors));
    });
  };

  return (
    <Card
      testID="today-needs-attention-card"
      tone={tone}
      className="gap-3 p-5.5"
    >
      <H3>{titleForItem(item, t, timeZone)}</H3>
      <FamilyLabel householdId={item.householdId} />
      {deadline ? (
        <MetadataLabel className="text-error-inline-text">
          {deadline}
        </MetadataLabel>
      ) : null}
      <Small className="text-muted-strong">
        {subtitleForItem(item, t, timeZone, Date.now())}
      </Small>
      <View className="flex-row gap-3">
        <View className="flex-1">
          <RestrictedActionButton
            testID="today-pending-shift-accept"
            label={tSchedule('detail.accept')}
            reason={closedReason}
            disabled={busy}
            className="w-full"
            onPress={() => run(acceptShift.mutateAsync({ shiftId: item.id }))}
          />
        </View>
        <View className="flex-1">
          <RestrictedActionButton
            testID="today-pending-shift-decline"
            variant="secondary"
            label={tToday('shiftDetail.declineCta')}
            reason={closedReason}
            disabled={busy}
            className="w-full"
            onPress={() => setDeclineOpen(true)}
          />
        </View>
      </View>
      {error ? (
        <InlineError testID="today-pending-shift-error" message={error} />
      ) : null}
      <Button
        testID="today-needs-attention-cta"
        variant="ghost"
        className="self-start px-0"
        onPress={() => router.push(hrefForItem(item))}
      >
        <Text className="font-medium">{t('items.pendingShift.cta')}</Text>
      </Button>
      <MoreAndSeeAll total={total} />
      <AlertDialog open={declineOpen} onOpenChange={setDeclineOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {tToday('shiftDetail.declineConfirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {tToday('shiftDetail.declineConfirmBody')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              testID="today-pending-shift-decline-cancel"
              onPress={() => setDeclineOpen(false)}
            >
              <Text>{tToday('shiftDetail.declineConfirmCancel')}</Text>
            </AlertDialogCancel>
            <AlertDialogAction
              testID="today-pending-shift-decline-confirm"
              onPress={() => {
                setDeclineOpen(false);
                run(declineShift.mutateAsync({ shiftId: item.id }));
              }}
            >
              <Text>{tToday('shiftDetail.declineConfirmConfirm')}</Text>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export function TodayAttentionCard() {
  const { items: allItems, isLoading } = useInboxItems();
  // Same definition as `useInboxOnYouCount` (== tab badge == Inbox "On you"),
  // computed from the items already read here so this card never opens a
  // second subscription. Waiting kinds never headline.
  const onYou = allItems.filter(item => bucketOf(item) === 'on_you');
  const onYouCount = isLoading ? undefined : onYou.length;
  const items = onYou.filter(item => !isOwnCardKind(item.kind));
  const headline = isLoading || onYouCount === undefined ? undefined : items[0];
  // Loading, empty, or any other kind: the unchanged card decides (it
  // renders nothing while loading or empty).
  if (headline?.kind === 'submitted_week') {
    return <ApproveWeekCard item={headline} total={onYouCount ?? 0} />;
  }
  if (headline?.kind === 'pending_shift') {
    return <PendingShiftCard item={headline} total={onYouCount ?? 0} />;
  }
  return <NeedsAttentionCard />;
}
