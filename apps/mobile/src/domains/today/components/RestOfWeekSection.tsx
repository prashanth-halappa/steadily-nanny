/**
 * @module domains/today/components/RestOfWeekSection
 *
 * Direction C's parent "Rest of the week" body (the "Rest of the week" /
 * "Schedule" header is `ThisWeekCard`'s Section). Rows from tomorrow to the
 * end of the household's week:
 * - a shift: "18:00–21:00 · Andrea", "Asked" while pending; opens the shift
 *   (`today-next-up-${id}`, the same testID the next-up rows carry);
 * - a gap: "9:00–13:00 · Nia", "Not booked", and Ask {carer} for a parent
 *   editor (same extra-shift route and gates as TodayCoverage's ask);
 * - a pending usual-week slice: "Asked";
 * - empty days folded: "Sat–Sun · No care planned".
 *
 * Every row is a fact about cover, so nothing renders until shifts,
 * commitments, closures and patterns have ALL settled — a failed read is a
 * retry, never an empty week (docs/CROSS-CUTTING-DEFECT-PATTERNS.md §B).
 *
 * With no shift left this week it falls back to the existing next-up card
 * (`ThisWeeksShiftsCard`): the next shift even if it is next week, and the
 * "you haven't set the week" explanation with its builder CTA. Nothing that
 * card did for a parent is lost.
 */
