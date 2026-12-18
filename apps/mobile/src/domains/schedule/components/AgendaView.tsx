/**
 * @module domains/schedule/components/AgendaView
 *
 * Calendar view 2a — day-by-day shift list for ONE week (Direction C pages
 * weeks with arrows; the screen owns the week). Away bands for carer time
 * off, gap rows for uncovered care, and two Direction C folds:
 * - consecutive identical plain days collapse into one row that expands on
 *   tap back into per-day rows (D-S4);
 * - consecutive empty days collapse into one "No care planned" line.
 */
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import type { CarerTimeOff } from '@steadily-nanny/shared-types/schemas/availability.schema';
import type { ChildCommitment } from '@steadily-nanny/shared-types/schemas/child.schema';
import type { HouseholdMember } from '@steadily-nanny/shared-types/schemas/household.schema';
import {
  SHIFT_KINDS,
  type Shift,
} from '@steadily-nanny/shared-types/schemas/shift.schema';
import { uncoveredKey } from '@steadily-nanny/shared-types/uncoveredCare';
import { type Href, useRouter } from 'expo-router';
import { Plane } from 'lucide-react-native';
import {
  type ReactElement,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { usePullToRefresh } from '@/lib/layout/usePullToRefresh';
import { useTabBarScrollPadding } from '@/lib/layout/useTabBarScrollPadding';
import { RestrictedActionButton } from '@/src/components/custom/RestrictedActionButton';
import { Button } from '@/src/components/ui/button';
import { DayHeader } from '@/src/components/ui/day-header';
import { IconChip } from '@/src/components/ui/icon-chip';
import { NowLine } from '@/src/components/ui/now-line';
import { StatusPill } from '@/src/components/ui/status-pill';
import {
  Body,
  Caption,
  DayGroup,
  H4,
  MetadataLabel,
  Small,
} from '@/src/components/ui/typography';
import { useHouseholdCarers } from '@/src/domains/schedule/hooks/useHouseholdCarers';
import { agendaDayRuns } from '@/src/domains/schedule/utils/agendaDayRuns';
import {
  resolveCarerName,
  resolveMemberDisplayName,
} from '@/src/domains/schedule/utils/memberDisplayName';
import {
  formatShiftTime,
  isOutstandingCoverAsk,
  localDateToWeekday,
  RESOLVED_STATUSES,
  shiftMinutes,
  totalCoveringMinutes,
} from '@/src/domains/schedule/utils/shiftGrouping';
import {
  shiftOverlapsTimeOff,
  timeOffRowsForLocalDate,
} from '@/src/domains/schedule/utils/timeOffOverlap';
import {
  type AwaitingPattern,
  describeUncoveredCause,
  inferUncoveredCauseDetail,
  overlappingShifts,
  type UncoveredWindowDisplay,
  type WindowSlice,
  windowSlices,
} from '@/src/domains/schedule/utils/uncoveredDisplay';
import { formatDuration } from '@/src/domains/timesheet/utils/duration';
import { formatDisplayDate } from '@/src/domains/timesheet/utils/week';
import { useCreateParentCover } from '@/src/hooks/mutations/useCreateParentCover';
import { useCanWriteHousehold } from '@/src/hooks/queries/useCanWriteHousehold';
import { useChildren } from '@/src/hooks/queries/useChildren';
import { useHouseholdMembers } from '@/src/hooks/queries/useHouseholdMembers';
import { localDateInZone } from '@/src/lib/localDate';
import { showInfoToast } from '@/src/lib/toast';
import { utcIsoToWallClockHHMM } from '@/src/lib/wallClock';
import { useAuthStore } from '@/src/store/auth';
import { useElevation } from '~/lib/design-tokens/elevation';
import { useThemeColors } from '~/lib/design-tokens/useThemeColors';
import { PendingAskActions } from './PendingAskActions';
import { ShiftRow } from './ShiftRow';
import { TimeGutter } from './TimeGutter';

interface AgendaViewProps {
  shifts: Shift[];
  displayTimeZone?: string | null;
  timeOff?: CarerTimeOff[];
  householdTimeZone?: string;
  /** Local calendar dates in the visible week — used for Away-only days. */
  weekDates?: string[];
  /** Used to resolve carer first names once the household has 2+ carers. */
  householdId?: string | null;
  uncoveredByDay?: Record<string, UncoveredWindowDisplay[]>;
  /** Slices of uncovered care a pending pattern covers, clipped to its blocks
   * — a quiet Pending row with no actions. One that also overlaps a pending
   * shift adds no row; that shift row already says Pending. */
  awaitingByDay?: Record<string, UncoveredWindowDisplay[]>;
  showUncoveredActions?: boolean;
  focusUncoveredKey?: string | null;
  listRef?: RefObject<FlashListRef<AgendaItem> | null>;
  /** Scrolls with the list instead of sitting frozen above it. */
  listHeader?: ReactElement;
  /** Ids of shifts someone is clocked into right now — threaded straight to
   * `ShiftRow`, resolved once per screen rather than queried per row. */
  runningShiftIds?: ReadonlySet<string>;
  /** Clock-in instant per running shift id — the live row's "Clocked in at". */
  clockInAtByShiftId?: ReadonlyMap<string, string>;
  /** Household care hours + pending pattern: lets a remainder card name the
   * rest of its window (addendum A1). Omitted → cards render as before. */
  commitments?: readonly ChildCommitment[];
  pendingPattern?: SlicePattern | null;
  /** Bump to scroll to today's day header (the "back to today" jump). */
  nowRequest?: number;
  /** "Show the next week" footer — the same act as the next-week arrow, for
   * a reader at the bottom of the list. Omit at the range cap. */
  onShowNextWeek?: () => void;
  /** Right-hand text of a collapsed run of empty days. The screen picks it:
   * "No care planned" only when the viewer's care hours loaded (a parent),
   * otherwise the plain "No shifts" — never a care claim it can't back. */
  emptyDaysLabel?: string;
}

type SlicePattern = AwaitingPattern & { carer_id?: string | null };

export type AgendaItem =
  | {
      type: 'header';
      key: string;
      label: string;
      localDate: string;
      /** Sum of shifts that count as cover — excludes cancelled/declined.
       * Omitted (no total shown) when the day has no shifts at all. */
      totalMinutes: number | null;
      isToday: boolean;
    }
  | { type: 'now'; key: string }
  | { type: 'away'; key: string; localDate: string; message: string | null }
  | {
      type: 'uncovered';
      key: string;
      localDate: string;
      window: UncoveredWindowDisplay;
      highlighted: boolean;
      /** Earliest-in-time uncovered row in the visible week — the one that
       * keeps the loud (surfaceAttention + cardProminent) treatment. Every
       * other uncovered row is the same fact restated, so it drops to a
       * quiet white card instead (docs/design/01-LAWS.md Rule E — L1
       * attaches to the group, not to every item in it). */
      isPrimary: boolean;
    }
  | {
      type: 'awaiting';
      key: string;
      localDate: string;
      window: UncoveredWindowDisplay;
    }
  | { type: 'shift'; key: string; shift: Shift }
  /** 2+ consecutive identical plain days (D-S4); expands on tap. */
  | {
      type: 'group';
      key: string;
      dates: string[];
      label: string;
      /** The first day's shift — every day in the group matches it. */
      shift: Shift;
      totalMinutes: number;
    }
  | { type: 'emptyDays'; key: string; dates: string[]; label: string };

function UncoveredRow({
  localDate,
  window,
  highlighted,
  isPrimary,
  nowMs,
  householdId,
  displayTimeZone,
  childName,
  showActions,
  carers,
  shifts,
  currentUserId,
  membersByUserId,
  memberLabels,
  closedReason,
  awaiting = false,
  commitments,
  pendingPattern,
}: {
  localDate: string;
  window: UncoveredWindowDisplay;
  highlighted: boolean;
  isPrimary: boolean;
  /** Same `Date.now()` the row's "now" line uses — one reference per
   * render, not a per-row clock read. Feeds B1's 72-hour loudness horizon. */
  nowMs: number;
  householdId: string;
  displayTimeZone?: string | null;
  childName: string;
  showActions: boolean;
  carers: HouseholdMember[];
  shifts: readonly Shift[];
  currentUserId: string | null;
  membersByUserId: Map<string, HouseholdMember>;
  memberLabels: {
    you: string;
    someone: string;
    roleFallback: (role: 'owner' | 'parent' | 'nanny' | 'helper') => string;
  };
  /** From `useCanWriteHousehold`, computed once in `AgendaView` — the
   * closed-household reason, or null when the reader may still act. */
  closedReason: string | null;
  /** Asked, not yet answered: Pending pill, no cause line, no actions (the
   * pattern banner already carries withdraw/edit). */
  awaiting?: boolean;
  /** Household care hours + the pending pattern, for the remainder card's
   * "The rest of …" section (addendum A1). Absent → no section. */
  commitments?: readonly ChildCommitment[];
  pendingPattern?: SlicePattern | null;
}) {
  const { t } = useTranslation('schedule');
  const router = useRouter();
  const colors = useThemeColors();
  const elevation = useElevation();
  const createCover = useCreateParentCover();
  const key = uncoveredKey(window);

  // B1 — loudness earns its place from the SAME 72-hour "act now" horizon
  // the `uncovered_care_detected` push already uses (docs/12-NEED-COVERAGE.md
  // §5), not from being earliest in a Monday's list order. A Friday gap on
  // a Monday morning is real, but it isn't an alarm yet.
  const isLoud =
    isPrimary && Date.parse(window.startsAt) - nowMs < 72 * 3600_000;

  const formattedStart = formatShiftTime(window.startsAt, displayTimeZone);
  const formattedEnd = formatShiftTime(window.endsAt, displayTimeZone);
  const windowMinutes = Math.round(
    (Date.parse(window.endsAt) - Date.parse(window.startsAt)) / 60_000
  );
  // Direction C: "Care needed for Nia · 4h" — the real hours ride in the
  // gutter, never "all day".
  const careNeeded = childName
    ? t('cover.careNeeded', {
        child: childName,
        duration: formatDuration(windowMinutes),
      })
    : t('cover.careNeededNoName', { duration: formatDuration(windowMinutes) });

  const { cause, shift: causeShift } = inferUncoveredCauseDetail(
    window,
    shifts
  );
  const causeCarerName =
    causeShift?.carer_id && membersByUserId.has(causeShift.carer_id)
      ? resolveMemberDisplayName(
          causeShift.carer_id,
          currentUserId,
          membersByUserId,
          memberLabels
        )
      : null;
  const causeLabel = describeUncoveredCause({
    cause,
    shift: causeShift,
    carerName: causeCarerName,
    timeZone: displayTimeZone ?? 'UTC',
    t,
  });

  const singleCarer = carers.length === 1 ? carers[0] : null;
  // `resolveCarerName` with an EMPTY fallback, not `resolveMemberDisplayName`:
  // the latter's last resort is a role phrase ('A nanny'), and the first-name
  // split turned that into "Ask A to start at 9:00". '' falls the CTA through
  // to the generic "Ask a nanny to cover" copy instead. Still the resolver, so
  // a carer's display-name override still wins, as on every other surface.
  const carerFirstName = singleCarer
    ? resolveCarerName(singleCarer, '').trim().split(/\s+/)[0]
    : '';

  const extraHref = (() => {
    const zone = displayTimeZone ?? 'UTC';
    const start = utcIsoToWallClockHHMM(window.startsAt, zone);
    const end = utcIsoToWallClockHHMM(window.endsAt, zone);
    const params = new URLSearchParams({
      date: localDate,
      start,
      end,
      childId: window.childId,
    });
    if (singleCarer?.user_id) {
      params.set('carerId', singleCarer.user_id);
    }
    return `/(private)/schedule/shifts/extra?${params.toString()}` as Href;
  })();

  // C — "I'm covering this" cannot flatly say nobody hears about it:
  // `shiftCommandService.notifyCarersParentCover` pushes a carer whose
  // pending/confirmed shift the same local date starts exactly when this
  // cover window ends ("Your day starts {{time}} as planned"). Mirrors that
  // condition exactly rather than guessing — if the two drift, the app
  // states the wrong recipient, which is worse than stating none.
  const adjacentCarerShift = shifts.find(
    s =>
      s.carer_id &&
      (s.status === 'pending' || s.status === 'confirmed') &&
      s.starts_at === window.endsAt
  );
  const adjacentCarerName = adjacentCarerShift?.carer_id
    ? resolveMemberDisplayName(
        adjacentCarerShift.carer_id,
        currentUserId,
        membersByUserId,
        memberLabels
      )
    : null;
  // Only the one push that is specific to THIS card earns a caption; the
  // generic "tells no one" lives once in the explainer (`cover.explainer`).
  const coverRecipientLine = adjacentCarerName
    ? t('recipient.parentCoverAdjacent', {
        name: adjacentCarerName,
        time: formatShiftTime(window.endsAt, displayTimeZone),
      })
    : null;

  // Short labels in both tiers: the gutter beside the card already states
  // the window, so the button does not repeat it.
  const askLabel = carerFirstName
    ? t('cover.askToCoverShort', { carerName: carerFirstName })
    : t('cover.askSomeoneToCoverShort');

  const handleCoverPress = () => {
    if (!householdId) return;
    void createCover.mutateAsync({
      householdId,
      starts_at: window.startsAt,
      ends_at: window.endsAt,
      child_id: window.childId,
    });
  };

  // Addendum A1: the remainder card names the ASKED part of the rest of its
  // need window ("asked Andrea"). Booked and parent-covered parts are left
  // out on purpose — their own rows sit right above this card, so a slice
  // would only repeat them (user, 2026-11-25 phone review). Context only:
  // the remainder keeps its own pill, tier, actions and count (S1).
  const zone = displayTimeZone ?? 'UTC';
  const rest = useMemo(
    () =>
      awaiting || !commitments
        ? null
        : windowSlices({
            remainder: window,
            commitments,
            shifts: shifts.filter(s => s.local_date === localDate),
            pendingPattern: pendingPattern ?? null,
            localDate,
            timezone: zone,
          }),
    [awaiting, commitments, window, shifts, pendingPattern, localDate, zone]
  );
  const sliceCarerName = (carerId: string | null) => {
    const member = carerId
      ? carers.find(c => c.user_id === carerId)
      : undefined;
    return member ? resolveCarerName(member, '').trim().split(/\s+/)[0] : '';
  };
  const askedSlices =
    rest?.slices.filter(slice => slice.kind === 'pending') ?? [];
  const askedText = (slice: WindowSlice) => {
    const range = {
      start: formatShiftTime(slice.startsAt, displayTimeZone),
      end: formatShiftTime(slice.endsAt, displayTimeZone),
    };
    const carerName = sliceCarerName(slice.carerId);
    return carerName
      ? t('cover.slice.asked', { ...range, carerName })
      : t('cover.slice.askedNoName', range);
  };

  const recipientToneClass = isLoud
    ? 'text-muted-strong'
    : 'text-muted-foreground';

  // An awaiting row is a slice of a usual week the carer hasn't answered.
  // A parent tapping it expects to edit that one day — which isn't possible
  // until it's accepted (the server has no pending→draft; layout spec §2b).
  // So the tap answers instead of doing nothing: a toast saying when single
  // days unlock. Only the inner "See the usual week" button navigates; a
  // press on it goes to that button alone, so nothing fires twice.
  const isLockedAwaiting = awaiting && showActions;
  const lockedCarerName = sliceCarerName(pendingPattern?.carer_id ?? null);
  const lockedNote = lockedCarerName
    ? t('cover.awaitingLockedNote', { carerName: lockedCarerName })
    : t('cover.awaitingLockedNoteNoName');
  const openUsualWeek = () =>
    router.push('/(private)/schedule/usual-week' as Href);
  const RowContainer = isLockedAwaiting ? Pressable : View;

  const kind = awaiting ? 'awaiting' : 'uncovered';
  return (
    <View className="mx-5.5 mb-2 flex-row gap-3">
      <TimeGutter
        testID={`schedule-${kind}-${key}-gutter`}
        start={formattedStart}
        end={formattedEnd}
      />
      <RowContainer
        {...(isLockedAwaiting
          ? {
              onPress: () => showInfoToast(lockedNote),
              accessibilityRole: 'button' as const,
              accessibilityHint: lockedNote,
            }
          : {})}
        testID={`schedule-${kind}-${key}`}
        className="min-w-0 flex-1 gap-3 rounded-row p-3.5"
        style={[
          isLoud ? elevation.cardProminent : undefined,
          {
            // Direction C's gap row: a dashed amber outline. The loud tier
            // (earliest gap, inside the 72h "act now" horizon) keeps the
            // stronger attention fill; every other gap is a white card with
            // the same outline, so five gaps never read as five alarms.
            backgroundColor: isLoud ? colors.surfaceAttention : colors.card,
            borderWidth: highlighted ? 2 : 1.5,
            borderStyle: highlighted ? 'solid' : 'dashed',
            borderColor: highlighted ? colors.warningStrong : colors.warning,
          },
        ]}
      >
        <View className="gap-1">
          <View className="flex-row items-center gap-2">
            <H4 className="flex-1">
              {awaiting ? careNeeded : t('cover.rowPill')}
            </H4>
            {awaiting ? (
              <StatusPill variant="pending" label={t('cover.rowPillPending')} />
            ) : null}
          </View>
          {awaiting ? null : (
            <Small
              testID={`schedule-uncovered-${key}-need`}
              className={isLoud ? 'text-muted-strong' : 'text-muted-foreground'}
            >
              {careNeeded}
            </Small>
          )}
          {/* The generic cause ("you set these as care hours, nobody's
              booked") is said once, in the header ⋯ explainer. */}
          {awaiting || cause === 'nothingScheduled' ? null : (
            <Small
              testID={`schedule-uncovered-${key}-cause`}
              className={isLoud ? 'text-muted-strong' : 'text-muted-foreground'}
            >
              {causeLabel}
            </Small>
          )}
          {/* Layout spec §2b: an asked-but-unanswered usual week can't be
              edited in place (the server has no pending→draft), so the card
              names what it's part of and points at the screen that owns
              "Withdraw" / "Change it". Parent-voiced ("you sent"), so only for
              a viewer who can act. */}
          {awaiting && showActions ? (
            <Small
              testID={`schedule-awaiting-${key}-line`}
              className="text-muted-foreground"
            >
              {t('cover.awaitingLine')}
            </Small>
          ) : null}
        </View>
        {rest && askedSlices.length > 0 ? (
          <View testID={`schedule-uncovered-${key}-slices`} className="gap-1">
            <MetadataLabel className="text-muted-foreground">
              {t('cover.slice.heading', {
                start: formatShiftTime(rest.needStart, displayTimeZone),
                end: formatShiftTime(rest.needEnd, displayTimeZone),
              })}
            </MetadataLabel>
            {askedSlices.map((slice, i) => (
              <View
                // biome-ignore lint/suspicious/noArrayIndexKey: slices are positional, time-ordered within one window
                key={i}
                testID={`schedule-uncovered-${key}-slice-${i}`}
                className="flex-row items-center gap-2"
              >
                <StatusPill
                  testID={`schedule-uncovered-${key}-slice-${i}-pill`}
                  variant="pending"
                  label={t('cover.rowPillPending')}
                />
                <Small
                  testID={`schedule-uncovered-${key}-slice-${i}-text`}
                  className="flex-1 text-muted-foreground"
                  tabular
                >
                  {askedText(slice)}
                </Small>
              </View>
            ))}
          </View>
        ) : null}
        {awaiting && showActions ? (
          <Button
            testID={`schedule-awaiting-${key}-see`}
            variant="ghost"
            size="sm"
            className="self-start"
            onPress={openUsualWeek}
          >
            {t('cover.awaitingSee')}
          </Button>
        ) : null}
        {showActions && !awaiting ? (
          // "Ask {carer}" is the filled act on the loud gap; "I'm covering
          // this" sits beside it (D-S6). The quiet tier keeps both, quieter.
          <View className="flex-row flex-wrap gap-2">
            <View style={{ flexGrow: 1, flexBasis: 128 }}>
              <RestrictedActionButton
                testID={`schedule-uncovered-ask-${key}`}
                size="sm"
                variant={isLoud ? undefined : 'secondary'}
                label={askLabel}
                reason={closedReason}
                onPress={() => router.push(extraHref)}
              />
            </View>
            <View className="gap-1" style={{ flexGrow: 1, flexBasis: 128 }}>
              <RestrictedActionButton
                testID={`schedule-uncovered-cover-${key}`}
                size="sm"
                variant={isLoud ? 'secondary' : 'ghost'}
                label={t('cover.iveGotIt')}
                reason={closedReason}
                disabled={createCover.isPending}
                onPress={handleCoverPress}
              />
              {coverRecipientLine ? (
                <Caption
                  testID={`schedule-uncovered-cover-${key}-recipient`}
                  className={recipientToneClass}
                >
                  {coverRecipientLine}
                </Caption>
              ) : null}
            </View>
          </View>
        ) : null}
      </RowContainer>
    </View>
  );
}

export function AgendaView({
  shifts,
  displayTimeZone,
  timeOff = [],
  householdTimeZone = 'UTC',
  weekDates = [],
  householdId,
  uncoveredByDay,
  awaitingByDay,
  showUncoveredActions = false,
  focusUncoveredKey = null,
  listRef,
  listHeader,
  runningShiftIds,
  clockInAtByShiftId,
  nowRequest = 0,
  commitments,
  pendingPattern,
  onShowNextWeek,
  emptyDaysLabel,
}: AgendaViewProps) {
  const { t } = useTranslation('schedule');
  const elevation = useElevation();
  const { t: tCommon } = useTranslation('common');
  // Computed ONCE per screen, not per row/shift — the closed-household gate
  // is orthogonal to `showUncoveredActions`'s existing role-based hide/show
  // (left untouched): a role that may act still sees its buttons, now
  // disabled+reasoned instead of active, once the household itself closes.
  // Fails toward WAIT: stays null while unknown, so nothing flickers
  // disabled while the read settles.
  const canWriteHousehold = useCanWriteHousehold(householdId);
  const closedReason =
    !canWriteHousehold.isLoading && !canWriteHousehold.canWrite
      ? tCommon('householdClosedReason')
      : null;
  // Same tab-bar dead-zone fix as Settings (BUG1) — this is one of the
  // Schedule tab's own scrollable views, so it needs the same real
  // clearance a fixed magic number can't give.
  const tabBarScrollPadding = useTabBarScrollPadding();
  const { refreshing, onRefresh } = usePullToRefresh();
  const currentUserId = useAuthStore(s => s.session?.user?.id ?? null);
  const membersQuery = useHouseholdMembers(householdId);
  const todayLocalDate = localDateInZone(displayTimeZone ?? householdTimeZone);
  // "You are here" in today's section. Computed once per render, not a
  // ticking clock: same precedent as LiveDot on a live shift row.
  const nowMs = Date.now();
  const membersByUserId = useMemo(
    () =>
      new Map(
        (membersQuery.data ?? []).map(member => [member.user_id, member])
      ),
    [membersQuery.data]
  );
  const memberLabels = useMemo(
    () => ({
      you: t('detail.you'),
      someone: t('detail.someone'),
      roleFallback: (role: 'owner' | 'parent' | 'nanny' | 'helper') =>
        t(`detail.roleFallback.${role}`),
    }),
    [t]
  );
  // A single carer is unambiguous — no name needed on the row. 2+ active
  // nanny/helper members is when "who's covering this?" stops being
  // obvious at a glance. Active membership alone UNDERCOUNTS the moment one
  // carer deletes her account: her `household_members` row is destroyed
  // (058/061), so she vanishes from `membersQuery.data` even though her
  // COMPLETED shifts are still on screen — a shift only reaches `completed`
  // once someone actually worked it, unlike a merely `confirmed`-but-still-
  // unassigned one (`carer_id: null` there stays a legitimate "no one yet",
  // which must keep rendering blank rather than lying about who's covering
  // it — see the sibling test). `shifts` carries no `carer_display_name`
  // snapshot the way `time_entries` does, so a completed+unassigned row is
  // read as departed-carer evidence, not as "nobody worked this".
  const activeCarerIds = new Set(
    (membersQuery.data ?? [])
      .filter(member => member.role === 'nanny' || member.role === 'helper')
      .map(member => member.user_id)
  );
  const hasOrphanedCarerShift = shifts.some(
    shift => shift.carer_id === null && shift.status === 'completed'
  );
  const showCarerNames = activeCarerIds.size >= 2 || hasOrphanedCarerShift;
  const carerFirstName = (shift: Shift): string | undefined => {
    if (!shift.carer_id && shift.status !== 'completed') return undefined;
    // `resolveMemberDisplayName` already falls back to `memberLabels.someone`
    // for a null/unresolvable id — a departed carer's completed shift
    // renders THAT rather than going blank, which would read as the
    // remaining carer's row (or as if nobody worked it at all).
    const fullName = resolveMemberDisplayName(
      shift.carer_id,
      currentUserId,
      membersByUserId,
      memberLabels
    );
    return fullName.split(' ')[0] ?? fullName;
  };
  const childrenQuery = useChildren(householdId);
  const carersQuery = useHouseholdCarers(householdId);
  const childrenById = useMemo(
    () => new Map((childrenQuery.data ?? []).map(child => [child.id, child])),
    [childrenQuery.data]
  );
  // D-S4: which collapsed day-groups the reader has opened.
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const items = useMemo(() => {
    const byDate = new Map<string, Shift[]>();
    for (const shift of shifts) {
      const list = byDate.get(shift.local_date) ?? [];
      list.push(shift);
      byDate.set(shift.local_date, list);
    }
    const dayLabel = (localDate: string) =>
      `${t(`weekday.${localDateToWeekday(localDate)}`)} · ${formatDisplayDate(localDate)}`;
    const shortDayLabel = (localDate: string) =>
      `${t(`weekdayShort.${localDateToWeekday(localDate)}`)} ${formatDisplayDate(localDate)}`;
    const rangeLabel = (dates: readonly string[]) => {
      const first = dates[0] ?? '';
      const last = dates[dates.length - 1] ?? first;
      return first === last
        ? shortDayLabel(first)
        : `${shortDayLabel(first)} – ${shortDayLabel(last)}`;
    };

    // Days are visited chronologically and each day's rows are sorted by
    // `at`, so the first uncovered row this flips past IS the earliest
    // uncovered window in the visible week — see `isPrimary` above.
    let primaryUncoveredAssigned = false;
    const blocks: {
      date: string;
      items: AgendaItem[];
      signature: string | null;
      empty: boolean;
    }[] = [];
    for (const localDate of [
      ...new Set<string>([
        ...byDate.keys(),
        ...weekDates,
        ...(uncoveredByDay ? Object.keys(uncoveredByDay) : []),
        ...(awaitingByDay ? Object.keys(awaitingByDay) : []),
      ]),
    ].sort()) {
      const dayItems: AgendaItem[] = [];
      const dayShifts = (byDate.get(localDate) ?? []).sort((a, b) =>
        a.starts_at.localeCompare(b.starts_at)
      );
      const totalMinutes =
        dayShifts.length === 0 ? null : totalCoveringMinutes(dayShifts);
      const isToday = localDate === todayLocalDate;
      dayItems.push({
        type: 'header',
        key: `header-${localDate}`,
        label: dayLabel(localDate),
        localDate,
        totalMinutes,
        isToday,
      });
      for (const row of timeOffRowsForLocalDate(
        timeOff,
        localDate,
        householdTimeZone
      )) {
        dayItems.push({
          type: 'away',
          key: `away-${row.id}-${localDate}`,
          localDate,
          message: row.message,
        });
      }

      type TimedRow =
        | { kind: 'shift'; at: number; shift: Shift }
        | {
            kind: 'uncovered';
            at: number;
            window: UncoveredWindowDisplay;
            highlighted: boolean;
          }
        | { kind: 'awaiting'; at: number; window: UncoveredWindowDisplay };

      const timed: TimedRow[] = dayShifts.map(shift => ({
        kind: 'shift',
        at: Date.parse(shift.starts_at),
        shift,
      }));
      for (const window of uncoveredByDay?.[localDate] ?? []) {
        const key = uncoveredKey(window);
        timed.push({
          kind: 'uncovered',
          at: Date.parse(window.startsAt),
          window,
          highlighted: focusUncoveredKey === key,
        });
      }
      for (const window of awaitingByDay?.[localDate] ?? []) {
        const askedByShift = overlappingShifts(window, dayShifts).some(
          shift => shift.status === 'pending'
        );
        if (!askedByShift) {
          timed.push({
            kind: 'awaiting',
            at: Date.parse(window.startsAt),
            window,
          });
        }
      }
      timed.sort((a, b) => a.at - b.at);

      let nowLinePlaced = false;
      const placeNowLine = () => {
        if (!isToday || nowLinePlaced) return;
        dayItems.push({ type: 'now', key: 'now-line' });
        nowLinePlaced = true;
      };

      for (const row of timed) {
        if (row.at > nowMs) {
          placeNowLine();
        }
        if (row.kind === 'shift') {
          dayItems.push({ type: 'shift', key: row.shift.id, shift: row.shift });
        } else if (row.kind === 'awaiting') {
          dayItems.push({
            type: 'awaiting',
            key: `awaiting-${uncoveredKey(row.window)}`,
            localDate,
            window: row.window,
          });
        } else {
          const isPrimary = !primaryUncoveredAssigned;
          primaryUncoveredAssigned = true;
          dayItems.push({
            type: 'uncovered',
            key: `uncovered-${uncoveredKey(row.window)}`,
            localDate,
            window: row.window,
            highlighted: row.highlighted,
            isPrimary,
          });
        }
      }
      placeNowLine();

      // A day folds into a group only when it is ONE plain shift and nothing
      // else: no away band, gap, ask, cover, live clock, short notice or
      // time-off clash — anything with its own pill or action keeps its row.
      const only = dayItems.length === 2 ? dayItems[1] : undefined;
      const plain = !isToday && only?.type === 'shift' ? only.shift : undefined;
      const signature =
        plain &&
        (plain.status === 'confirmed' || plain.status === 'completed') &&
        plain.kind !== SHIFT_KINDS.PARENT_COVER &&
        !plain.is_short_notice &&
        !runningShiftIds?.has(plain.id) &&
        !isOutstandingCoverAsk(plain) &&
        !shiftOverlapsTimeOff(plain, timeOff)
          ? [
              plain.carer_id ?? '',
              formatShiftTime(plain.starts_at, displayTimeZone),
              formatShiftTime(plain.ends_at, displayTimeZone),
              plain.status,
              plain.kind,
              (plain.shift_children ?? [])
                .map(link => link.child_id)
                .sort()
                .join(','),
            ].join('|')
          : null;
      blocks.push({
        date: localDate,
        items: dayItems,
        signature,
        empty: !isToday && dayItems.length === 1,
      });
    }

    const blockByDate = new Map(blocks.map(block => [block.date, block]));
    const result: AgendaItem[] = [];
    for (const run of agendaDayRuns(blocks)) {
      if (run.kind === 'day') {
        result.push(...(blockByDate.get(run.date)?.items ?? []));
        continue;
      }
      const key = `${run.kind === 'group' ? 'group' : 'empty'}-${run.dates[0]}`;
      if (run.kind === 'empty') {
        result.push({
          type: 'emptyDays',
          key,
          dates: run.dates,
          label: rangeLabel(run.dates),
        });
        continue;
      }
      const runBlocks = run.dates.flatMap(date => {
        const block = blockByDate.get(date);
        return block ? [block] : [];
      });
      if (expandedGroups.has(key)) {
        result.push(...runBlocks.flatMap(block => block.items));
        continue;
      }
      const shiftsInRun = runBlocks.flatMap(block =>
        block.items.flatMap(item => (item.type === 'shift' ? [item.shift] : []))
      );
      const first = shiftsInRun[0];
      if (!first) continue;
      result.push({
        type: 'group',
        key,
        dates: run.dates,
        label: rangeLabel(run.dates),
        shift: first,
        totalMinutes: totalCoveringMinutes(shiftsInRun),
      });
    }
    return result;
  }, [
    shifts,
    timeOff,
    householdTimeZone,
    displayTimeZone,
    weekDates,
    uncoveredByDay,
    awaitingByDay,
    focusUncoveredKey,
    todayLocalDate,
    nowMs,
    runningShiftIds,
    expandedGroups,
    t,
  ]);

  // Once per key: pages loading later change `items` too, and re-running the
  // jump on each would yank the reader back to the gap mid-scroll.
  const scrolledToKey = useRef<string | null>(null);
  useEffect(() => {
    if (!focusUncoveredKey) {
      scrolledToKey.current = null;
      return;
    }
    if (!listRef?.current || scrolledToKey.current === focusUncoveredKey) {
      return;
    }
    const index = items.findIndex(
      item =>
        item.type === 'uncovered' &&
        uncoveredKey(item.window) === focusUncoveredKey
    );
    if (index >= 0) {
      scrolledToKey.current = focusUncoveredKey;
      listRef.current.scrollToIndex({ index, animated: false });
    }
  }, [focusUncoveredKey, items, listRef]);

  const todayIndex = items.findIndex(
    item => item.type === 'header' && item.isToday
  );
  const lastNowRequest = useRef(nowRequest);
  useEffect(() => {
    if (lastNowRequest.current === nowRequest) return;
    lastNowRequest.current = nowRequest;
    listRef?.current?.scrollToIndex({
      index: Math.max(todayIndex, 0),
      animated: true,
    });
  }, [nowRequest, todayIndex, listRef]);

  const loadLaterFooter = onShowNextWeek ? (
    <Button
      testID="schedule-agenda-load-later"
      variant="ghost"
      size="sm"
      className="mx-5.5 self-start"
      onPress={onShowNextWeek}
    >
      {t('shifts.showNextWeek')}
    </Button>
  ) : null;

  return (
    <View testID="calendar-agenda-view" style={{ flex: 1 }}>
      <FlashList
        ref={listRef}
        testID="schedule-shifts-list"
        refreshing={refreshing}
        onRefresh={onRefresh}
        data={items}
        keyExtractor={item => item.key}
        getItemType={item => item.type}
        ListHeaderComponent={
          listHeader ? (
            <View testID="schedule-agenda-now">{listHeader}</View>
          ) : undefined
        }
        ListFooterComponent={loadLaterFooter}
        contentContainerStyle={{ paddingBottom: tabBarScrollPadding }}
        renderItem={({ item }) => {
          if (item.type === 'emptyDays') {
            return (
              <View
                testID={`schedule-empty-days-${item.dates[0]}`}
                className="flex-row items-center justify-between px-5.5 pt-6 pb-2"
              >
                <DayGroup className="text-muted-foreground">
                  {item.label}
                </DayGroup>
                <Small className="text-muted-foreground">
                  {emptyDaysLabel ?? t('agenda.noShifts')}
                </Small>
              </View>
            );
          }
          if (item.type === 'group') {
            // Her own week needs no name on it (never "You · 3 days").
            const name =
              item.shift.carer_id && item.shift.carer_id !== currentUserId
                ? carerFirstName(item.shift)
                : undefined;
            const title = [
              name,
              t('agenda.groupDays', { count: item.dates.length }),
            ]
              .filter(Boolean)
              .join(' · ');
            const first = item.dates[0] ?? '';
            return (
              <View>
                <DayHeader
                  testID={`schedule-day-group-${first}`}
                  label={item.label}
                  localDate={first}
                  isToday={false}
                  total={formatDuration(item.totalMinutes)}
                />
                <View className="mx-5.5 mb-2 flex-row gap-3">
                  <TimeGutter
                    start={formatShiftTime(
                      item.shift.starts_at,
                      displayTimeZone
                    )}
                    end={formatShiftTime(item.shift.ends_at, displayTimeZone)}
                  />
                  <Pressable
                    testID={`schedule-day-group-row-${first}`}
                    accessibilityRole="button"
                    accessibilityHint={t('agenda.groupExpandHint')}
                    onPress={() =>
                      setExpandedGroups(prev => new Set(prev).add(item.key))
                    }
                    className="min-w-0 flex-1 flex-row items-center gap-3 rounded-row bg-card p-3"
                    style={elevation.row}
                  >
                    <View className="min-w-0 flex-1 gap-1">
                      <Body weight="semibold" numberOfLines={1}>
                        {title}
                      </Body>
                      <Small tabular className="text-muted-foreground">
                        {t('agenda.groupPerDay', {
                          duration: formatDuration(shiftMinutes(item.shift)),
                        })}
                      </Small>
                    </View>
                    {item.shift.status === 'completed' ||
                    RESOLVED_STATUSES.has(item.shift.status) ? null : (
                      <StatusPill
                        variant="confirmed"
                        label={t('shifts.statusConfirmed')}
                      />
                    )}
                  </Pressable>
                </View>
              </View>
            );
          }
          if (item.type === 'header') {
            return (
              <DayHeader
                testID={`schedule-day-${item.localDate}`}
                label={item.label}
                localDate={item.localDate}
                isToday={item.isToday}
                total={
                  item.totalMinutes !== null
                    ? formatDuration(item.totalMinutes)
                    : null
                }
              />
            );
          }
          if (item.type === 'now') {
            return (
              <NowLine
                label={formatShiftTime(
                  new Date(nowMs).toISOString(),
                  displayTimeZone
                )}
                testID="schedule-now-line"
              />
            );
          }
          if (item.type === 'away') {
            return (
              <View
                testID={`schedule-away-${item.localDate}`}
                className="mx-5.5 mb-2 flex-row items-center gap-3 rounded-row bg-muted px-3 py-2"
              >
                <IconChip tone="people" icon={Plane} />
                <View className="flex-1 gap-1">
                  <Body weight="medium" className="text-muted-foreground">
                    {t('shifts.awayBand')}
                  </Body>
                  {item.message ? (
                    <Small className="text-muted-foreground">
                      {item.message}
                    </Small>
                  ) : null}
                </View>
              </View>
            );
          }
          if (item.type === 'uncovered' || item.type === 'awaiting') {
            if (!householdId) {
              return null;
            }
            const child = childrenById.get(item.window.childId);
            const isUncovered = item.type === 'uncovered';
            const row = (
              <UncoveredRow
                awaiting={!isUncovered}
                localDate={item.localDate}
                window={item.window}
                highlighted={isUncovered && item.highlighted}
                isPrimary={isUncovered && item.isPrimary}
                nowMs={nowMs}
                householdId={householdId}
                displayTimeZone={displayTimeZone}
                childName={child?.name ?? ''}
                showActions={showUncoveredActions}
                carers={carersQuery.data ?? []}
                shifts={shifts}
                currentUserId={currentUserId}
                membersByUserId={membersByUserId}
                memberLabels={memberLabels}
                closedReason={closedReason}
                commitments={commitments}
                pendingPattern={pendingPattern}
              />
            );
            return row;
          }
          if (item.type !== 'shift') {
            return null;
          }
          const assignedChildren = (item.shift.shift_children ?? []).flatMap(
            link => {
              const child = childrenById.get(link.child_id);
              return child
                ? [
                    {
                      id: child.id,
                      name: child.name,
                      colour: child.colour,
                    },
                  ]
                : [];
            }
          );
          // D77a: a shift keeps rendering as a normally-booked row even when
          // its own carer has accepted time off across it — nothing on the
          // row itself said the two collide. `ShiftRow` is shared with the
          // parent-cover flow and out of scope here, so the flag is a
          // sibling pill beneath the row rather than a prop threaded into
          // it — same StatusPill vocabulary (`uncovered`, the "unattended"
          // hue) the coverage gap rows already use.
          const hasTimeOffConflict = shiftOverlapsTimeOff(item.shift, timeOff);
          return (
            <View>
              <ShiftRow
                shift={item.shift}
                displayTimeZone={displayTimeZone}
                carerName={showCarerNames ? carerFirstName(item.shift) : null}
                carerColour={
                  showCarerNames && item.shift.carer_id
                    ? (membersByUserId.get(item.shift.carer_id)?.colour ??
                      undefined)
                    : undefined
                }
                assignedChildren={assignedChildren}
                currentUserId={currentUserId}
                membersByUserId={membersByUserId}
                memberLabels={memberLabels}
                showParentCoverUndo={
                  showUncoveredActions &&
                  item.shift.kind === SHIFT_KINDS.PARENT_COVER
                }
                coverUndoDisabledReason={closedReason}
                runningShiftIds={runningShiftIds}
                clockedInAt={clockInAtByShiftId?.get(item.shift.id) ?? null}
                pendingAskActions={
                  showUncoveredActions && isOutstandingCoverAsk(item.shift) ? (
                    <PendingAskActions
                      shift={item.shift}
                      carerName={carerFirstName(item.shift) ?? ''}
                      closedReason={closedReason}
                    />
                  ) : undefined
                }
              />
              {hasTimeOffConflict ? (
                <View
                  testID={`schedule-shift-timeoff-conflict-${item.shift.id}`}
                  className="mx-5.5 mb-2 flex-row items-center"
                  style={{ marginTop: -8 }}
                >
                  <StatusPill
                    variant="uncovered"
                    label={t('shifts.timeOffConflict')}
                  />
                </View>
              ) : null}
            </View>
          );
        }}
      />
    </View>
  );
}
