/**
 * Health cross-module gating (audit P2 displayed-but-unimplemented, 2026-12-12):
 * pharmacy/articles/family are server module switches (#953). After the health
 * hub (#3069), header menu, search/wishlist and providers map slices, the
 * ungoverned health screens still drew governed-module actions unconditionally:
 * Records offered "upload prescription" / "order" into pharmacy, Sleep drew
 * the articles tips section, and the emergency tab drew the family section
 * (invite into /family/add) — each leading only to the route gate's
 * "unavailable" overlay (or a module_disabled refusal) when switched off.
 */
import * as fs from 'fs';
import * as path from 'path';

import { moduleForRoute } from './moduleSwitches';

const read = (name: string) => fs.readFileSync(path.join(__dirname, '../components/health', name), 'utf8');
const records = read('RecordsView.tsx');
const sleep = read('SleepView.tsx');
const profile = read('ProfileView.tsx');

describe('health screens follow the module switches for cross-module actions', () => {
  it('the governed routes belong to the modules the actions must hide with', () => {
    expect(moduleForRoute('/pharmacy/rx-order')).toBe('pharmacy');
    expect(moduleForRoute('/(tabs)/pharmacy')).toBe('pharmacy');
    expect(moduleForRoute('/articles')).toBe('articles');
    expect(moduleForRoute('/family/add?tab=invite')).toBe('family');
  });

  it('records asks the switches before offering pharmacy actions', () => {
    expect(records).toContain('useModules');
    expect(records).toContain("!isHidden('/pharmacy/rx-order')");
    expect(records).toContain("!isHidden('/(tabs)/pharmacy')");
  });

  it('sleep asks the switches before drawing the articles tips', () => {
    expect(sleep).toContain('useModules');
    expect(sleep).toContain("!isHidden('/articles') && articles.length > 0");
  });

  it('the emergency tab asks the switches before drawing the family section', () => {
    expect(profile).toContain('useModules');
    expect(profile).toContain("!isHidden('/family')");
    // the patient's own emergency contacts are ungoverned and stay drawn
    expect(profile).toContain("k('health.emergency.mine')");
  });
});
