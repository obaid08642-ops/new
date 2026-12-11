/**
 * Audit P2 (2026-12-11): the only flag a screen checks is wearables_enabled.
 * ai/loyalty/etc. are governed by the server module switches, so their old
 * "off" defaults (which no code read) must not come back as dead flags.
 */
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
}));

import { FeatureFlagsManager } from './FeatureFlags';

describe('FeatureFlagsManager', () => {
  it('wearables stay off by default (no HealthKit/Health Connect yet)', () => {
    expect(new FeatureFlagsManager().isEnabled('wearables_enabled')).toBe(false);
  });

  it('a remote/override switch can turn wearables on', () => {
    const flags = new FeatureFlagsManager();
    flags.override('wearables_enabled', true);
    expect(flags.isEnabled('wearables_enabled')).toBe(true);
  });
});
