/**
 * AI cross-module gating (audit P2 displayed-but-unimplemented, 2026-12-12):
 * pharmacy/consultations are server module switches (#953). After the health
 * hub (#3069), header menu, search/wishlist, providers map and health
 * cross-module (#3073) slices, the AI surfaces still drew governed-module
 * actions unconditionally: the assistant offered "ask the pharmacist", order/
 * details into pharmacy, "book a consultation" and share-with-doctor, and the
 * monthly report offered a consultations follow-up — each leading only to the
 * route gate's "unavailable" overlay when switched off. Ungoverned actions
 * (urgent help, reminders, own records/history) stay drawn.
 */
import * as fs from 'fs';
import * as path from 'path';

import { moduleForRoute } from './moduleSwitches';

const read = (name: string) => fs.readFileSync(path.join(__dirname, '../components/ai', name), 'utf8');
const assistant = read('AssistantView.tsx');
const monthly = read('MonthlyReportView.tsx');

describe('AI surfaces follow the module switches for cross-module actions', () => {
  it('the governed routes belong to the modules the actions must hide with', () => {
    expect(moduleForRoute('/pharmacy/rx-order')).toBe('pharmacy');
    expect(moduleForRoute('/(tabs)/pharmacy')).toBe('pharmacy');
    expect(moduleForRoute('/(tabs)/consultations')).toBe('consultations');
    expect(moduleForRoute('/consultations/share-report')).toBe('consultations');
    expect(moduleForRoute('/search?view=doctors&specialty=x')).toBe('consultations');
    expect(moduleForRoute('/emergency')).toBeNull();
  });

  it('the assistant asks the switches before offering pharmacy/consultation actions', () => {
    expect(assistant).toContain('useModules');
    expect(assistant).toContain("!isHidden('/pharmacy/rx-order')");
    expect(assistant).toContain("!isHidden('/(tabs)/pharmacy')");
    expect(assistant).toContain("!isHidden('/(tabs)/consultations')");
    expect(assistant).toContain("!isHidden('/consultations/share-report')");
    // urgent help is ungoverned and stays drawn
    expect(assistant).toContain('URGENT_HELP');
  });

  it('the monthly report asks the switches before the consultations follow-up', () => {
    expect(monthly).toContain('useModules');
    expect(monthly).toContain("!isHidden('/(tabs)/consultations')");
    // own history is ungoverned and stays drawn
    expect(monthly).toContain("k('ai.mr.history')");
  });
});
