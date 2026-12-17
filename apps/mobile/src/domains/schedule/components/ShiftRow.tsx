/**
 * @module domains/schedule/components/ShiftRow
 *
 * One agenda shift row. Extracted from AgendaView so the row's three visual
 * modes (parent-cover, resolved, live) can be tested without FlashList.
 */
import type { HouseholdMember } from '@steadily-nanny/shared-types/schemas/household.schema';
import {
  SHIFT_KINDS,
  type Shift,
} from '@steadily-nanny/shared-types/schemas/shift.schema';
import { type Href, useRouter } from 'expo-router';
import { MoreHorizontal } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { remapChildSwatch } from '@/lib/design-tokens/palette';
import { Icon } from '@/lib/icons/iconWithClassName';
import { cn } from '@/lib/utils';
import { ChildChip } from '@/src/components/ui/child-chip';
import { PersonAvatar } from '@/src/components/ui/person-avatar';
import {
  StatusPill,
  type StatusPillProps,
} from '@/src/components/ui/status-pill';
import { Body, Small } from '@/src/components/ui/typography';
import { resolveMemberDisplayName } from '@/src/domains/schedule/utils/memberDisplayName';
import {
  formatShiftTime,
  isOutstandingCoverAsk,
  RESOLVED_STATUSES,
  shiftMinutes,
} from '@/src/domains/schedule/utils/shiftGrouping';
import { formatDuration } from '@/src/domains/timesheet/utils/duration';
import { formatDisplayDate } from '@/src/domains/timesheet/utils/week';
import { useRemoveParentCover } from '@/src/hooks/mutations/useRemoveParentCover';
import { localDateInZone } from '@/src/lib/localDate';
import { useElevation } from '~/lib/design-tokens/elevation';
import { useThemeColors } from '~/lib/design-tokens/useThemeColors';
import { TimeGutter } from './TimeGutter';

type ShiftStatusVariant = NonNullable<StatusPillProps['variant']>;

/** Module-level so the default prop is referentially stable across renders. */
const EMPTY_RUNNING_SHIFT_IDS: ReadonlySet<string> = new Set<string>();

const STATUS_TO_VARIANT: Record<Shift['status'], ShiftStatusVariant> = {
  draft: 'pending',
  pending: 'pending',
  confirmed: 'confirmed',
  declined: 'declined',
  cancelled: 'cancelled',
  completed: 'confirmed',
};

const STATUS_TO_LABEL_KEY: Record<Shift['status'], string> = {
  draft: 'shifts.statusDraft',
  pending: 'shifts.statusPending',
  confirmed: 'shifts.statusConfirmed',
  declined: 'shifts.statusDeclined',
  cancelled: 'shifts.statusCancelled',
  completed: 'shifts.statusCompleted',
};

interface ShiftRowChild {
  id: string;
  name: string;
  colour: string | null;
}

