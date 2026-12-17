/**
 * @module domains/setup/__tests__/RoleScreen.restyle.test
 * Direction C: role cards carry an icon + chevron, the illustration is
 * replaced by a wordmark. Select + Continue is unchanged (owner decision).
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test';
import { render } from '@testing-library/react-native';

mock.module('expo-router', () => ({
  useRouter: () => ({
    push: mock(),
    replace: mock(),
    back: mock(),
    navigate: mock(),
  }),
}));

let RoleScreen: typeof import('../components/RoleScreen').RoleScreen;
beforeAll(async () => {
  ({ RoleScreen } = await import('../components/RoleScreen'));
});

describe('RoleScreen — Direction C restyle', () => {
  it('shows the wordmark and no hero illustration', () => {
    const { getByTestId, UNSAFE_queryAllByType } = render(<RoleScreen />);
    expect(getByTestId('role-wordmark')).toBeTruthy();
    // biome-ignore lint/style/noRestrictedImports: test-only type lookup
    const { Image } = require('react-native');
    expect(UNSAFE_queryAllByType(Image)).toHaveLength(0);
  });

  it('each role card has a chevron and keeps its description + CTA', () => {
    const { getByTestId } = render(<RoleScreen />);
    expect(getByTestId('role-parent-chevron')).toBeTruthy();
    expect(getByTestId('role-nanny-chevron')).toBeTruthy();
    expect(getByTestId('role-parent-description')).toBeTruthy();
    expect(getByTestId('role-screen-cta')).toBeTruthy();
  });
});