import type { Child } from '@steadily-nanny/shared-types/schemas/child.schema';
import { SHIFT_KINDS } from '@steadily-nanny/shared-types/schemas/shift.schema';
import { type Href, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { useElevation } from '@/lib/design-tokens';
import { spacing } from '@/lib/design-tokens/spacing';
import { InlineRetry } from '@/src/components/custom/InlineRetry';
import { RestrictedActionButton } from '@/src/components/custom/RestrictedActionButton';
import { SkeletonShimmer } from '@/src/components/ui/skeleton-shimmer';
import { StatusPill } from '@/src/components/ui/status-pill';
import { Figure, MetadataLabel, Small } from '@/src/components/ui/typography';
import { ThisWeeksShiftsCard } from '@/src/domains/schedule';
import { useHouseholdCarers } from '@/src/domains/schedule/hooks/useHouseholdCarers';
import { buildCoverDays } from '@/src/domains/schedule/utils/coverDays';
import { resolveCarerName } from '@/src/domains/schedule/utils/memberDisplayName';
import { resolveActivePattern } from '@/src/domains/schedule/utils/patternPrecedence';
import { formatClockTime } from '@/src/domains/timesheet/utils/duration';
import { useCanWriteHousehold } from '@/src/hooks/queries/useCanWriteHousehold';
import { useChildren } from '@/src/hooks/queries/useChildren';
import { useHouseholdClosures } from '@/src/hooks/queries/useHouseholdClosures';
import { useHouseholdCommitments } from '@/src/hooks/queries/useHouseholdCommitments';
import { useRestrictedAction } from '@/src/hooks/queries/useRestrictedAction';
import { useSchedulePattern } from '@/src/hooks/queries/useSchedulePattern';
import { useSchedulePatterns } from '@/src/hooks/queries/useSchedulePatterns';
import { useShiftsRange } from '@/src/hooks/queries/useShiftsRange';
import { addLocalDays } from '@/src/lib/localDate';
import { utcIsoToWallClockHHMM, wallClockToUtcIso } from '@/src/lib/wallClock';
import {
  buildRestOfWeekRows,
  type RestOfWeekRow,
  remainingWeekDates,
} from '../utils/restOfWeek';

interface RestOfWeekSectionProps {
  householdId: string;
  /** Household IANA zone — never the device's (GOLDEN-FIXES #21). */
  timeZone: string;
  weekStartsOn: number;
  /** A parent editor who is still a member — the only viewer who may ask. */
  canAsk: boolean;
}

function firstToken(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

function weekdayOf(dateISO: string): number {
  return new Date(`${dateISO}T00:00:00Z`).getUTCDay();
}

export function RestOfWeekSection({
  householdId,
  timeZone,
  weekStartsOn,
  canAsk,
}: RestOfWeekSectionProps) {
  const { t } = useTranslation('today');
  const { t: tSchedule } = useTranslation('schedule');
  const { t: tErrors } = useTranslation('errors');
  const { t: tCommon } = useTranslation('common');
  const router = useRouter();
  const elevation = useElevation();

  const dates = useMemo(
    () => remainingWeekDates(timeZone, weekStartsOn, Date.now()),
    [timeZone, weekStartsOn]
  );
  const firstDate = dates[0];
  const lastDate = dates.at(-1);
  const from = firstDate ? wallClockToUtcIso(firstDate, '00:00', timeZone) : '';
  const to = lastDate
    ? wallClockToUtcIso(addLocalDays(lastDate, 1), '00:00', timeZone)
    : '';

  const shiftsQuery = useShiftsRange(firstDate ? householdId : null, from, to);
  const commitmentsQuery = useHouseholdCommitments(householdId);
  const closuresQuery = useHouseholdClosures(householdId);
  const patternsQuery = useSchedulePatterns(householdId);
  const pattern = resolveActivePattern(patternsQuery.data ?? []);
  const pendingPatternQuery = useSchedulePattern(
    pattern?.status === 'pending' ? pattern.id : null
  );
  const childrenQuery = useChildren(householdId);
  const carersQuery = useHouseholdCarers(householdId);
  const canWrite = useCanWriteHousehold(householdId);
  const askRestriction = useRestrictedAction({
    householdId,
    action: tSchedule('cover.restrictedActionAskCover'),
  });
  const closedReason =
    !canWrite.isLoading && !canWrite.canWrite
      ? tCommon('householdClosedReason')
      : null;

  const pendingPattern = pendingPatternQuery.data ?? null;
  const rows = useMemo(() => {
    if (dates.length === 0) return [];
    const shifts = shiftsQuery.data ?? [];
    return buildRestOfWeekRows({
      dates,
      shifts,
      cover: buildCoverDays({
        dates,
        timeZone,
        commitments: commitmentsQuery.data ?? [],
        shifts,
        closures: closuresQuery.data ?? [],
        pendingPattern,
      }),
    });
  }, [
    dates,
    timeZone,
    shiftsQuery.data,
    commitmentsQuery.data,
    closuresQuery.data,
    pendingPattern,
  ]);

  // No days left this week (the week's last day): only the fallback speaks.
  if (dates.length === 0) return <ThisWeeksShiftsCard />;

  const sources = [
    shiftsQuery,
    commitmentsQuery,
    closuresQuery,
    patternsQuery,
    ...(pattern?.status === 'pending' ? [pendingPatternQuery] : []),
  ];
  if (sources.some(source => source.isError)) {
    return (
      <InlineRetry
        testID="today-shifts-retry"
        message={tErrors('network')}
        onRetry={() => {
          for (const source of sources) {
            if (source.isError) void source.refetch();
          }
        }}
      />
    );
  }
  if (sources.some(source => source.isLoading)) {
    return (
      <View testID="today-shifts-skeleton" className="gap-2">
        <SkeletonShimmer width="40%" height={12} />
        <SkeletonShimmer width="100%" height={36} />
      </View>
    );
  }

  const carers = carersQuery.data ?? [];
  const soleCarer = carers.length === 1 ? carers[0] : undefined;
  const soleCarerFirst = soleCarer
    ? firstToken(resolveCarerName(soleCarer, ''))
    : '';
  const carerById = new Map(carers.map(carer => [carer.user_id, carer]));
  const children: readonly Child[] = childrenQuery.data ?? [];
  const childFirst = (childId: string) =>
    firstToken(children.find(child => child.id === childId)?.name ?? '');
  const dayLabel = (date: string) =>
    `${tSchedule(`weekdayShort.${weekdayOf(date)}`)} ${Number(date.slice(8))}`;
  const hasShiftRows = rows.some(row => row.kind === 'shift');

  const askHref = (row: Extract<RestOfWeekRow, { kind: 'gap' }>): Href => {
    const params = new URLSearchParams({
      date: row.date,
      start: utcIsoToWallClockHHMM(row.window.startsAt, timeZone),
      end: utcIsoToWallClockHHMM(row.window.endsAt, timeZone),
      childId: row.window.childId,
    });
    if (soleCarer) params.set('carerId', soleCarer.user_id);
    return `/(private)/schedule/shifts/extra?${params.toString()}` as Href;
  };

  const range = (startsAt: string, endsAt: string) => ({
    start: formatClockTime(startsAt, timeZone),
    end: formatClockTime(endsAt, timeZone),
  });

  const renderRow = (row: RestOfWeekRow, index: number) => {
    const rowStyle = { minHeight: spacing.minTouchTarget };
    if (row.kind === 'empty') {
      const label =
        row.fromDate === row.toDate
          ? dayLabel(row.fromDate)
          : `${tSchedule(`weekdayShort.${weekdayOf(row.fromDate)}`)}–${tSchedule(`weekdayShort.${weekdayOf(row.toDate)}`)}`;
      return (
        <View
          key={`empty-${row.fromDate}`}
          testID={`today-rest-of-week-empty-${row.fromDate}`}
          className="flex-row items-center gap-3 px-4 py-3"
          style={rowStyle}
        >
          <MetadataLabel className="w-14 text-muted-foreground">
            {label}
          </MetadataLabel>
          <Small className="flex-1 text-muted-foreground">
            {t('restOfWeek.noCare')}
          </Small>
        </View>
      );
    }
    if (row.kind === 'shift') {
      const shift = row.shift;
      const name =
        shift.kind === SHIFT_KINDS.PARENT_COVER
          ? tSchedule('detail.you')
          : firstToken(
              resolveCarerName(
                shift.carer_id ? carerById.get(shift.carer_id) : undefined,
                ''
              )
            );
      return (
        <Pressable
          key={shift.id}
          testID={`today-next-up-${shift.id}`}
          accessibilityRole="button"
          className="flex-row items-center gap-3 px-4 py-3"
          style={rowStyle}
          onPress={() =>
            router.push(`/(private)/schedule/shifts/${shift.id}` as Href)
          }
        >
          <MetadataLabel className="w-14 text-muted-strong">
            {dayLabel(row.date)}
          </MetadataLabel>
          <Figure className="flex-1" numberOfLines={1}>
            {t('restOfWeek.row', {
              ...range(shift.starts_at, shift.ends_at),
              name,
            })}
          </Figure>
          {row.asked ? (
            <StatusPill variant="pending" label={t('restOfWeek.asked')} />
          ) : null}
        </Pressable>
      );
    }
    const windowLine = t('restOfWeek.row', {
      ...range(row.window.startsAt, row.window.endsAt),
      name: childFirst(row.window.childId),
    });
    if (row.kind === 'awaiting') {
      return (
        <View
          key={`awaiting-${row.date}-${index}`}
          className="flex-row items-center gap-3 px-4 py-3"
          style={rowStyle}
        >
          <MetadataLabel className="w-14 text-muted-strong">
            {dayLabel(row.date)}
          </MetadataLabel>
          <Figure className="flex-1" numberOfLines={1}>
            {windowLine}
          </Figure>
          <StatusPill variant="pending" label={t('restOfWeek.asked')} />
        </View>
      );
    }
    const gapIndex = rows
      .slice(0, index)
      .filter(other => other.kind === 'gap' && other.date === row.date).length;
    return (
      <View
        key={`gap-${row.date}-${index}`}
        className="flex-row items-center gap-3 px-4 py-3"
        style={rowStyle}
      >
        <MetadataLabel className="w-14 text-muted-strong">
          {dayLabel(row.date)}
        </MetadataLabel>
        <View className="flex-1 gap-1">
          <Figure numberOfLines={1}>{windowLine}</Figure>
          <StatusPill variant="uncovered" label={t('restOfWeek.notBooked')} />
        </View>
        {canAsk ? (
          <RestrictedActionButton
            testID={`today-rest-of-week-ask-${row.date}-${gapIndex}`}
            size="sm"
            label={
              soleCarerFirst
                ? t('restOfWeek.askCarer', { name: soleCarerFirst })
                : t('restOfWeek.askSomeone')
            }
            reason={askRestriction.reason ?? closedReason}
            onPress={() => router.push(askHref(row))}
          />
        ) : null}
      </View>
    );
  };

  return (
    <View className="gap-4">
      <View
        testID={hasShiftRows ? 'today-shifts-card' : 'today-rest-of-week'}
        className="rounded-card bg-card"
        style={elevation.row}
      >
        {rows.map(renderRow)}
      </View>
      {/* "Next: …" — nothing booked for the rest of this week, so the next
          shift (or why there is none) comes from the existing card. */}
      {hasShiftRows ? null : <ThisWeeksShiftsCard />}
    </View>
  );
}
