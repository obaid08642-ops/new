/**
 * Health hub module gating (audit P2 displayed-but-unimplemented, 2026-12-12):
 * family/nursing/articles/loyalty are server module switches (#953). Every other
 * entry surface (home, services, search, account, tab bar) hides a switched-off
 * module's entry point; the health hub drew its rows unconditionally, so a row
 * for an off module led only to the route gate's "unavailable" overlay.
 */
import * as fs from 'fs';
import * as path from 'path';

import { moduleForRoute } from './moduleSwitches';

const healthHub = fs.readFileSync(path.join(__dirname, '../../app/(tabs)/health.tsx'), 'utf8');

describe('health hub rows follow the module switches', () => {
  it('the hub routes belong to the modules the rows must hide with', () => {
    expect(moduleForRoute('/family')).toBe('family');
    expect(moduleForRoute('/family/chat')).toBe('family');
    expect(moduleForRoute('/(tabs)/nursing')).toBe('nursing');
    expect(moduleForRoute('/articles')).toBe('articles');
    expect(moduleForRoute('/loyalty/hub')).toBe('loyalty');
    expect(moduleForRoute('/programs/active')).toBeNull();
  });

  it('the hub asks the module switches and filters its rows by route', () => {
    expect(healthHub).toContain('useModules');
    expect(healthHub).toMatch(/\.filter\(\(row\) => !isHidden\(row\.route\)\)/);
  });

  it('no module-governed hub row is drawn unconditionally', () => {
    const unconditional = healthHub.match(/<Row[^>]*onPress=\{go\('(\/family|\/\(tabs\)\/nursing|\/articles|\/loyalty)[^']*'\)\}/g) ?? [];
    expect(unconditional).toEqual([]);
  });
});
