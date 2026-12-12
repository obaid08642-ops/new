import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Display-only insurance (owner 2026-12-11) on the remaining patient surfaces:
 * the clinic/facility page and the consultations list. Behaviour is proved by
 * facility-page.test.tsx; this pins the wiring so a refactor cannot quietly
 * drop the disclaimer from a surface that claims insurance.
 */
const read = (p: string) => readFileSync(join(__dirname, '../../../', p), 'utf8');

describe('insurance display surfaces carry the disclaimer', () => {
  it('clinic page draws rows via insuranceDisplayRows and the disclaimer whenever insurance is claimed', () => {
    const src = read('app/consultations/clinic/[id].tsx');
    expect(src).toContain('insuranceDisplayRows(');
    expect(src).toContain('testID="clinic-insurance-row"');
    expect(src).toContain('testID="clinic-insurance-disclaimer"');
    expect(src).toContain("k('consult.doc.insuranceDisplayOnly')");
    expect(src).toContain('claimsInsurance');
  });

  it('consultations list shows the disclaimer while the insurance payment filter is on', () => {
    const src = read('app/(tabs)/consultations/index.tsx');
    expect(src).toContain("activePay === 'insurance'");
    expect(src).toContain('testID="consult-insurance-disclaimer"');
    expect(src).toContain("k('consult.doc.insuranceDisplayOnly')");
  });
});
