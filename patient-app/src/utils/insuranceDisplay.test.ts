import { insuranceDisplayRows } from './insuranceDisplay';

describe('insuranceDisplayRows (#3034 residual: app disclaimer wiring)', () => {
  it('contracts first with classes, then flat insurers not already listed', () => {
    expect(insuranceDisplayRows({
      display_only: true,
      coverage_guaranteed: false,
      disclaimer_key: 'insuranceDisplayOnly',
      accepted_insurance: ['Bupa', 'Tawuniya'],
      insurance_contracts: [{ company_id: 'Bupa', classes: ['Gold', 'Silver', 'Gold', ''] }],
    })).toEqual([
      { key: 'Bupa', company: 'Bupa', classes: ['Gold', 'Silver'] },
      { key: 'Tawuniya', company: 'Tawuniya', classes: [] },
    ]);
  });

  it('absent or empty block draws nothing (no orphan disclaimer)', () => {
    expect(insuranceDisplayRows(undefined)).toEqual([]);
    expect(insuranceDisplayRows(null)).toEqual([]);
    expect(insuranceDisplayRows({})).toEqual([]);
    expect(insuranceDisplayRows({ accepted_insurance: [], insurance_contracts: [] })).toEqual([]);
  });

  it('malformed entries are dropped, never invented', () => {
    expect(insuranceDisplayRows({
      accepted_insurance: ['', '  ', 42, null, 'Medgulf', 'Medgulf'],
      insurance_contracts: [{ company_id: '' }, { classes: ['Gold'] }, null, 'x'],
    })).toEqual([{ key: 'Medgulf', company: 'Medgulf', classes: [] }]);
  });

  it('draws the catalogue name in the reader language, never the stored slug/id', () => {
    const block = {
      accepted_insurance: ['tawuniya'],
      insurance_contracts: [{ company_id: 'bupa', name_ar: 'بوبا العربية', name_en: 'Bupa Arabia', classes: ['Gold'] }],
      insurer_names: { tawuniya: { name_ar: 'التعاونية للتأمين', name_en: 'Tawuniya' } },
    };
    expect(insuranceDisplayRows(block, 'ar')).toEqual([
      { key: 'bupa', company: 'بوبا العربية', classes: ['Gold'] },
      { key: 'tawuniya', company: 'التعاونية للتأمين', classes: [] },
    ]);
    expect(insuranceDisplayRows(block, 'en').map((r) => r.company)).toEqual(['Bupa Arabia', 'Tawuniya']);
    // ur/hi/bn/fil readers get the English catalogue name, as with facility names.
    expect(insuranceDisplayRows(block, 'ur').map((r) => r.company)).toEqual(['Bupa Arabia', 'Tawuniya']);
    // One name missing: fall back to the other, never to the slug.
    expect(insuranceDisplayRows({ insurance_contracts: [{ company_id: 'bupa', name_en: 'Bupa Arabia' }] }, 'ar'))
      .toEqual([{ key: 'bupa', company: 'Bupa Arabia', classes: [] }]);
  });

  it('unresolved opaque ids are dropped; unresolved readable keys still show as stored', () => {
    expect(insuranceDisplayRows({
      accepted_insurance: ['3f6b8f2e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', '507f1f77bcf86cd799439011', 'bupa'],
      insurance_contracts: [{ company_id: '9d2c1b0a-aaaa-4bbb-8ccc-ddddeeeeffff', classes: ['Gold'] }],
    }, 'ar')).toEqual([{ key: 'bupa', company: 'bupa', classes: [] }]);
  });

  it('the same insurer stored by id and by code draws once, with its classes', () => {
    expect(insuranceDisplayRows({
      accepted_insurance: ['bupa'],
      insurance_contracts: [{ company_id: 'ins-1', name_ar: 'بوبا العربية', name_en: 'Bupa Arabia', classes: ['Gold'] }],
      insurer_names: { bupa: { name_ar: 'بوبا العربية', name_en: 'Bupa Arabia' } },
    }, 'en')).toEqual([{ key: 'ins-1', company: 'Bupa Arabia', classes: ['Gold'] }]);
  });
});
