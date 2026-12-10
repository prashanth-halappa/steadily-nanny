/**
 * @module widgets/ShiftActivity
 *
 * The SERVER-driven Live Activity for a confirmed shift, on the nanny's AND
 * the parents' phones, from 30 minutes before the start until clock-out.
 * The API starts, updates and ends it over APNs (push-to-start); the app
 * never starts one. Its content-state names this layout, which is why the
 * factory below must have been constructed at least once on the device
 * (`src/lib/shiftLiveActivityTokens.ts` → `registerShiftActivityLayouts`):
 * that is what writes this function's source into the App Group, and a push
 * naming a layout that was never stored renders an error.
 *
 * Same rules as `OnTheClock.tsx`, for the same reasons — read its header:
 * the body is serialized and evaluated in a bare JavaScriptCore context, so
 * it may only reference the `@expo/ui` globals; colours are inlined literals
 * pinned by `__tests__/ShiftActivity.palette.test.ts`; no seconds, no
 * `Text(date:)`, no Intl. Every string arrives finished from the server
 * (`ShiftActivityProps`), formatted in the household's zone.
 *
 * Phases: `upcoming` (states the start), `awaitingClockIn` (NEUTRAL — no
 * amber, no warning glyph: docs/design/02-VOICE.md does not grade the
 * reader), `onTheClock` (the live card + progress bar), `ended` (receipt).
 *
 * The progress bar is computed at render, and the body re-runs only when a
 * new content-state arrives (GOLDEN-FIXES #38) — so it advances on each
 * server push, not continuously. At a 9-hour shift that is invisible.
 */
import {
  HStack,
  Image,
  ProgressView,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityElement,
  accessibilityLabel,
  activityBackgroundTint,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  monospacedDigit,
  padding,
  progressViewStyle,
  tint,
  widgetURL,
} from '@expo/ui/swift-ui/modifiers';
import {
  SHIFT_ACTIVITY_LAYOUT,
  type ShiftActivityProps,
} from '@steadily-nanny/shared-types/schemas/liveActivity.schema';
import { createLiveActivitySafe } from '@/src/lib/expoWidgets';

function ShiftActivityView(props: ShiftActivityProps) {
  'widget';
  // Daylight `palette.dark` (lib/design-tokens/palette.ts). Inlined, not
  // imported — see OnTheClock.tsx's header for why that is not optional.
  const FG = '#F1EAF0'; // foreground
  const MUTED = '#B2A4B3'; // mutedForeground
  const APRICOT = '#F2954B'; // highlight
  const GREEN = '#6FB98A'; // success
  const CARD = '#241C26'; // card
  const CARD_LIVE = '#342629'; // liveCardBackground('dark')

  const live = props.phase === 'onTheClock';
  const ended = props.phase === 'ended';
  const accent = live ? APRICOT : ended ? GREEN : MUTED;
  const glyphName = live
    ? 'clock.fill'
    : ended
      ? 'checkmark.circle.fill'
      : props.phase === 'upcoming'
        ? 'calendar'
        : 'clock';

  const startMs = new Date(props.scheduledStartIso).getTime();
  const endMs = new Date(props.scheduledEndIso).getTime();
  const barValue =
    live &&
    Number.isFinite(startMs) &&
    Number.isFinite(endMs) &&
    endMs > startMs
      ? Math.min(1, Math.max(0, (Date.now() - startMs) / (endMs - startMs)))
      : null;
  const bar =
    barValue !== null ? (
      <ProgressView
        value={barValue}
        modifiers={[
          progressViewStyle('linear'),
          frame({ height: 4 }),
          tint(APRICOT),
        ]}
      />
    ) : null;

  const spokenLabel = `${props.title}. ${props.statusLabel}. ${props.windowLabel}`;

  const glyph = (size: number) => (
    <Image
      systemName={glyphName}
      size={size}
      modifiers={[foregroundStyle(accent)]}
    />
  );

  const banner = (
    <VStack
      alignment="leading"
      spacing={8}
      modifiers={[
        padding({ all: 14 }),
        frame({ maxWidth: 10000, alignment: 'leading' }),
        activityBackgroundTint(live ? CARD_LIVE : CARD),
        widgetURL(props.bodyUrl),
        accessibilityElement('combine'),
        accessibilityLabel(spokenLabel),
      ]}
    >
      <HStack alignment="center" spacing={8}>
        {glyph(15)}
        <Text
          modifiers={[
            font({ size: 16, weight: 'semibold' }),
            foregroundStyle(FG),
            lineLimit(1),
            minimumScaleFactor(0.85),
          ]}
        >
          {props.title}
        </Text>
        <Spacer />
      </HStack>
      <Text
        modifiers={[
          font({ size: 20, weight: 'semibold', design: 'rounded' }),
          foregroundStyle(ended ? GREEN : FG),
          monospacedDigit(),
          lineLimit(1),
          minimumScaleFactor(0.8),
        ]}
      >
        {props.statusLabel}
      </Text>
      <Text
        modifiers={[
          font({ size: 13 }),
          foregroundStyle(MUTED),
          monospacedDigit(),
          lineLimit(1),
          minimumScaleFactor(0.85),
        ]}
      >
        {props.windowLabel}
      </Text>
      {bar}
    </VStack>
  );

  const compactLabel = (
    <Text
      modifiers={[
        font({ size: 14, weight: 'semibold', design: 'rounded' }),
        foregroundStyle(FG),
        monospacedDigit(),
        lineLimit(1),
        minimumScaleFactor(0.8),
      ]}
    >
      {props.compactLabel}
    </Text>
  );

  return {
    banner,
    minimal: glyph(14),
    compactLeading: glyph(14),
    compactTrailing: compactLabel,
    expandedLeading: (
      <HStack
        alignment="center"
        spacing={6}
        modifiers={[padding({ leading: 4 })]}
      >
        {glyph(13)}
        <Text
          modifiers={[font({ size: 13 }), foregroundStyle(MUTED), lineLimit(1)]}
        >
          {props.title}
        </Text>
      </HStack>
    ),
    expandedTrailing: (
      <VStack modifiers={[padding({ trailing: 4 })]}>{compactLabel}</VStack>
    ),
    expandedBottom: (
      <VStack
        alignment="leading"
        spacing={8}
        modifiers={[
          padding({ horizontal: 4, bottom: 2 }),
          frame({ maxWidth: 10000, alignment: 'leading' }),
          accessibilityElement('combine'),
          accessibilityLabel(spokenLabel),
        ]}
      >
        <Text
          modifiers={[
            font({ size: 15, weight: 'semibold' }),
            foregroundStyle(ended ? GREEN : FG),
            lineLimit(1),
            minimumScaleFactor(0.8),
          ]}
        >
          {props.statusLabel}
        </Text>
        <Text
          modifiers={[
            font({ size: 13 }),
            foregroundStyle(MUTED),
            monospacedDigit(),
            lineLimit(1),
          ]}
        >
          {props.windowLabel}
        </Text>
        {bar}
      </VStack>
    ),
  };
}

/**
 * Constructing this registers the layout with the native module (stores its
 * source in the App Group), so it is imported lazily, iOS only — never on
 * Android, never under `bun:test`.
 */
export const ShiftActivityFactory = createLiveActivitySafe<ShiftActivityProps>(
  SHIFT_ACTIVITY_LAYOUT,
  ShiftActivityView
);
