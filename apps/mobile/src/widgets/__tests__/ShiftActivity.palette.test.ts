/**
 * @module widgets/__tests__/ShiftActivity.palette.test
 *
 * Same guard as `OnTheClock.palette.test.ts`: the `'widget'` body is
 * serialized into a bare JavaScriptCore context, so its colours are inlined
 * literals — this keeps them equal to `palette.dark`, and keeps the
 * `awaitingClockIn` phase free of the warning colour (voice: no grading).
 */
import { describe, expect, it } from 'bun:test';
import { liveCardBackground } from '@/lib/design-tokens/elevation';
import { palette } from '@/lib/design-tokens/palette';

const source = await Bun.file(
  new URL('../ShiftActivity.tsx', import.meta.url)
).text();

const INLINED_COLOURS = {
  FG: 'foreground',
  MUTED: 'mutedForeground',
  APRICOT: 'highlight',
  GREEN: 'success',
  CARD: 'card',
} as const;

describe('ShiftActivity inlined palette', () => {
  for (const [local, token] of Object.entries(INLINED_COLOURS)) {
    it(`${local} still equals palette.dark.${token}`, () => {
      expect(source).toContain(
        `const ${local} = '${palette.dark[token].hex}';`
      );
    });
  }

  it('CARD_LIVE still equals liveCardBackground(dark)', () => {
    expect(source).toContain(
      `const CARD_LIVE = '${liveCardBackground('dark')}';`
    );
  });

  it('never uses the warning colour or a warning glyph', () => {
    expect(source).not.toContain(palette.dark.warning.hex);
    expect(source).not.toContain('exclamationmark');
  });

  it('pulls in nothing the widget extension cannot resolve', () => {
    const valueImports = [
      ...source.matchAll(/^import (?!type )[\s\S]*?from '([^']+)';/gm),
    ].map(match => match[1]);
    expect(valueImports.sort()).toEqual([
      '@/src/lib/expoWidgets',
      '@expo/ui/swift-ui',
      '@expo/ui/swift-ui/modifiers',
      // SHIFT_ACTIVITY_LAYOUT is read by the factory call OUTSIDE the
      // serialized body; the body itself only touches props and globals.
      '@steadily-nanny/shared-types/schemas/liveActivity.schema',
    ]);
  });
});
