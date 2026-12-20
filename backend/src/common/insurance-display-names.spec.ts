/**
 * Resolving stored insurer keys (id / code slug / name) to catalogue names
 * for the display-only insurance block. The patient must read the insurer's
 * name in their language, never the raw slug or id — and never another
 * market's company when a code is ambiguous.
 */
import { insuranceDisplayOf, insurerKeysOf, resolveInsurerNames, withInsurerNames } from './insurance-display';

const CATALOGUE = [
  { id: 'ins-bupa', code: 'bupa', name_ar: 'بوبا العربية', name_en: 'Bupa Arabia' },
  { id: 'ins-taw', code: 'tawuniya', name_ar: 'التعاونية للتأمين', name_en: 'Tawuniya' },
  { id: 'ins-med', code: 'medgulf', name_ar: 'ميدغلف', name_en: 'MedGulf', is_active: false },
];

describe('resolveInsurerNames', () => {
  it('resolves by id, by code (any case) and by exact name', () => {
    const names = resolveInsurerNames(['ins-bupa', 'TAWUNIYA', 'ميدغلف', 'MedGulf'], CATALOGUE);
    expect(names.get('ins-bupa')).toEqual({ name_ar: 'بوبا العربية', name_en: 'Bupa Arabia' });
    expect(names.get('TAWUNIYA')).toEqual({ name_ar: 'التعاونية للتأمين', name_en: 'Tawuniya' });
    // A deactivated catalogue row still names the displayed insurer.
    expect(names.get('ميدغلف')).toEqual({ name_ar: 'ميدغلف', name_en: 'MedGulf' });
    expect(names.get('MedGulf')).toEqual({ name_ar: 'ميدغلف', name_en: 'MedGulf' });
  });

  it('unknown keys stay unresolved; blank keys are ignored', () => {
    const names = resolveInsurerNames(['nope', '', '  '], CATALOGUE);
    expect(names.size).toBe(0);
  });

  it('a code seeded in two markets for different companies is ambiguous and unresolved', () => {
    const names = resolveInsurerNames(['shared'], [
      { id: 'sa-1', code: 'shared', name_ar: 'شركة سعودية', name_en: 'Saudi Co' },
      { id: 'eg-1', code: 'shared', name_ar: 'شركة مصرية', name_en: 'Egypt Co' },
    ]);
    expect(names.has('shared')).toBe(false);
  });

  it('the same company seeded twice with identical names still resolves', () => {
    const names = resolveInsurerNames(['bupa'], [
      { id: 'sa-bupa', code: 'bupa', name_ar: 'بوبا العربية', name_en: 'Bupa Arabia' },
      { id: 'eg-bupa', code: 'bupa', name_ar: 'بوبا العربية', name_en: 'Bupa Arabia' },
    ]);
    expect(names.get('bupa')).toEqual({ name_ar: 'بوبا العربية', name_en: 'Bupa Arabia' });
  });

  it('an exact id match wins even when the key also matches another row code', () => {
    const names = resolveInsurerNames(['bupa'], [
      { id: 'bupa', code: 'other', name_ar: 'بالمعرف', name_en: 'By Id' },
      { id: 'ins-2', code: 'bupa', name_ar: 'بوبا العربية', name_en: 'Bupa Arabia' },
    ]);
    expect(names.get('bupa')).toEqual({ name_ar: 'بالمعرف', name_en: 'By Id' });
  });

  it('a row with no usable name never resolves to an empty name', () => {
    expect(resolveInsurerNames(['x'], [{ id: 'x', code: 'x', name_ar: '', name_en: ' ' }]).size).toBe(0);
    expect(resolveInsurerNames(['y'], [{ id: 'y', code: 'y', name_en: 'Only English' }]).get('y'))
      .toEqual({ name_ar: null, name_en: 'Only English' });
  });
});

describe('insurerKeysOf / withInsurerNames', () => {
  it('collects flat + contract keys once', () => {
    const block = insuranceDisplayOf({
      accepted_insurance: ['tawuniya'],
      insurance_class_contracts: [{ company_id: 'bupa', classes: ['gold'] }],
    });
    expect(insurerKeysOf(block).sort()).toEqual(['bupa', 'tawuniya']);
    expect(insurerKeysOf(null)).toEqual([]);
    expect(insurerKeysOf(undefined)).toEqual([]);
  });

  it('attaches names without touching keys, classes or the disclaimer flags', () => {
    const block = insuranceDisplayOf({
      accepted_insurance: ['tawuniya'],
      insurance_class_contracts: [{ company_id: 'bupa', classes: ['gold'] }],
    });
    const named = withInsurerNames(block, resolveInsurerNames(insurerKeysOf(block), CATALOGUE));
    expect(named.display_only).toBe(true);
    expect(named.coverage_guaranteed).toBe(false);
    expect(named.insurance_contracts).toEqual([
      { company_id: 'bupa', name_ar: 'بوبا العربية', name_en: 'Bupa Arabia', classes: ['gold'] },
    ]);
    expect(named.insurer_names?.tawuniya).toEqual({ name_ar: 'التعاونية للتأمين', name_en: 'Tawuniya' });
    // The original block is not mutated.
    expect(block.insurance_contracts[0]).not.toHaveProperty('name_ar');
  });

  it('nothing resolved = the block itself, unchanged', () => {
    const block = insuranceDisplayOf({ accepted_insurance: ['nope'] });
    expect(withInsurerNames(block, new Map())).toBe(block);
    expect(withInsurerNames(block, resolveInsurerNames(['nope'], CATALOGUE))).toBe(block);
  });
});
