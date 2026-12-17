/**
 * @module domains/today/components/TodayCoverage
 *
 * One parent coverage surface — need-centric headline, shift-centric plan lines
 * below. T4 on the bare ground except gap (`attention`) and live (`live`) cards.
 * The SplitTrack day bar sits with those plan lines in both booked and gap
 * states so the day's coverage shape stays visible above the plan sentences.
 *
 * This card has ONE look — no quiet second rung, no per-card emphasis prop,
 * and deliberately no `usePinnedTone()`: its own state machine already
 * decides gap (attention) vs routine (default), so asking the slot as well
 * would let two answers disagree. A gap it renders is a gap that owns Today's
 * pinned slot: a parent's `uncoveredCare` can only ever lose the slot to
 * nanny-only rungs (`termsBlocked`, `overdue`, a running clock), so the
 * promoted look is the only look it needs. On an ordinary day the ROUTINE
 * surface owns the slot too (`slotOccupant: 'coverage'`) — at default tone.
 * `TodayScreen` skips the FEED mount entirely in either case.
 *
 * `footer` is where the handoff chips fold in on the parent side (#9's
 * merge) — under the plan lines, in every non-loading state, the failed read
 * included.
 *
 * `error` is a real state here, not a silent `null`: this surface owns the
 * parent's slot, so a withheld read has to SAY it was withheld rather than
 * render as a quiet day (docs/CROSS-CUTTING-DEFECT-PATTERNS.md §B).
 */
import type { Child } from '@steadily-nanny/shared-types/schemas/child.schema';
import { type Href, useRouter } from 'expo-router';
import { AlertCircle } from 'lucide-react-native';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { InlineRetry } from '@/src/components/custom/InlineRetry';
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
import { Card } from '@/src/components/ui/card';
import { IconChip } from '@/src/components/ui/icon-chip';
import { InlineError } from '@/src/components/ui/inline-error';
import { LiveDot } from '@/src/components/ui/live-dot';
import { PersonAvatar } from '@/src/components/ui/person-avatar';
import { SplitTrack } from '@/src/components/ui/split-track';
import { StatusPill } from '@/src/components/ui/status-pill';
import {
  Caption,
  H3,
  H4,
  MetadataLabel,
  Small,
} from '@/src/components/ui/typography';
import { useHouseholdCarers } from '@/src/domains/schedule/hooks/useHouseholdCarers';
import { resolveCarerName } from '@/src/domains/schedule/utils/memberDisplayName';
import { localDateToWeekday } from '@/src/domains/schedule/utils/shiftGrouping';
import {
  describeAskCause,
  describeUncoveredCause,
  inferAskState,
  inferUncoveredCauseDetail,
} from '@/src/domains/schedule/utils/uncoveredDisplay';
import { formatClockTime } from '@/src/domains/timesheet/utils/duration';
import { useCreateParentCover } from '@/src/hooks/mutations/useCreateParentCover';
import { useWithdrawCoverAsk } from '@/src/hooks/mutations/useWithdrawCoverAsk';
import { useCanWriteHousehold } from '@/src/hooks/queries/useCanWriteHousehold';
import { useDayThread } from '@/src/hooks/queries/useDayThread';
import { useHouseholdMembers } from '@/src/hooks/queries/useHouseholdMembers';
import { useRestrictedAction } from '@/src/hooks/queries/useRestrictedAction';
import { useShiftsRange } from '@/src/hooks/queries/useShiftsRange';
import { getLocalizedErrorMessage } from '@/src/lib/errorLocalization';
import { addLocalDays, localDateInZone } from '@/src/lib/localDate';
import { utcIsoToWallClockHHMM, wallClockToUtcIso } from '@/src/lib/wallClock';
import { spacing } from '~/lib/design-tokens/spacing';
import { useThemeColors } from '~/lib/design-tokens/useThemeColors';
import {
  gapEscalationHours,
  type PlanLine,
  useTodayCoverage,
} from '../hooks/useTodayCoverage';

interface TodayCoverageProps {
  householdId: string;
  timeZone: string;
  /** Household `week_starts_on` — threaded through to `useTodayCoverage`'s
   * week-entries query so it reads the household's own business week. */
  weekStartsOn: number;
  householdChildren: readonly Child[];
  /** Rendered at the bottom of every non-loading state — the parent-side
   * handoff-chips fold. */
  footer?: ReactNode;
}

