/**
 * @module domains/inbox/components/InboxRow
 *
 * One triage row inside the Inbox group card. Extracted from `InboxScreen`'s
 * inline map so the row is testable on its own.
 *
 * The row is FLAT by design: the group card around it owns the lift via
 * `Card`'s internal `useElevation`, and per Rule D a dense list sits in one
 * card with an inset hairline rather than one elevated card per item. That
 * is why `isFirst` exists — the card already draws the top edge, so the
 * first row must not draw a hairline over it.
 *
 * `timeZone` and `householdName` are PROPS, not something this row resolves.
 * The Inbox is deliberately cross-household: each row formats in its own
 * household's zone and (when the viewer is in more than one) names that
 * household on the kind overline. A row that looked either up itself would
 * need the screen's lookup anyway. Passing them in keeps that decision
 * visible at the call site.
 */
import {
  Banknote,
  CalendarDays,
  Clock,
  type LucideIcon,
  Users,
} from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { useThemeColors } from '@/lib/design-tokens';
import { IconChip, type IconChipTone } from '@/src/components/ui/icon-chip';
import { PersonAvatar } from '@/src/components/ui/person-avatar';
import { Body, MetadataLabel, Small } from '@/src/components/ui/typography';
import type { InboxItem } from '@/src/domains/inbox/utils/buildInboxItems';
import { personOf } from '@/src/domains/inbox/utils/buildInboxItems';
import {
  actionLabelForItem,
  subtitleForItem,
  titleForItem,
} from '@/src/domains/inbox/utils/inboxItemCopy';

/** Direction C's leading chip for a row that names nobody (Hybrid-Inbox). */
function iconFor(kind: InboxItem['kind']): {
  icon: LucideIcon;
  tone: IconChipTone;
} {
  switch (kind) {
    case 'queried_week':
    case 'submitted_week':
    case 'stale_submitted_week':
    case 'submitted_week_waiting':
    case 'approved_week':
      return { icon: Clock, tone: 'hours' };
    case 'reimbursement_owed':
    case 'terms_proposal':
    case 'terms_proposal_sent':
    case 'terms_proposal_declined':
    case 'terms_ack':
    case 'terms_agreed':
      return { icon: Banknote, tone: 'brand' };
    case 'emergency_contact_missing':
      return { icon: Users, tone: 'people' };
    default:
      return { icon: CalendarDays, tone: 'schedule' };
  }
}

export interface InboxRowProps {
  item: InboxItem;
  /** The group card draws the top edge — the first row must not repeat it. */
  isFirst: boolean;
  /** This item's OWN household zone, never one zone for the whole list. */
  timeZone: string;
  /**
   * When set (including `null`), the kind overline becomes
   * `kindWithHousehold`. `null`/empty falls back to `common:theFamily`.
   * Omit (`undefined`) for single-household viewers and kinds with no
   * household id (`change_request`).
   */
  householdName?: string | null;
  onPress: () => void;
  /** The first row of "On you" gets the filled pill; every other is tonal. */
  primaryAction?: boolean;
}

export function InboxRow({
  item,
  isFirst,
  timeZone,
  householdName,
  onPress,
  primaryAction = false,
}: InboxRowProps) {
  const { t } = useTranslation('inbox');
  const colors = useThemeColors();
  const person = personOf(item);
  const chip = iconFor(item.kind);
  const kindLabel = t(`kinds.${item.kind}`);
  const kindOverline =
    householdName !== undefined
      ? t('kindWithHousehold', {
          kind: kindLabel,
          household: householdName || t('common:theFamily'),
        })
      : kindLabel;

  return (
    <Pressable
      testID={`inbox-item-${item.kind}-${item.id}`}
      accessibilityRole="button"
      onPress={onPress}
      className={
        isFirst
          ? 'flex-row items-center gap-3 p-4'
          : 'border-border border-t flex-row items-center gap-3 p-4'
      }
    >
      {person ? (
        <PersonAvatar
          testID={`inbox-item-avatar-${item.id}`}
          name={person.name}
          colour={person.colour}
          size="sm"
        />
      ) : (
        <View testID={`inbox-item-icon-${item.id}`}>
          <IconChip icon={chip.icon} tone={chip.tone} />
        </View>
      )}
      <View className="min-w-0 flex-1 gap-1">
        <MetadataLabel
          testID={`inbox-item-kind-${item.kind}`}
          className="text-muted-foreground"
        >
          {kindOverline}
        </MetadataLabel>
        <Body weight="semibold">{titleForItem(item, t, timeZone)}</Body>
        <Small className="text-muted-foreground">
          {subtitleForItem(item, t, timeZone)}
        </Small>
      </View>
      {/* Direction C's trailing pill: the SAME press as the row — a visible
          affordance, never a second action (no one-tap approve). */}
      <Pressable
        testID={`inbox-item-action-${item.kind}-${item.id}`}
        accessibilityRole="button"
        onPress={onPress}
        hitSlop={6}
        className={
          primaryAction
            ? 'h-[34px] items-center justify-center rounded-full bg-primary px-3.5'
            : 'h-[34px] items-center justify-center rounded-full px-3.5'
        }
        style={
          primaryAction ? undefined : { backgroundColor: colors.chip.plum }
        }
      >
        <Small
          weight="semibold"
          className={primaryAction ? 'text-primary-foreground' : 'text-primary'}
        >
          {actionLabelForItem(item, t)}
        </Small>
      </Pressable>
    </Pressable>
  );
}
