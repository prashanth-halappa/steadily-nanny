/**
 * @module domains/settings/components/SettingsRows
 *
 * The two row shapes on the Settings root (docs/design/screens-settings.md
 * §2.1): a navigating row (chevron, optional value or value skeleton) and an
 * external-link row. Rows sit inside ONE `Card` per group; the card lifts,
 * the rows do not.
 */
import {
  ChevronRight,
  ExternalLink,
  type LucideIcon,
} from 'lucide-react-native';
import { View } from 'react-native';
import { AnimatedPressable } from '@/lib/animations';
import { Icon } from '@/lib/icons/iconWithClassName';
import { IconChip, type IconChipTone } from '@/src/components/ui/icon-chip';
import { SkeletonShimmer } from '@/src/components/ui/skeleton-shimmer';
import { Body, Small } from '@/src/components/ui/typography';

// Row height: 52, not the 44 touch minimum — a 14-row screen at the bare
// minimum reads as cramped (docs/design/01-LAWS.md).
const ROW_MIN_HEIGHT = 52;

export function SettingsNavRow({
  testID,
  label,
  icon,
  tone,
  value,
  valuePending,
  onPress,
}: {
  testID: string;
  label: string;
  icon: LucideIcon;
  tone: IconChipTone;
  value?: string;
  /** Skeleton in the value slot — never a value that then jumps in. */
  valuePending?: boolean;
  onPress: () => void;
}) {
  return (
    <AnimatedPressable testID={testID} onPress={onPress}>
      <View
        className="flex-row items-center gap-3 px-4"
        style={{ minHeight: ROW_MIN_HEIGHT }}
      >
        <IconChip tone={tone} icon={icon} size="sm" />
        <Body className="flex-1 text-foreground">{label}</Body>
        {valuePending ? (
          <SkeletonShimmer
            testID={`${testID}-value-skeleton`}
            width={60}
            height={14}
          />
        ) : value ? (
          <Small
            className="shrink text-muted-foreground"
            numberOfLines={1}
            style={{ maxWidth: '45%' }}
          >
            {value}
          </Small>
        ) : null}
        <Icon icon={ChevronRight} size={20} className="text-muted-foreground" />
      </View>
    </AnimatedPressable>
  );
}

export function SettingsExternalRow({
  testID,
  label,
  icon,
  tone,
  onPress,
}: {
  testID: string;
  label: string;
  icon: LucideIcon;
  tone: IconChipTone;
  onPress: () => void;
}) {
  return (
    <AnimatedPressable testID={testID} onPress={onPress}>
      <View
        className="flex-row items-center gap-3 px-4"
        style={{ minHeight: ROW_MIN_HEIGHT }}
      >
        <IconChip tone={tone} icon={icon} size="sm" />
        <Body className="flex-1 text-foreground">{label}</Body>
        <Icon icon={ExternalLink} size={18} className="text-muted-foreground" />
      </View>
    </AnimatedPressable>
  );
}