function childName(childId: string, children: readonly Child[]): string {
  return children.find(c => c.id === childId)?.name ?? '';
}

function carerFirstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/**
 * Direction C's parent status hero for the live line: "{carer} is with
 * {children}" / "since 8:02 · until 17:00". Apricot (`live`) because a
 * clock is running; no elapsed timer on the parent side.
 */
export function PlanLineView({
  line,
  timeZone,
  childNameFor,
}: {
  line: PlanLine;
  timeZone: string;
  childNameFor: (childId: string) => string;
}) {
  const { t } = useTranslation('today');
  const testId = line.shiftId
    ? `today-coverage-plan-${line.shiftId}`
    : `today-coverage-plan-${line.key}`;

  if (line.kind === 'live' && line.startsAt) {
    const children = (line.childIds ?? [])
      .map(childNameFor)
      .filter(name => name.length > 0)
      .join(', ');
    const since = formatClockTime(line.liveSince ?? line.startsAt, timeZone);
    return (
      <Card tone="live" className="flex-row items-center gap-3 p-5.5">
        <PersonAvatar name={line.name} size="md" />
        <View className="flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <LiveDot testID={`${testId}-dot`} />
            <H4 testID={testId} className="flex-1">
              {children
                ? t('coverage.plan.isWith', { name: line.name, children })
                : t('coverage.plan.isHere', { name: line.name })}
            </H4>
          </View>
          <Small testID={`${testId}-times`} className="text-muted-strong">
            {line.endsAt
              ? t('coverage.plan.sinceUntil', {
                  since,
                  until: formatClockTime(line.endsAt, timeZone),
                })
              : t('coverage.plan.sinceOnly', { since })}
          </Small>
        </View>
      </Card>
    );
  }

  if (line.kind === 'parentCover' && line.startsAt && line.endsAt) {
    return (
      <Caption testID={testId} className="text-muted-foreground">
        {t('coverage.plan.youCovering', {
          start: formatClockTime(line.startsAt, timeZone),
          end: formatClockTime(line.endsAt, timeZone),
        })}
      </Caption>
    );
  }

  if (line.kind === 'finished') {
    return (
      <Caption testID={testId} className="text-muted-foreground">
        {line.leftAt && line.durationLabel
          ? t('coverage.plan.left', {
              name: line.name,
              time: formatClockTime(line.leftAt, timeZone),
              duration: line.durationLabel,
            })
          : line.detail}
      </Caption>
    );
  }

  if (line.kind === 'arriving' && line.arrivingMinutes != null) {
    return (
      <Caption testID={testId} className="text-muted-foreground">
        {t('coverage.plan.arrivingIn', { count: line.arrivingMinutes })}
      </Caption>
    );
  }

  if (line.kind === 'booked' && line.startsAt && line.endsAt) {
    return (
      <View testID={testId} className="flex-row flex-wrap items-center gap-2">
        <Caption>
          {t('coverage.plan.booked', {
            name: line.name,
            start: formatClockTime(line.startsAt, timeZone),
            end: formatClockTime(line.endsAt, timeZone),
          })}
        </Caption>
        {line.confirmation ? (
          <StatusPill
            variant={
              line.confirmation === 'confirmed' ? 'confirmed' : 'pending'
            }
            label={
              line.confirmation === 'confirmed'
                ? t('coverage.status.confirmed')
                : t('coverage.status.waiting')
            }
          />
        ) : null}
      </View>
    );
  }

  return (
    <Caption testID={testId} className="text-muted-foreground">
      {line.detail}
    </Caption>
  );
}

