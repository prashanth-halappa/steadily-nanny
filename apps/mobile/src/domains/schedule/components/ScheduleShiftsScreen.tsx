/**
 * @module domains/schedule/components/ScheduleShiftsScreen
 *
 * Materialised shifts calendar with week navigation. Used as Schedule tab
 * root for nannies and (when the usual week is accepted) for parents.
 * Route: `/schedule/shifts`.
 *
 * Week offset: 0 = current week; forward clamped at
 * `MATERIALISATION_HORIZON_WEEKS` (shared-types — matches API
 * materialisation horizon); back at −104.
 *
 * Direction C (D-S2): every view pages ONE week at a time with the arrows —
 * the Agenda included. The pinned bar carries the title, ⋯ (view switch and
 * gap explainer), +, the gear, the week nav with its cover summary
 * ("36h confirmed · 3h asked · 4h not booked") and the day strip; every
 * empty/error/loading gate below speaks about the week on screen.
 */

import type { FlashListRef } from '@shopify/flash-list';
import { MATERIALISATION_HORIZON_WEEKS } from '@steadily-nanny/shared-types';
import type { SchedulePattern } from '@steadily-nanny/shared-types/schemas/schedule.schema';
import { uncoveredKey } from '@steadily-nanny/shared-types/uncoveredCare';
import { type Href, useLocalSearchParams, useRouter } from 'expo-router';
import {
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  Plus,
} from 'lucide-react-native';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { illustrations } from '@/assets/illustrations';
import { SCREEN_CONTENT_STYLE } from '@/lib/design-tokens';
import { useElevation } from '@/lib/design-tokens/elevation';
import { Icon } from '@/lib/icons/iconWithClassName';
import { useTabBarScrollPadding } from '@/lib/layout/useTabBarScrollPadding';
import { ErrorState } from '@/src/components/custom/ErrorState';
import { InlineRetry } from '@/src/components/custom/InlineRetry';
import { PastMemberState } from '@/src/components/custom/PastMemberState';
import { BackButton } from '@/src/components/ui/back-button';
import { Button } from '@/src/components/ui/button';
import { EmptyState } from '@/src/components/ui/empty-state';
import { LoadingIndicator } from '@/src/components/ui/loading-indicator';
import { ScreenWash } from '@/src/components/ui/screen-wash';
import { SettingsHeaderButton } from '@/src/components/ui/settings-header-button';
import { Body, H1, Small } from '@/src/components/ui/typography';
import {
  type AgendaItem,
  AgendaView,
} from '@/src/domains/schedule/components/AgendaView';
import { useCalendarViewPreference } from '@/src/domains/schedule/components/CalendarViewSwitcher';
import { CrossFamilyRhythmView } from '@/src/domains/schedule/components/CrossFamilyRhythmView';
import { ScheduleDayStrip } from '@/src/domains/schedule/components/ScheduleDayStrip';
import { ScheduleMoreSheet } from '@/src/domains/schedule/components/ScheduleMoreSheet';
import { WeekRibbonView } from '@/src/domains/schedule/components/WeekRibbonView';
import { useHouseholdCarers } from '@/src/domains/schedule/hooks/useHouseholdCarers';
import { carerDayBreakdown } from '@/src/domains/schedule/utils/carerDayBreakdown';
import {
  buildCoverDays,
  NO_COVER,
} from '@/src/domains/schedule/utils/coverDays';
import { resolveCarerName } from '@/src/domains/schedule/utils/memberDisplayName';
import { RESOLVED_STATUSES } from '@/src/domains/schedule/utils/shiftGrouping';
import { timeOffCoversLocalDate } from '@/src/domains/schedule/utils/timeOffOverlap';
import { weekCoverSummary } from '@/src/domains/schedule/utils/weekCoverSummary';
import {
  canViewParentSchedule,
  isParentEditorRole,
  SETUP_ROLES,
} from '@/src/domains/setup/types';
import { formatDuration } from '@/src/domains/timesheet/utils/duration';
import {
  addWeeks,
  DEFAULT_WEEK_STARTS_ON,
  formatWeekRangeLabel,
  getWeekDates,
  getWeekStartISO,
  weeksBetween,
} from '@/src/domains/timesheet/utils/week';
import { useActiveHousehold } from '@/src/hooks/queries/useActiveHousehold';
import { useHouseholdClosures } from '@/src/hooks/queries/useHouseholdClosures';
import { useHouseholdCommitments } from '@/src/hooks/queries/useHouseholdCommitments';
import { useHouseholdTimeOff } from '@/src/hooks/queries/useHouseholdTimeOff';
import { useIsOnboarded } from '@/src/hooks/queries/useIsOnboarded';
import { useSchedulePattern } from '@/src/hooks/queries/useSchedulePattern';
import {
  isShiftsRouteUnavailable,
  useShiftsRange,
} from '@/src/hooks/queries/useShiftsRange';
import { useUserProfile } from '@/src/hooks/queries/useUserProfile';
import { useWeekTimeEntries } from '@/src/hooks/queries/useWeekTimeEntries';
import { useDeepLinkHousehold } from '@/src/hooks/useDeepLinkHousehold';
import { localDateInZone } from '@/src/lib/localDate';
import { wallClockToUtcIso } from '@/src/lib/wallClock';
import { CALENDAR_VIEWS } from '@/src/store/calendarViewStore';