export function ShiftRow({
  shift,
  displayTimeZone,
  carerName,
  carerColour,
  assignedChildren,
  currentUserId,
  membersByUserId,
  memberLabels,
  showParentCoverUndo,
  coverUndoDisabledReason,
  runningShiftIds = EMPTY_RUNNING_SHIFT_IDS,
  clockedInAt = null,
  pendingAskActions,
}: {
  shift: Shift;
  displayTimeZone?: string | null;
  /** First name of the assigned carer — only passed once the household has
   * 2+ nanny/helper members (see `AgendaView`'s `showCarerNames`); a
   * single-carer household leaves this row exactly as it was before. */
  carerName?: string | null;
  /** Member colour for the avatar. Same gate as `carerName` — omitted
   * when the household has a single carer. */
  carerColour?: string | null;
  /** Resolved from `shift.shift_children` + the household children map.
   * Empty/absent means the row shows time and status only, as before. */
  assignedChildren?: ShiftRowChild[];
  currentUserId: string | null;
  membersByUserId: Map<string, HouseholdMember>;
  memberLabels: {
    you: string;
    someone: string;
    roleFallback: (role: 'owner' | 'parent' | 'nanny' | 'helper') => string;
  };
  showParentCoverUndo?: boolean;
  /** Set by `AgendaView` from `useCanWriteHousehold` — the closed-household
   * reason, or null/undefined when the reader may still act. This row is a
   * compact text-link, not a `Button`, so it doesn't fit `RestrictedActionButton`;
   * this reproduces that component's disabled+reason-beneath contract by hand. */
  coverUndoDisabledReason?: string | null;
  /** Ids of shifts someone is actually clocked into right now, resolved once
   * per screen (`ScheduleShiftsScreen`) from the household's week of time
   * entries. Apricot is the design system's reservation for "on the clock",
   * so the calendar alone must never spend it — P11: a nanny who was blocked
   * from clocking in watched her row go live anyway. Defaults to empty, i.e.
   * nobody is on the clock: a caller with no clock reading gets the honest
   * answer, not the loud one. */
  runningShiftIds?: ReadonlySet<string>;
  /** When the running entry on this shift clocked in — "Clocked in at …"
   * on the live row. Absent → no line (never invented from the shift). */
  clockedInAt?: string | null;
  /** An outstanding cover ask's action row (`PendingAskActions`), placed
   * under the row body inside the same card. Absent for every other caller
   * and row, which render exactly as before. */
  pendingAskActions?: ReactNode;
}) {
  const { t } = useTranslation('schedule');
  const router = useRouter();
  const elevation = useElevation();
  const colors = useThemeColors();
  const [askOpen, setAskOpen] = useState(false);
  const removeCover = useRemoveParentCover();
  const isParentCover = shift.kind === SHIFT_KINDS.PARENT_COVER;
  const variant = STATUS_TO_VARIANT[shift.status];
  const isResolved = !isParentCover && RESOLVED_STATUSES.has(shift.status);
  // "Shift in progress" (L2) — a currently-confirmed shift whose window
  // straddles now AND that someone is clocked into (`runningShiftIds`). Computed once per render, not a ticking clock: the row
  // is close enough to live the moment any refetch/refocus re-renders it,
  // and a per-second timer here would be a stopwatch nobody asked for.
  const startMs = new Date(shift.starts_at).getTime();
  const endMs = new Date(shift.ends_at).getTime();
  const nowMs = Date.now();
  const isLive =
    !isParentCover &&
    shift.status === 'confirmed' &&
    startMs <= nowMs &&
    nowMs < endMs &&
    runningShiftIds.has(shift.id);
  // Confirmed rows carry their green "Confirmed" pill (user decision,
  // 2026-11-25 phone review: the bare row didn't read as booked). Completed
  // rows stay pill-free — they're history on a muted ground. A running
  // shift keeps its pill too; the apricot bar says "on the clock".
  const showStatusPill = !isParentCover && shift.status !== 'completed';

  const parentCoverLabel = (() => {
    if (!isParentCover) return null;
    const parentId = shift.created_by;
    if (parentId && parentId === currentUserId) {
      return t('cover.parentCoveringRow');
    }
    const parentName = parentId
      ? resolveMemberDisplayName(
          parentId,
          currentUserId,
          membersByUserId,
          memberLabels
        ).split(' ')[0]
      : memberLabels.someone;
    return t('cover.parentCoveringBy', { parentName });
  })();

  const childChips =
    assignedChildren && assignedChildren.length > 0 ? assignedChildren : null;
  const startLabel = formatShiftTime(shift.starts_at, displayTimeZone);
  const endLabel = formatShiftTime(shift.ends_at, displayTimeZone);
  const gutter = (
    <TimeGutter
      testID={`schedule-shift-gutter-${shift.id}`}
      start={startLabel}
      end={endLabel}
      struck={isResolved}
    />
  );
  // Direction C: "Andrea · 9h"; on the clock, "Andrea · with Nia now".
  const childNames = (childChips ?? []).map(child => child.name).join(', ');
  const title = [
    carerName || null,
    isLive
      ? childNames
        ? t('shift.liveWith', { children: childNames })
        : t('shift.liveNow')
      : formatDuration(shiftMinutes(shift)),
  ]
    .filter(Boolean)
    .join(' · ');
  const zone = displayTimeZone ?? shift.timezone;
  const replyBy =
    isOutstandingCoverAsk(shift) && shift.cover_ask_expires_at
      ? t('shift.replyBy', {
          date: formatDisplayDate(
            localDateInZone(zone, new Date(shift.cover_ask_expires_at))
          ),
          time: formatShiftTime(shift.cover_ask_expires_at, displayTimeZone),
        })
      : null;

  const rowBody = (
    <>
      {isLive ? (
        // The apricot bar is the "on the clock" mark (P11: only for a
        // running entry). A plain View — never className on Animated.View.
        <View
          testID={`schedule-shift-live-${shift.id}`}
          style={{
            width: 4,
            alignSelf: 'stretch',
            borderRadius: 2,
            backgroundColor: colors.highlight,
          }}
        />
      ) : null}
      <View className="min-w-0 flex-1 gap-1">
        <Body
          testID={`schedule-shift-title-${shift.id}`}
          weight="semibold"
          tabular
          numberOfLines={1}
          className={isResolved ? 'text-muted-foreground' : undefined}
        >
          {title}
        </Body>
        {isLive && clockedInAt ? (
          <Small
            testID={`schedule-shift-clocked-in-${shift.id}`}
            className="text-muted-foreground"
          >
            {t('shift.clockedInAt', {
              time: formatShiftTime(clockedInAt, displayTimeZone),
            })}
          </Small>
        ) : null}
        {replyBy ? (
          <Small
            testID={`schedule-shift-reply-by-${shift.id}`}
            className="text-muted-foreground"
          >
            {replyBy}
          </Small>
        ) : null}
        {carerName ? (
          <View className="min-w-0 flex-row items-center gap-1.5">
            <PersonAvatar
              name={carerName}
              colour={carerColour ?? undefined}
              size="sm"
              testID={`schedule-shift-avatar-${shift.id}`}
            />
            <Small
              testID={`schedule-shift-carer-${shift.id}`}
              className="flex-1 text-muted-foreground"
              numberOfLines={1}
            >
              {carerName}
            </Small>
          </View>
        ) : null}
        {childChips ? (
          <View
            testID={`schedule-shift-children-${shift.id}`}
            className="flex-row flex-wrap gap-1"
          >
            {childChips.map(child => (
              <ChildChip
                key={child.id}
                name={child.name}
                colour={child.colour ?? undefined}
                testID={`schedule-shift-child-${child.id}`}
              />
            ))}
          </View>
        ) : null}
      </View>
      <View className="items-end gap-1">
        {showStatusPill ? (
          <StatusPill
            testID={`schedule-shift-status-${shift.id}`}
            variant={variant}
            label={t(STATUS_TO_LABEL_KEY[shift.status])}
          />
        ) : null}
        {shift.is_short_notice ? (
          <StatusPill
            testID={`schedule-shift-short-notice-${shift.id}`}
            variant="short-notice"
            label={t('shifts.shortNotice')}
          />
        ) : null}
        {pendingAskActions ? (
          // D-S5: Change / Withdraw the ask stay one tap away, under ⋯
          // (they are also on shift detail).
          <Pressable
            testID={`schedule-shift-ask-more-${shift.id}`}
            accessibilityRole="button"
            accessibilityLabel={t('shift.askMore')}
            accessibilityState={{ expanded: askOpen }}
            hitSlop={8}
            onPress={() => setAskOpen(open => !open)}
            className="items-center justify-center"
            style={{ minWidth: 32, minHeight: 32 }}
          >
            <Icon
              icon={MoreHorizontal}
              size={20}
              className="text-muted-strong"
            />
          </Pressable>
        ) : null}
      </View>
    </>
  );

  if (isParentCover) {
    // ONE line (user, 2026-11-25): "You're covering", muted, its times in
    // the gutter (Direction C). A single child rides as its colour dot (named for screen
    // readers); several children are dropped rather than wrap the row.
    const onlyChild = childChips?.length === 1 ? childChips[0] : null;
    const dotColour = onlyChild?.colour
      ? remapChildSwatch(onlyChild.colour)
      : null;
    return (
      <View className="mx-5.5 mb-2 flex-row gap-3">
        {gutter}
        <View
          testID={`schedule-shift-${shift.id}`}
          accessibilityRole="text"
          className="relative min-w-0 flex-1 flex-row items-center justify-between gap-2 rounded-row bg-muted p-3"
        >
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
            {onlyChild && dotColour ? (
              <View
                testID={`schedule-shift-child-${onlyChild.id}`}
                accessibilityLabel={onlyChild.name}
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: dotColour,
                }}
              />
            ) : null}
            <Body
              testID={`schedule-shift-line-${shift.id}`}
              tabular
              numberOfLines={1}
              className="flex-1 text-muted-foreground"
            >
              {parentCoverLabel}
            </Body>
          </View>
          {showParentCoverUndo ? (
            <View>
              <Pressable
                testID={`schedule-parent-cover-undo-${shift.id}`}
                accessibilityRole="button"
                accessibilityState={{
                  disabled:
                    removeCover.isPending || Boolean(coverUndoDisabledReason),
                }}
                accessibilityHint={coverUndoDisabledReason ?? undefined}
                hitSlop={8}
                disabled={
                  removeCover.isPending || Boolean(coverUndoDisabledReason)
                }
                onPress={() =>
                  void removeCover.mutateAsync({ shiftId: shift.id })
                }
              >
                <Small
                  className={
                    coverUndoDisabledReason
                      ? 'text-muted-foreground'
                      : 'text-primary'
                  }
                  weight="medium"
                >
                  {t('cover.undoCovering')}
                </Small>
              </Pressable>
              {coverUndoDisabledReason ? (
                <Small
                  testID={`schedule-parent-cover-undo-${shift.id}-reason`}
                  className="mt-1 text-muted-foreground"
                >
                  {coverUndoDisabledReason}
                </Small>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  const rowStyle = isLive
    ? [elevation.liveCard, { backgroundColor: elevation.liveCardBackground }]
    : isResolved
      ? undefined
      : elevation.row;

  return (
    <View className="mx-5.5 mb-2 flex-row gap-3">
      {gutter}
      <Pressable
        testID={`schedule-shift-${shift.id}`}
        accessibilityRole="button"
        onPress={() =>
          router.push(`/(private)/schedule/shifts/${shift.id}` as Href)
        }
        className={cn(
          'relative min-w-0 flex-1 gap-2 rounded-row p-3',
          isResolved ? 'bg-muted' : isLive ? undefined : 'bg-card'
        )}
        style={rowStyle}
      >
        <View className="flex-row items-center gap-3">{rowBody}</View>
        {pendingAskActions && askOpen ? pendingAskActions : null}
      </Pressable>
    </View>
  );
}