export function TodayCoverage({
  householdId,
  timeZone,
  weekStartsOn,
  householdChildren,
  footer,
}: TodayCoverageProps) {
  const { t } = useTranslation('today');
  const { t: tSchedule } = useTranslation('schedule');
  const { t: tError } = useTranslation('errors');
  const { t: tCommon } = useTranslation('common');
  const router = useRouter();
  const colors = useThemeColors();
  const state = useTodayCoverage(householdId, timeZone, weekStartsOn);
  const [withdrawConfirmOpen, setWithdrawConfirmOpen] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const carersQuery = useHouseholdCarers(householdId);
  const membersQuery = useHouseholdMembers(householdId);
  const createCover = useCreateParentCover();
  const withdrawCoverAsk = useWithdrawCoverAsk();
  // §7 — the same server gate `createExtraShift` consults for a co-parent
  // under `approval_mode='owner_only'` (`ApprovalGateAction: 'extra_shift'`).
  // `createParentCover` ("I've got it") is NOT gated server-side, so it stays
  // unrestricted here on purpose.
  const askCoverRestriction = useRestrictedAction({
    householdId,
    action: tSchedule('cover.restrictedActionAskCover'),
  });
  const withdrawAskRestriction = useRestrictedAction({
    householdId,
    action: tSchedule('cover.restrictedActionWithdrawAsk'),
  });
  // The household-closed gate — orthogonal to the owner_only restrictions
  // above (those are about WHO among current members may act; this is
  // about whether the reader is even still an active member of this
  // household). Fails toward WAIT: `closedReason` stays null while unknown,
  // matching `useRestrictedAction`'s own "unknown resolves unrestricted"
  // stance, so a button never flickers disabled while the read settles.
  const canWriteHousehold = useCanWriteHousehold(householdId);
  const closedReason =
    !canWriteHousehold.isLoading && !canWriteHousehold.canWrite
      ? tCommon('householdClosedReason')
      : null;

  const localDate = localDateInZone(timeZone);
  const tomorrow = addLocalDays(localDate, 1);
  const from = wallClockToUtcIso(localDate, '00:00', timeZone);
  const to = wallClockToUtcIso(tomorrow, '00:00', timeZone);
  const shiftsQuery = useShiftsRange(householdId, from, to);
  const dayThread = useDayThread(householdId, localDate);

  const runningLateLines = useMemo(() => {
    const events = dayThread.data ?? [];
    const shifts = shiftsQuery.data ?? [];
    const members = membersQuery.data ?? [];
    return events
      .filter(
        event => event.event_type === 'running_late' && event.shift_id != null
      )
      .map(event => {
        const shift = shifts.find(s => s.id === event.shift_id);
        const member = members.find(m => m.user_id === shift?.carer_id);
        const name = carerFirstName(
          resolveCarerName(member, t('carerFallback'))
        );
        return { shiftId: event.shift_id as string, name };
      });
  }, [dayThread.data, shiftsQuery.data, membersQuery.data, t]);

  if (state.status === 'loading') {
    return null;
  }

  // Withheld, not fabricated: a blank card here is indistinguishable from a
  // day with nothing to report, and this surface's only job is telling him
  // whether his children are covered.
  if (state.status === 'error') {
    return (
      <View className="gap-3">
        <InlineRetry
          testID="today-coverage-retry"
          message={tError('network')}
          onRetry={state.retry}
        />
        {footer}
      </View>
    );
  }

  if (state.status === 'setup') {
    return (
      <View className="gap-3">
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/settings/children' as Href)}
        >
          <Card testID="today-coverage" className="gap-1 p-5.5">
            <H4>{t('cover.setup.title')}</H4>
            <Caption className="text-muted-foreground">
              {t('cover.setup.body')}
            </Caption>
          </Card>
        </Pressable>
        {footer}
      </View>
    );
  }

  if (state.status === 'noNeedToday') {
    const weekday = tSchedule(`weekday.${state.weekday}`);
    return (
      <View className="gap-3">
        <View testID="today-coverage" className="gap-1">
          <MetadataLabel>{t('cover.noNeed.title')}</MetadataLabel>
          <Caption className="text-muted-foreground">
            {t('cover.noNeed.body', { weekday })}
          </Caption>
        </View>
        {footer}
      </View>
    );
  }

  // Today at a glance, above the sentences that spell it out — booked only.
  // Hues are the caller's job (`SplitTrack` picks none) and come through
  // `useThemeColors` because a `className` cannot reach a per-segment `flex`
  // style.
  const dayBarSegments = state.dayBar.map((segment, index) => ({
    value: segment.minutes,
    colour:
      segment.kind === 'gap'
        ? colors.warning
        : segment.kind === 'parentCover'
          ? colors.primaryLight
          : colors.primary,
    testID: `today-coverage-day-bar-${segment.kind}-${index}`,
  }));

  const planLines = (
    <View className="gap-2">
      {state.status === 'booked' ? (
        <SplitTrack testID="today-coverage-day-bar" segments={dayBarSegments} />
      ) : null}
      {state.plan.map(line => (
        <PlanLineView
          key={line.key}
          line={line}
          timeZone={timeZone}
          childNameFor={id => childName(id, householdChildren)}
        />
      ))}
      {runningLateLines.map(line => (
        <Caption
          key={`running-late-${line.shiftId}`}
          testID={`today-coverage-running-late-${line.shiftId}`}
          className="text-muted-foreground"
        >
          {t('coverage.plan.runningLate', { name: line.name })}
        </Caption>
      ))}
    </View>
  );

  if (state.status === 'booked') {
    return (
      <View testID="today-coverage" className="gap-3">
        {planLines}
        {footer}
      </View>
    );
  }

  const windows = state.windows;
  const singleWindow = windows.length === 1 ? windows[0] : undefined;
  const visible = windows.length >= 4 ? windows.slice(0, 2) : windows;
  const hiddenCount = windows.length - visible.length;
  const carers = carersQuery.data ?? [];
  const singleCarer = carers.length === 1 ? carers[0] : null;
  // Empty fallback ON PURPOSE. Always through the resolver — reading the raw
  // name columns here would ignore a carer's display-name override and call
  // her one name in this button and another on every other surface — but a
  // carer with no name at all must resolve to '' so the CTA falls through to
  // the generic "Ask a nanny to cover" copy. A phrase fallback ('Carer',
  // 'A nanny') gets chopped by the first-name split into "Ask Carer" / "Ask A".
  const singleCarerFirstName = singleCarer
    ? carerFirstName(resolveCarerName(singleCarer, ''))
    : '';

  // §5.4 (D-47): inside 12h the headline stops describing the gap and starts
  // counting down to it. The tone stays `attention`, never `critical`: the
  // escalation is copy, not a new register.
  const escalationHours = singleWindow
    ? gapEscalationHours(singleWindow.startsAt, Date.now())
    : null;

  const gapHeadline = (() => {
    if (!singleWindow) {
      return t('coverage.gap.titleMany', { count: windows.length });
    }
    const start = formatClockTime(singleWindow.startsAt, timeZone);
    const end = formatClockTime(singleWindow.endsAt, timeZone);
    if (escalationHours !== null) {
      return t('coverage.gap.titleOneEscalated', {
        weekday: tSchedule(`weekday.${localDateToWeekday(state.localDate)}`),
        start,
        end,
        count: escalationHours,
      });
    }
    return t('coverage.gap.titleOne', {
      childName: childName(singleWindow.childId, householdChildren),
      start,
      end,
    });
  })();

  // §2.4a — `carerId` omitted builds the "ask someone else" href (opens the
  // picker); passed explicitly it re-targets the same carer ("ask again").
  const extraHrefFor = (carerId: string | null): Href | null => {
    if (!singleWindow) return null;
    const start = utcIsoToWallClockHHMM(singleWindow.startsAt, timeZone);
    const end = utcIsoToWallClockHHMM(singleWindow.endsAt, timeZone);
    const params = new URLSearchParams({
      date: state.localDate,
      start,
      end,
      childId: singleWindow.childId,
    });
    if (carerId) {
      params.set('carerId', carerId);
    }
    return `/(private)/schedule/shifts/extra?${params.toString()}` as Href;
  };
  const extraHref = extraHrefFor(singleCarer?.user_id ?? null);

  // §2.4a — the cover-ask lifecycle overlaying the gap's original cause, for
  // the SAME window the action row acts on. A separate fact from `cause`
  // above: `cause` is why the window opened, this is what has since been
  // done about it.
  const askState = singleWindow
    ? inferAskState(singleWindow, shiftsQuery.data ?? [], Date.now())
    : null;
  const askCarerName = askState
    ? resolveCarerName(
        membersQuery.data?.find(m => m.user_id === askState.shift.carer_id),
        t('today:carerFallback')
      )
    : null;

  // §2.4a's action-row table, one branch per ask state. `escalated` (§5.4) is
  // driven purely by the clock and stays on the plain "ask" copy when there is
  // no ask yet — only an outstanding ask changes what the primary button says.
  const defaultAskLabel = singleWindow
    ? singleCarerFirstName
      ? tSchedule('cover.askToCover', {
          carerName: singleCarerFirstName,
          start: formatClockTime(singleWindow.startsAt, timeZone),
        })
      : tSchedule('cover.askSomeoneToCover', {
          start: formatClockTime(singleWindow.startsAt, timeZone),
          end: formatClockTime(singleWindow.endsAt, timeZone),
        })
    : '';
  const primaryAsk = (() => {
    if (askState?.state === 'expired') {
      return {
        label: tSchedule('cover.askAgain', { carerName: askCarerName ?? '' }),
        href: extraHrefFor(askState.shift.carer_id),
      };
    }
    if (askState) {
      // pending or declined: someone has already answered (or is answering)
      // this exact question — the next step is a DIFFERENT person, not them.
      return {
        label: tSchedule('cover.askSomeoneElse'),
        href: extraHrefFor(null),
      };
    }
    return { label: defaultAskLabel, href: extraHref };
  })();
  // §2.4a's table has no "hours wrong" link on any ask-lifecycle row — it is
  // the "none asked" default's third action, not a permanent fixture.
  const showHoursWrongLink = !askState;
  const showAskSomeoneElseSecondary = askState?.state === 'expired';
  const showWithdrawAskLink = askState?.state === 'pending';
  const withdrawReason = withdrawAskRestriction.reason ?? closedReason;
  const withdrawDisabled = withdrawReason !== null;

  const handleWithdrawConfirm = () => {
    if (askState?.state !== 'pending') return;
    setWithdrawError(null);
    void withdrawCoverAsk
      .mutateAsync(askState.shift.id)
      .then(() => {
        setWithdrawConfirmOpen(false);
      })
      .catch(error => {
        setWithdrawError(getLocalizedErrorMessage(error, tError));
      });
  };

  // Rule M (docs/design/01-LAWS.md): on the ochre `surfaceAttention` ground
  // `mutedForeground` measures 4.28:1 and fails AA at these sizes.
  const detailMutedClass = 'text-muted-strong';

  return (
    <View testID="today-coverage" className="gap-3">
      <Card
        testID="today-coverage-gap-card"
        tone="attention"
        className="gap-3 p-5.5"
      >
        {/* The single largest fix in the v2 audit: this sentence — a child is
            not covered right now — used to be 16/24/500, smaller than the
            handoff card's title below it. It is an H3, and the chip stays in
            the brand register, because this card only ever renders as the
            pinned slot's occupant. */}
        <View className="flex-row items-center gap-3">
          <IconChip
            testID="today-coverage-gap-chip"
            tone="brand"
            icon={AlertCircle}
          />
          <H3 testID="today-coverage-gap-headline" className="flex-1">
            {gapHeadline}
          </H3>
        </View>

        {visible.map(window => {
          // The one window this card acts on ALSO carries the ask-lifecycle
          // line (§2.4a) — a second `inferAskState` call per window would be
          // redundant work for windows the action row never touches, and
          // B3's "one owner" already scopes the ask state to the window with
          // actions.
          const isActedWindow =
            singleWindow !== undefined &&
            window.childId === singleWindow.childId &&
            window.commitmentId === singleWindow.commitmentId &&
            window.startsAt === singleWindow.startsAt;
          if (isActedWindow && askState) {
            const causeLine = describeAskCause({
              state: askState.state,
              window,
              shift: askState.shift,
              carerName: askCarerName ?? t('today:carerFallback'),
              timeZone,
              t: tSchedule,
            });
            return (
              <Small
                key={`${window.childId}|${window.commitmentId}|${window.startsAt}`}
                className={detailMutedClass}
              >
                {causeLine}
              </Small>
            );
          }
          // P3: the day thread is already loaded here, and it is the ONLY
          // source for `closureRemoved` / `needsAdded` — no shift row records
          // that a parent deleted an away-day or widened care hours.
          const causeDetail = inferUncoveredCauseDetail(
            window,
            shiftsQuery.data ?? [],
            dayThread.data ?? []
          );
          const carerName = causeDetail.shift
            ? resolveCarerName(
                membersQuery.data?.find(
                  m => m.user_id === causeDetail.shift?.carer_id
                ),
                t('today:carerFallback')
              )
            : null;
          const causeLine = describeUncoveredCause({
            cause: causeDetail.cause,
            shift: causeDetail.shift,
            carerName,
            timeZone,
            t: tSchedule,
          });
          return (
            <Small
              key={`${window.childId}|${window.commitmentId}|${window.startsAt}`}
              className={detailMutedClass}
            >
              {causeLine}
            </Small>
          );
        })}

        {hiddenCount > 0 ? (
          <Small className={detailMutedClass}>
            {t('coverage.gap.andMore', { count: hiddenCount })}
          </Small>
        ) : null}

        {singleWindow && primaryAsk.href ? (
          <View className="gap-2">
            {/* The slot's action is a full-width filled button at `lg`
                (56pt). Restricted via §7's `extra_shift` gate — the same one
                `createExtraShift` consults server-side for a co-parent under
                `owner_only`. */}
            <RestrictedActionButton
              testID="today-coverage-ask-cover"
              size="lg"
              variant="default"
              className="w-full"
              label={primaryAsk.label}
              reason={askCoverRestriction.reason ?? closedReason}
              onPress={() => router.push(primaryAsk.href as Href)}
            />
            {showAskSomeoneElseSecondary ? (
              <RestrictedActionButton
                testID="today-coverage-ask-someone-else"
                size="sm"
                variant="outline"
                label={tSchedule('cover.askSomeoneElse')}
                reason={askCoverRestriction.reason ?? closedReason}
                onPress={() => {
                  const href = extraHrefFor(null);
                  if (href) router.push(href);
                }}
              />
            ) : null}
            <RestrictedActionButton
              testID="today-coverage-parent-cover"
              size="sm"
              variant="secondary"
              label={tSchedule('cover.iveGotIt')}
              reason={closedReason}
              disabled={createCover.isPending}
              onPress={() => {
                void createCover.mutateAsync({
                  householdId,
                  starts_at: singleWindow.startsAt,
                  ends_at: singleWindow.endsAt,
                  child_id: singleWindow.childId,
                });
              }}
            />
            {showHoursWrongLink ? (
              <Pressable
                testID="today-coverage-hours-wrong"
                accessibilityRole="button"
                style={{
                  minHeight: spacing.minTouchTarget,
                  justifyContent: 'center',
                }}
                hitSlop={8}
                onPress={() => router.push('/settings/children' as Href)}
              >
                <Small className="text-primary" weight="medium">
                  {tSchedule('cover.hoursWrong')}
                </Small>
              </Pressable>
            ) : null}
            {showWithdrawAskLink ? (
              <View>
                <Pressable
                  testID="today-coverage-withdraw-ask"
                  accessibilityRole="button"
                  accessibilityState={{
                    disabled: withdrawDisabled,
                  }}
                  accessibilityHint={withdrawReason ?? undefined}
                  style={{
                    minHeight: spacing.minTouchTarget,
                    justifyContent: 'center',
                  }}
                  hitSlop={8}
                  disabled={withdrawDisabled}
                  onPress={() => {
                    setWithdrawError(null);
                    setWithdrawConfirmOpen(true);
                  }}
                >
                  <Small
                    className={
                      withdrawDisabled ? 'text-muted-strong' : 'text-primary'
                    }
                    weight="medium"
                  >
                    {tSchedule('cover.withdrawAsk')}
                  </Small>
                </Pressable>
                {withdrawReason ? (
                  <Small
                    testID="today-coverage-withdraw-ask-reason"
                    className="mt-2 text-muted-strong"
                  >
                    {withdrawReason}
                  </Small>
                ) : null}
                <AlertDialog
                  open={withdrawConfirmOpen}
                  onOpenChange={open => {
                    if (!open) {
                      setWithdrawConfirmOpen(false);
                      setWithdrawError(null);
                    }
                  }}
                >
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>
                        {tSchedule('cover.withdrawAskConfirmTitle')}
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        {tSchedule('cover.withdrawAskConfirmBody', {
                          carerName: askCarerName ?? t('today:carerFallback'),
                        })}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    {withdrawError ? (
                      <InlineError
                        testID="today-coverage-withdraw-ask-error"
                        message={withdrawError}
                      />
                    ) : null}
                    <AlertDialogFooter>
                      <AlertDialogCancel
                        testID="today-coverage-withdraw-ask-keep"
                        onPress={() => {
                          setWithdrawConfirmOpen(false);
                          setWithdrawError(null);
                        }}
                      >
                        <Small>
                          {tSchedule('cover.withdrawAskConfirmKeep')}
                        </Small>
                      </AlertDialogCancel>
                      <AlertDialogAction
                        testID="today-coverage-withdraw-ask-confirm"
                        disabled={withdrawCoverAsk.isPending}
                        onPress={handleWithdrawConfirm}
                      >
                        <Small>
                          {tSchedule('cover.withdrawAskConfirmWithdraw')}
                        </Small>
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </View>
            ) : null}
          </View>
        ) : null}
      </Card>

      {planLines}
      {footer}
    </View>
  );
}
