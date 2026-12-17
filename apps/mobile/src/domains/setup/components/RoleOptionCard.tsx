/**
 * @module domains/setup/components/RoleOptionCard
 *
 * A single selectable "I'm a parent" / "I'm a nanny" card for the role-fork
 * screen. Uses `AnimatedPressable` (Reanimated `createAnimatedComponent(Pressable)`).
 * GOLDEN-FIXES #2 forbids NativeWind `className` on Reanimated `Animated.View`
 * specifically — Pressable-based animated wrappers are the established exception
 * (same pattern as `button.tsx` and Settings rows).
 */
import { Clock, Home } from 'lucide-react-native';
import { View } from 'react-native';
import { AnimatedPressable } from '@/lib/animations';
import { ChevronRight } from '@/lib/icons/ChevronRight';
import { Body, H4 } from '@/src/components/ui/typography';
import { useThemeColors } from '~/lib/design-tokens/useThemeColors';

interface RoleOptionCardProps {
  title: string;
  description: string;
  selected: boolean;
  onPress: () => void;
  /** Role-screen look (icon tile + chevron); other pickers omit it. */
  icon?: 'parent' | 'nanny';
  testID?: string;
}

export function RoleOptionCard({
  title,
  description,
  selected,
  onPress,
  icon,
  testID,
}: RoleOptionCardProps) {
  const colors = useThemeColors();

  return (
    <AnimatedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      scaleIntensity="subtle"
      onPress={onPress}
      style={{
        borderRadius: 20,
        borderWidth: 2,
        padding: 16,
        borderColor: selected ? colors.primary : colors.border,
        backgroundColor: selected ? colors.secondary : colors.card,
      }}
    >
      <View className="flex-row items-center gap-3.5">
        {icon ? (
          <View
            className="h-11 w-11 items-center justify-center rounded-2xl"
            style={{ backgroundColor: colors.secondary }}
          >
            {icon === 'parent' ? (
              <Home size={22} color={colors.primary} />
            ) : (
              <Clock size={22} color={colors.primary} />
            )}
          </View>
        ) : null}
        <View className="flex-1 gap-1">
          <H4 className={selected ? 'text-primary' : undefined}>{title}</H4>
          <Body
            testID={testID ? `${testID}-description` : undefined}
            className="text-muted-foreground"
          >
            {description}
          </Body>
        </View>
        {icon ? (
          <View testID={testID ? `${testID}-chevron` : undefined}>
            <ChevronRight size={18} color={colors.mutedForeground} />
          </View>
        ) : null}
      </View>
    </AnimatedPressable>
  );
}

export type { RoleOptionCardProps };