const MAX_WEEKS_BACK = 104;
const MAX_WEEKS_FORWARD = MATERIALISATION_HORIZON_WEEKS;

type ScheduleShiftsScreenProps = {
  /** When false, omits the back affordance (Schedule tab root). */
  showBack?: boolean;
  /** The usual-week banner(s), rendered in the scrolling header (the NOW
   * block in the Agenda, the top of the grid in Week/Rhythm). */
  patternBanner?: ReactNode;
  /**
   * The household's active (non-ended) schedule pattern, if any — fetched
   * by the tab route for the banner and passed down here too, purely to
   * fork the empty-state copy (0.2): "no accepted pattern yet" reads very
   * differently from "accepted, this particular week is just empty".
   */
  pattern?: SchedulePattern | null;
  /** True while `pattern` above is still resolving — folded into the
   * loading gate for cover-viewing roles so the empty state doesn't flash
   * the wrong fork before it settles. */
  patternLoading?: boolean;
};

export function ScheduleShiftsScreen({
  showBack = true,
  patternBanner,
  pattern = null,
  patternLoading = false,
}: ScheduleShiftsScreenProps) {
  const { t } = useTranslation('schedule');
  const { t: tCommon } = useTranslation('common');
  const router = useRouter();
  const params = useLocalSearchParams<{
    localDate?: string;
    focusUncovered?: string;
    householdId?: string;
  }>();
  const activeHousehold = useActiveHousehold();
  // Pattern A NAVIGATION-TIME: a push that lands on this TAB carrying a
  // `householdId` moves the switcher (announced by the hook's toast) — a tab
  // can only show one household, so opening family A's week for a link about
  // family B would be the lie. A target she isn't in gets no switch and the
  // not-a-member state below.
  const { notMember: deepLinkNotMember } = useDeepLinkHousehold(
    params.householdId
  );
  const onboarding = useIsOnboarded();
  const profile = useUserProfile();
  const canAddExtra =
    isParentEditorRole(onboarding.role) && !onboarding.isPastMember;
  const canViewCover = canViewParentSchedule(onboarding.role);
  const canEditCover =
    isParentEditorRole(onboarding.role) && !onboarding.isPastMember;
  const [calendarView, setCalendarView] = useCalendarViewPreference();
  const focusUncovered = params.focusUncovered === '1';
  const arrivalLocalDate =
    typeof params.localDate === 'string' && params.localDate.length > 0
      ? params.localDate
      : null;
  // D-S2: the arrows page every view, the Agenda included.
  const [weekOffset, setWeekOffset] = useState(0);
  const isAgenda = calendarView === CALENDAR_VIEWS.AGENDA;
  const anchorOffset = weekOffset;
  const [nowRequest, setNowRequest] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const elevation = useElevation();
  const agendaListRef = useRef<FlashListRef<AgendaItem> | null>(null);
  const [scrollToUncoveredKey, setScrollToUncoveredKey] = useState<
    string | null
  >(null);
  // Only the error branch needs this — `showUnavailable`/`showEmpty` moved to
  // EmptyState's `inline` variant instead (0.3), which is content-sized, not
  // a self-centering flex:1 box. `ErrorState` has no such variant (other
  // callers depend on it), so its wrapper reserves the space directly.
  const tabBarScrollPadding = useTabBarScrollPadding();

  const timeZone =
    activeHousehold.household?.timezone ?? profile.data?.timezone ?? 'UTC';
  // The HOUSEHOLD's business week, not `profile.data.week_starts_on` — that
  // column is a per-user calendar DISPLAY preference and answers a different
  // question (see domains/timesheet/utils/week.ts's header). It anchors both
  // this screen's date range AND `WeekRibbonView`'s column order below: on a
  // screen that renders a business week the household's first day wins over
  // the per-user preference, or the ribbon's first column would be a day
  // that isn't the start of the week being shown.
  const weekStartsOn =
    activeHousehold.household?.week_starts_on ?? DEFAULT_WEEK_STARTS_ON;
  const currentWeekStartISO = useMemo(
    () => getWeekStartISO(new Date(), timeZone, weekStartsOn),
    [timeZone, weekStartsOn]
  );
  const weekStartISO = useMemo(
    () => addWeeks(currentWeekStartISO, anchorOffset),
    [currentWeekStartISO, anchorOffset]
  );
  const weekDates = useMemo(() => getWeekDates(weekStartISO), [weekStartISO]);
  const weekRangeLabel = useMemo(
    () => formatWeekRangeLabel(weekDates),
    [weekDates]
  );
  const from = useMemo(
    () => wallClockToUtcIso(weekStartISO, '00:00', timeZone),
    [weekStartISO, timeZone]
  );
  const to = useMemo(
    () => wallClockToUtcIso(addWeeks(weekStartISO, 1), '00:00', timeZone),
    [weekStartISO, timeZone]
  );

  const handlePreviousWeek = useCallback(() => {
    setWeekOffset(offset => Math.max(offset - 1, -MAX_WEEKS_BACK));
  }, []);
  const handleNextWeek = useCallback(() => {
    setWeekOffset(offset => Math.min(offset + 1, MAX_WEEKS_FORWARD));
  }, []);

  const shiftsQuery = useShiftsRange(activeHousehold.householdId, from, to);
  const timeOffQuery = useHouseholdTimeOff(activeHousehold.householdId);
  const commitmentsQuery = useHouseholdCommitments(activeHousehold.householdId);
  const closuresQuery = useHouseholdClosures(activeHousehold.householdId);
  const carersQuery = useHouseholdCarers(activeHousehold.householdId);
  // A pending weekly ask materialises no shifts until accepted, so its days
  // are the only way to tell "asked, waiting" from "nobody asked".
  const pendingPatternQuery = useSchedulePattern(
    canViewCover && pattern?.status === 'pending' ? pattern.id : null
  );
  // P11: apricot means "on the clock", so the rows need the clock, not just
  // the calendar. One query for the whole screen — the CURRENT week, since
  // that's the only week a running entry can live in, regardless of which
  // week the reader has paged to.
  const weekTimeEntries = useWeekTimeEntries(
    activeHousehold.householdId,
    currentWeekStartISO
  );
  const clockInAtByShiftId = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of weekTimeEntries.data ?? []) {
      if (entry.status === 'running' && entry.shift_id) {
        map.set(entry.shift_id, entry.clock_in_at ?? '');
      }
    }
    return map;
  }, [weekTimeEntries.data]);
  const runningShiftIds = useMemo(
    () => new Set(clockInAtByShiftId.keys()),
    [clockInAtByShiftId]
  );
  const clockInTimes = useMemo(
    () =>
      new Map([...clockInAtByShiftId].filter(([, clockIn]) => clockIn !== '')),
    [clockInAtByShiftId]
  );
  const timeOff = timeOffQuery.data ?? [];

  // Folding commitments/pattern loading in for cover-viewing roles only —
  // otherwise a parent sees the empty state flash before `uncoveredWeek`
  // (below) has real data to flip it into the agenda (P0 known nit).
  const isLoading =
    activeHousehold.isLoading ||
    shiftsQuery.isLoading ||
    // `timeOff` feeds `weekHasAway` and `closures` feeds `computeUncoveredWeek`
    // — both read as `?? []`, so a PENDING read is an empty week to every
    // predicate below. Wait for them rather than let the gap render as a fact.
    timeOffQuery.isLoading ||
    (canViewCover &&
      (commitmentsQuery.isLoading ||
        closuresQuery.isLoading ||
        patternLoading ||
        pendingPatternQuery.isLoading));
  // Pattern B: the same reads, FAILED. `?? []` turns a failed cover input
  // into "zero uncovered windows / nobody away", which `showEmpty` then
  // reports as "no shifts yet, you're set up". We do not know that. Withhold
  // the claim and offer the read again instead.
  // `carersQuery` is deliberately NOT here: it only supplies a first name in
  // the lead sentence, never a coverage claim, so failing it must not blank
  // the week. It IS refetched by the retry below, since that is free.
  const coverInputsFailed =
    timeOffQuery.isError ||
    (canViewCover &&
      (commitmentsQuery.isError ||
        closuresQuery.isError ||
        pendingPatternQuery.isError));
  // 404 "route not built yet" stays a calm empty — every other query error
  // must offer retry (network blip ≠ "check back soon").
  const routeUnavailable =
    shiftsQuery.isError && isShiftsRouteUnavailable(shiftsQuery.error);
  const showQueryError = shiftsQuery.isError && !routeUnavailable;
  const showUnavailable = routeUnavailable;

  const shifts = shiftsQuery.data ?? [];
  const coveringShifts = useMemo(
    () => shifts.filter(shift => !RESOLVED_STATUSES.has(shift.status)),
    [shifts]
  );
  const coveringDayCount = useMemo(
    () => new Set(coveringShifts.map(shift => shift.local_date)).size,
    [coveringShifts]
  );
  const nannyFirstName =
    resolveCarerName(carersQuery.data?.[0], '').trim().split(/\s+/)[0] ?? '';
  // S7: naming only the first carer while counting every carer's shifts was
  // a wrong factual claim the moment a second nanny worked days of her own
  // (docs/AS-BUILT-SCHEDULE.md §6 S7). Two or more active carers get their
  // own per-carer breakdown instead of one name standing in for the total.
  const carerList = carersQuery.data ?? [];
  const perCarerLead = useMemo(
    () =>
      carerList.length > 1
        ? carerDayBreakdown(
            carerList.map(carer => ({
              userId: carer.user_id,
              name: resolveCarerName(carer, t('build.carerFallbackName')),
            })),
            coveringShifts
          )
            .map(entry =>
              t('week.leadPerCarer', { name: entry.name, count: entry.days })
            )
            .join(' · ')
        : null,
    [carerList, coveringShifts, t]
  );
  const pendingPattern = pendingPatternQuery.data ?? null;
  const uncoveredWeek = useMemo(
    () =>
      canViewCover
        ? buildCoverDays({
            dates: weekDates,
            timeZone,
            commitments: commitmentsQuery.data ?? [],
            shifts,
            closures: closuresQuery.data ?? [],
            pendingPattern,
          })
        : NO_COVER,
    [
      canViewCover,
      weekDates,
      timeZone,
      commitmentsQuery.data,
      shifts,
      closuresQuery.data,
      pendingPattern,
    ]
  );

  // The C summary and day-strip dots. Not-booked is only the viewer's to
  // know when she may see cover AND the care hours loaded — a failed read
  // is "unknown", never "0h not booked" (Pattern B, NEED-COVERAGE §7).
  const coverSummary = useMemo(
    () =>
      weekCoverSummary({
        dates: weekDates,
        shifts,
        cover: coverInputsFailed ? NO_COVER : uncoveredWeek,
        canViewCover: canViewCover && !coverInputsFailed,
      }),
    [weekDates, shifts, coverInputsFailed, uncoveredWeek, canViewCover]
  );
  const todayLocalDate = localDateInZone(timeZone);

  const focusUncoveredKey = useMemo(() => {
    if (!arrivalLocalDate || !focusUncovered) {
      return null;
    }
    const first = uncoveredWeek.byDay[arrivalLocalDate]?.[0];
    return first ? uncoveredKey(first) : null;
  }, [arrivalLocalDate, focusUncovered, uncoveredWeek.byDay]);

  // The landing applies ONCE per arrival: with paged weeks, re-applying it
  // on every render would pin the reader to the gap's week and swallow the
  // arrows (`setCalendarView` is a fresh function each render).
  const landedOn = useRef<string | null>(null);
  useEffect(() => {
    if (!arrivalLocalDate || !focusUncovered) {
      landedOn.current = null;
      return;
    }
    if (landedOn.current === arrivalLocalDate) {
      return;
    }
    landedOn.current = arrivalLocalDate;
    // `localDate` is already a household calendar date: anchor it at UTC
    // noon and resolve in UTC, so no device or household zone can shift it
    // into the neighbouring week (it decides which week the Agenda shows).
    const targetWeekStart = getWeekStartISO(
      new Date(`${arrivalLocalDate}T12:00:00Z`),
      'UTC',
      weekStartsOn
    );
    const offset = weeksBetween(currentWeekStartISO, targetWeekStart);
    // Land on the gap's own week (within the same −104/+12 range).
    setWeekOffset(
      Math.max(-MAX_WEEKS_BACK, Math.min(MAX_WEEKS_FORWARD, offset))
    );
    if (calendarView !== CALENDAR_VIEWS.AGENDA) {
      setCalendarView(CALENDAR_VIEWS.AGENDA);
    }
  }, [
    arrivalLocalDate,
    focusUncovered,
    weekStartsOn,
    currentWeekStartISO,
    calendarView,
    setCalendarView,
  ]);
  useEffect(() => {
    if (focusUncoveredKey) {
      setScrollToUncoveredKey(focusUncoveredKey);
    }
  }, [focusUncoveredKey]);

  const weekHasAway = useMemo(
    () =>
      timeOff.some(row =>
        weekDates.some(date => timeOffCoversLocalDate(row, date, timeZone))
      ),
    [timeOff, weekDates, timeZone]
  );
  // Short-circuits every content/empty/loading branch below: she is not in
  // the household this link names, so there is no week here to show her.
  // Placed after the last hook call so the hook order never varies.
  if (deepLinkNotMember) {
    return (
      <View testID="schedule-deep-link-not-member" style={{ flex: 1 }}>
        <ErrorState
          variant="notFound"
          title={tCommon('deepLink.notMember.title')}
          message={tCommon('deepLink.notMember.message')}
          secondaryLabel={tCommon('deepLink.notMember.action')}
          onSecondaryAction={() => {
            router.replace('/(private)/(tabs)/home' as Href);
          }}
        />
      </View>
    );
  }

  // P0: uncovered windows used to belong to NEITHER predicate — with 0
  // shifts and N uncovered windows, showEmpty won and AgendaView (the only
  // renderer of uncovered rows and their actions) never mounted, so the
  // week-summary line above pointed at a screen that then said "No shifts
  // yet" right below it. Fold uncovered-for-this-viewer into showContent
  // and out of showEmpty so the two lines can't disagree.
  const hasUncoveredForViewer = canViewCover && uncoveredWeek.totalCount > 0;
  // Awaiting windows are not counted, but they still need the agenda mounted
  // to show their Pending rows — same P0 contradiction otherwise.
  const hasAwaitingForViewer = canViewCover && uncoveredWeek.awaitingCount > 0;

  const showEmpty =
    !isLoading &&
    !showUnavailable &&
    !showQueryError &&
    !coverInputsFailed &&
    shifts.length === 0 &&
    !weekHasAway &&
    !hasUncoveredForViewer &&
    !hasAwaitingForViewer;
  const showContent =
    !isLoading &&
    !showUnavailable &&
    !showQueryError &&
    (shifts.length > 0 ||
      weekHasAway ||
      hasUncoveredForViewer ||
      hasAwaitingForViewer);
  // S12: "Schedule" means "my shifts this week" to a nanny and "the
  // household's weekly pattern" to a parent — the tab label stays uniform
  // (direction doc §11a) but the voice forks here, inside the screen. A
  // helper gets the PARENT voice, not a third one: `canViewParentSchedule`
  // already treats parent+helper as one audience for this exact screen (they
  // see the household's schedule, read-only), so the heading follows suit.
  const isNannyVoice = onboarding.role === SETUP_ROLES.NANNY;
  const familyName =
    activeHousehold.household?.name ?? t('household:untitledDraft');
  // "This week" only names the week on screen when it IS this week.
  const heading =
    isNannyVoice && weekOffset === 0
      ? t('shifts.nannyHeading')
      : t('shifts.parentHeading');
  // Rule H: the hero band carries at most H1 + one context line + one
  // anchor. `lead` IS that one context line — it names the carer and counts
  // the shifts, which is more than the generic `shifts.*Subtitle` ever said,
  // so the subtitle was dropped rather than stacked alongside it.
  const lead = isNannyVoice
    ? t(weekOffset === 0 ? 'lead.nanny' : 'lead.nannyCount', {
        count: coveringShifts.length,
      })
    : perCarerLead !== null
      ? perCarerLead
      : nannyFirstName
        ? t('lead.parent', {
            name: nannyFirstName,
            count: coveringDayCount,
          })
        : t('lead.parentNoCarer', {
            count: coveringDayCount,
          });

  // P0 0.2: a shared "No shifts yet" read as "you have nothing on" to a
  // nanny when the truth was "nobody has done their part yet" — fork by
  // viewer voice x whether an accepted pattern exists. An accepted pattern
  // with a genuinely empty week gets the plain, honest line for both.
  const hasAcceptedPattern = pattern?.status === 'accepted';
  const emptyState = hasAcceptedPattern
    ? { title: t('shifts.empty'), description: '' }
    : isNannyVoice
      ? {
          title: t('shifts.emptyPatternPendingTitle', { familyName }),
          description: t('shifts.emptyPatternPendingBody'),
        }
      : {
          title: t('shifts.emptyBuildParentTitle'),
          description: nannyFirstName
            ? t('shifts.emptyBuildParentBody', { name: nannyFirstName })
            : t('shifts.emptyBuildParentBodyNoCarer'),
          // No CTA. It used to offer "Build the usual week" here, but it
          // lived inside the `showEmpty` branch — which goes false the
          // moment `uncoveredWeek.totalCount > 0`, i.e. the moment the
          // parent types any care hours. The offer appeared once and then
          // disappeared. `SchedulePatternBanner` above now carries that act
          // in every pattern state, so a copy here is the same act offered
          // twice, one of them conditionally.
        };

  const showCrossFamily =
    calendarView === CALENDAR_VIEWS.CROSS_FAMILY &&
    // TIER0-CX-SPEC §5.2: household names are nanny-only. The switcher
    // already hides this view from a parent (CalendarViewSwitcher's
    // `nannyOnly`), but Rhythm now renders real household names, so the
    // gate belongs here too, where the data actually renders — not only
    // where the tab is offered.
    onboarding.role === SETUP_ROLES.NANNY &&
    !isLoading &&
    !showUnavailable &&
    !showQueryError &&
    (activeHousehold.households?.length ?? 0) >= 2;

  // D-S7: the C summary replaces the parent's one-carer lead; two or more
  // carers keep their per-carer breakdown as a quiet line, and the nanny
  // keeps her shift count. A past member keeps the read-only line.
  const leadLine = onboarding.isPastMember
    ? `${tCommon('readOnlyBadge')} · ${lead}`
    : isNannyVoice
      ? lead
      : perCarerLead;
  const factsReady =
    !isLoading &&
    !showUnavailable &&
    !showQueryError &&
    !onboarding.isPastMember;
  const { confirmedMin, askedMin, notBookedMin } = coverSummary.week;
  const summaryParts = [
    confirmedMin > 0
      ? t('summary.confirmed', { duration: formatDuration(confirmedMin) })
      : null,
    askedMin > 0
      ? t('summary.asked', { duration: formatDuration(askedMin) })
      : null,
    notBookedMin !== null && notBookedMin > 0
      ? t('summary.notBooked', { duration: formatDuration(notBookedMin) })
      : null,
  ].filter((part): part is string => part !== null);
  const summaryText =
    summaryParts.length > 0
      ? summaryParts.join(' · ')
      : t(canViewCover ? 'summary.nothingPlanned' : 'summary.noShifts');
  const statusByDate = factsReady
    ? new Map(coverSummary.days.map(day => [day.date, day.dayStatus]))
    : null;

  // The header scrolls with the content — it is handed to whichever view is
  // on screen as its list header, not stacked frozen above it.
  const header = (
    <View
      style={{
        gap: 8,
        paddingHorizontal: SCREEN_CONTENT_STYLE.padding,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      {/* The read-only reminder, layer 2 of the past-member design (see
          `ScreenHeader`'s `readOnly` docs): the explanation lives once, on
          Today's pinned card, and every other tab showing household data
          carries this one line. */}
      {leadLine ? (
        <Small
          testID={
            onboarding.isPastMember
              ? 'schedule-header-read-only'
              : 'schedule-lead'
          }
          className="text-muted-strong"
        >
          {leadLine}
        </Small>
      ) : null}
      {!isNannyVoice && carerList.length > 1 ? (
        <Small testID="schedule-week-total-note" className="text-muted-strong">
          {t('shifts.weekTotalAllCarers')}
        </Small>
      ) : null}
      {/* S11: the nanny's one link into her read-only usual week. Parent /
          helper reach theirs through the per-carer pattern rows. */}
      {isNannyVoice ? (
        <Button
          testID="schedule-shifts-usual-week-link"
          variant="ghost"
          size="sm"
          className="self-start"
          onPress={() =>
            router.push(
              `/(private)/schedule/usual-week?householdId=${activeHousehold.householdId}` as Href
            )
          }
        >
          {t('shifts.usualWeekLink')}
        </Button>
      ) : null}
      {patternBanner ?? null}
      {coverInputsFailed ? (
        <InlineRetry
          testID="schedule-cover-retry"
          message={t('cover.loadFailed')}
          onRetry={() => {
            void commitmentsQuery.refetch();
            void closuresQuery.refetch();
            void pendingPatternQuery.refetch();
            void timeOffQuery.refetch();
            void carersQuery.refetch();
          }}
        />
      ) : null}
    </View>
  );
  const navButton = (
    testID: string,
    label: string,
    icon: typeof ChevronLeft,
    disabled: boolean,
    onPress: () => void
  ) => (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className="h-touch w-touch items-center justify-center rounded-full bg-card"
      style={[elevation.row, disabled ? { opacity: 0.4 } : null]}
    >
      <Icon icon={icon} size={18} className="text-foreground" />
    </Pressable>
  );
  // Pinned above every scroller and every state (Direction C): title row,
  // week nav + summary, day strip. Paging needs the arrows even on an
  // empty or failed week, so nothing below can hide them.
  const controlsBar = (
    <View
      testID="schedule-controls-bar"
      style={{
        gap: 12,
        paddingHorizontal: SCREEN_CONTENT_STYLE.padding,
        paddingTop: SCREEN_CONTENT_STYLE.padding,
        paddingBottom: 8,
      }}
    >
      {showBack ? (
        <BackButton
          testID="schedule-shifts-back"
          onPress={() => router.back()}
          label={tCommon('back')}
        />
      ) : null}
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1">
          <H1 numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {heading}
          </H1>
          <Body
            testID="schedule-family-name"
            weight="semibold"
            numberOfLines={1}
            className="text-primary"
          >
            {familyName}
          </Body>
        </View>
        {isAgenda || weekOffset !== 0 ? (
          <Button
            testID="schedule-jump-today"
            variant="ghost"
            size="sm"
            onPress={() => {
              setWeekOffset(0);
              setNowRequest(n => n + 1);
            }}
          >
            {t('shifts.jumpToday')}
          </Button>
        ) : null}
        <Pressable
          testID="schedule-more"
          accessibilityRole="button"
          accessibilityLabel={t('more.label')}
          hitSlop={8}
          onPress={() => setMoreOpen(true)}
          className="h-touch w-touch items-center justify-center"
        >
          <Icon icon={MoreHorizontal} size={24} className="text-muted-strong" />
        </Pressable>
        {canAddExtra ? (
          <Button
            testID="schedule-shifts-add-extra"
            variant="default"
            size="icon"
            className="rounded-full"
            accessibilityLabel={t('shifts.addExtra')}
            onPress={() =>
              router.push('/(private)/schedule/shifts/extra' as Href)
            }
          >
            <Icon icon={Plus} size={20} className="text-primary-foreground" />
          </Button>
        ) : null}
        {/* Tab-root only: the pushed variant has its own back button. */}
        {showBack ? null : <SettingsHeaderButton />}
      </View>
      <View className="flex-row items-center justify-between gap-2">
        {navButton(
          'schedule-week-prev',
          t('shifts.previousWeek'),
          ChevronLeft,
          weekOffset <= -MAX_WEEKS_BACK,
          handlePreviousWeek
        )}
        <View className="min-w-0 flex-1 items-center">
          <Body testID="schedule-week-label" weight="bold" tabular>
            {weekRangeLabel}
          </Body>
          {/* Suppressed for a past member, and while the week loads or
              fails: "0h confirmed" is a factual claim the screen has no
              answer for yet (CLAUDE.md, ungated queries stating facts). */}
          {factsReady ? (
            <Small
              testID="schedule-week-total"
              tabular
              className="text-muted-foreground"
            >
              {summaryText}
            </Small>
          ) : null}
        </View>
        {navButton(
          'schedule-week-next',
          t('shifts.nextWeek'),
          ChevronRight,
          weekOffset >= MAX_WEEKS_FORWARD,
          handleNextWeek
        )}
      </View>
      <ScheduleDayStrip
        dates={weekDates}
        statusByDate={statusByDate}
        todayLocalDate={todayLocalDate}
      />
    </View>
  );
  // Agenda's FlashList has no horizontal padding of its own; the two
  // ScrollViews pad their content container, so the header cancels it.
  const gutterlessHeader = (
    <View style={{ marginHorizontal: -SCREEN_CONTENT_STYLE.padding }}>
      {header}
      {weekHasAway ? (
        <Small
          testID="schedule-away-summary"
          className="px-5.5 pb-2 text-muted-strong"
        >
          {isNannyVoice
            ? t('shifts.awaySummaryNanny')
            : t('shifts.awaySummary')}
        </Small>
      ) : null}
    </View>
  );

  return (
    <View
      testID="schedule-shifts-screen"
      style={{ flex: 1 }}
      className="bg-background"
    >
      <ScreenWash testID="schedule-screen-wash" kind="brand" />
      {controlsBar}
      {/* Only the states that render no scroller keep the header stacked. */}
      {showContent || showCrossFamily ? null : header}

      {isLoading ? (
        <View style={{ flex: 1 }} className="items-center justify-center">
          <LoadingIndicator />
        </View>
      ) : null}

      {showUnavailable ? (
        // 0.3: `inline` — content-sized, not a self-centering flex:1 box —
        // is the pattern every other illustrated empty state in this app
        // uses. `default` centres against the FULL screen height, but React
        // Navigation overlays the tab bar rather than shrinking content for
        // it, so the box was centring ~80px low of the visible area.
        <View testID="schedule-shifts-unavailable" style={{ flex: 1 }}>
          <EmptyState
            variant="inline"
            title={t('shifts.screenTitle')}
            description={t('shifts.unavailable')}
          />
        </View>
      ) : null}

      {showQueryError ? (
        <View
          testID="schedule-shifts-error"
          style={{ flex: 1, paddingBottom: tabBarScrollPadding }}
        >
          <ErrorState
            variant="network"
            onRetry={() => {
              void shiftsQuery.refetch();
            }}
          />
        </View>
      ) : null}

      {showEmpty && calendarView !== CALENDAR_VIEWS.CROSS_FAMILY ? (
        onboarding.isPastMember ? (
          // Every branch of `emptyState` above is written at someone still
          // employed — "No shifts yet" is an active nanny's quiet week, and
          // the pattern-pending copy promises a week somebody is still going
          // to build. Layer 4 replaces ONLY this empty state: a past member
          // whose week still holds shifts keeps the list, because that list
          // IS the read-only record the design preserves, and the header
          // chip already says it takes no writes.
          <PastMemberState
            testID="schedule-past-member"
            // Cross-namespace on purpose: `schedule` has no `pastMember`
            // pair yet, and this is the canonical wording. Swap to
            // `schedule:pastMember.*` the moment it lands — the description
            // still names time off, which is not what went quiet here.
            title={t('timeOff:pastMember.title')}
            description={t('timeOff:pastMember.description')}
          />
        ) : (
          <View testID="schedule-shifts-empty" style={{ flex: 1 }}>
            <EmptyState
              variant="inline"
              image={illustrations.emptySchedule}
              title={emptyState.title}
              description={emptyState.description}
            />
          </View>
        )
      ) : null}

      {showContent && calendarView === CALENDAR_VIEWS.AGENDA ? (
        <AgendaView
          listRef={agendaListRef}
          shifts={shifts}
          weekDates={weekDates}
          displayTimeZone={timeZone}
          timeOff={timeOff}
          householdTimeZone={timeZone}
          householdId={activeHousehold.householdId}
          uncoveredByDay={canViewCover ? uncoveredWeek.byDay : undefined}
          awaitingByDay={canViewCover ? uncoveredWeek.awaitingByDay : undefined}
          showUncoveredActions={canEditCover}
          focusUncoveredKey={scrollToUncoveredKey ?? focusUncoveredKey}
          nowRequest={nowRequest}
          commitments={canViewCover ? commitmentsQuery.data : undefined}
          pendingPattern={pendingPattern}
          listHeader={header}
          runningShiftIds={runningShiftIds}
          clockInAtByShiftId={clockInTimes}
          onShowNextWeek={
            weekOffset < MAX_WEEKS_FORWARD ? handleNextWeek : undefined
          }
          emptyDaysLabel={
            canViewCover && !coverInputsFailed
              ? t('agenda.noCarePlanned')
              : t('agenda.noShifts')
          }
        />
      ) : null}

      {showContent && calendarView === CALENDAR_VIEWS.WEEK_RIBBON ? (
        <WeekRibbonView
          shifts={shifts}
          displayTimeZone={timeZone}
          weekStartsOn={weekStartsOn}
          timeOff={timeOff}
          householdTimeZone={timeZone}
          weekDates={weekDates}
          uncoveredByDay={canViewCover ? uncoveredWeek.byDay : undefined}
          awaitingByDay={canViewCover ? uncoveredWeek.awaitingByDay : undefined}
          listHeader={gutterlessHeader}
        />
      ) : null}

      {showCrossFamily && activeHousehold.householdId ? (
        <CrossFamilyRhythmView
          households={activeHousehold.households}
          activeHouseholdId={activeHousehold.householdId}
          listHeader={gutterlessHeader}
        />
      ) : null}
      <ScheduleMoreSheet
        visible={moreOpen}
        onDismiss={() => setMoreOpen(false)}
        calendarView={calendarView}
        onChangeView={setCalendarView}
        showCoverExplainer={
          showContent && canEditCover && uncoveredWeek.totalCount > 0
        }
      />
    </View>
  );
}

/** @deprecated Prefer weekOffset + wallClockToUtcIso; kept for test imports. */
export { currentWeekRange } from '@/src/lib/wallClock';

export type { ScheduleShiftsScreenProps };
