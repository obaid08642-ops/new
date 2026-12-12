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
      { company: 'Bupa', classes: ['Gold', 'Silver'] },
      { company: 'Tawuniya', classes: [] },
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
    })).toEqual([{ company: 'Medgulf', classes: [] }]);
  });
});
