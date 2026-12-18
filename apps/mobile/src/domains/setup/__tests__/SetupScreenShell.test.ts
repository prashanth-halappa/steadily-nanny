/**
 * @module domains/setup/__tests__/SetupScreenShell.test
 *
 * Source-inspection guard: SetupScreenShell must not re-apply the top safe-area
 * inset — `(private)/_layout.tsx` and `onboarding/_layout.tsx` own that edge.
 * The BOTTOM edge is deliberately absent too: the pinned CTA carries its own
 * `pb-8`, and with the keyboard inset in place a bottom inset would be
 * counted a second time on top of the keyboard's own height.
 */
import { beforeAll, describe, expect, it } from 'bun:test';
import { join } from 'node:path';

const shellPath = join(__dirname, '../components/SetupScreenShell.tsx');
let shellSource: string;

beforeAll(async () => {
  shellSource = await Bun.file(shellPath).text();
});

describe('SetupScreenShell safe-area edges', () => {
  it('applies left/right safe area only — neither top nor bottom', () => {
    expect(shellSource).toContain("edges={['left', 'right']}");
    expect(shellSource).not.toMatch(/edges=\{[^}]*'top'/);
    expect(shellSource).not.toMatch(/edges=\{[^}]*'bottom'/);
  });

  it('lifts the scroll body and the pinned CTA by the keyboard height (KeyboardAvoidingView did not)', () => {
    expect(shellSource).not.toContain('<KeyboardAvoidingView');
    expect(shellSource).toContain("'keyboardWillShow'");
    expect(shellSource).toContain("'keyboardWillHide'");
    const wrap = shellSource.indexOf('paddingBottom: keyboardInset');
    expect(wrap).toBeGreaterThan(-1);
    // The padded wrapper opens before the ScrollView and the CTA sits inside it.
    expect(wrap).toBeLessThan(shellSource.indexOf('<ScrollView'));
    expect(shellSource.indexOf('-cta')).toBeGreaterThan(wrap);
  });
});
