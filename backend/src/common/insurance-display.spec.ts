/**
 * Owner model 2026-12-11: provider insurance is display-only. The block must
 * carry the no-guarantee disclaimer with the data, show insurers + plan
 * families, and never surface an inactive contract as accepted.
 */
import { insuranceDisplayOf, insuranceDisplayFilter } from './insurance-display';

describe('insuranceDisplayOf', () => {
  it('always states display-only and no coverage guarantee, even with no insurers', () => {
    expect(insuranceDisplayOf({})).toEqual({
      display_only: true,
      coverage_guaranteed: false,
      disclaimer_key: 'insuranceDisplayOnly',
      accepted_insurance: [],
      insurance_contracts: [],
    });
    expect(insuranceDisplayOf(null).coverage_guaranteed).toBe(false);
  });

  it('shows insurers with their plan families and keeps the flat list a superset', () => {
    const out = insuranceDisplayOf({
      accepted_insurance: ['bupa'],
      insurance_class_contracts: [
        { company_id: 'tawuniya', classes: ['gold', 'silver', 'gold'], active: true },
        { company_id: 'bupa', classes: ['vip'] },
      ],
    });
    expect(out.insurance_contracts).toEqual([
      { company_id: 'tawuniya', classes: ['gold', 'silver'] },
      { company_id: 'bupa', classes: ['vip'] },
    ]);
    expect(out.accepted_insurance).toEqual(['bupa', 'tawuniya']);
  });

  it('never displays an inactive contract', () => {
    const out = insuranceDisplayOf({
      accepted_insurance: [],
      insurance_class_contracts: [{ company_id: 'medgulf', classes: ['gold'], active: false }],
    });
    expect(out.insurance_contracts).toEqual([]);
    expect(out.accepted_insurance).toEqual([]);
  });

  it('drops blank/duplicate entries instead of inventing insurers', () => {
    const out = insuranceDisplayOf({ accepted_insurance: [' bupa ', '', 'bupa', 42] as any });
    expect(out.accepted_insurance).toEqual(['bupa']);
  });
});

describe('insuranceDisplayFilter', () => {
  it('matches the flat list or an active contract for a company-only search', () => {
    expect(insuranceDisplayFilter('bupa')).toEqual({
      $or: [
        { accepted_insurance: 'bupa' },
        { insurance_class_contracts: { $elemMatch: { company_id: 'bupa', active: { $ne: false } } } },
      ],
    });
  });

  it('requires the plan family on an active contract when a class is given', () => {
    expect(insuranceDisplayFilter('bupa', 'gold')).toEqual({
      insurance_class_contracts: { $elemMatch: { company_id: 'bupa', classes: 'gold', active: { $ne: false } } },
    });
  });

  it('no insurer asked = no filter (self-pay lists are never narrowed)', () => {
    expect(insuranceDisplayFilter()).toBeNull();
    expect(insuranceDisplayFilter('  ')).toBeNull();
  });
});
