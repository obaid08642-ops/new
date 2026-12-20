/**
 * C5 + A11 (owner+lawyer decisions 2026-12-13): Saudi VAT-registration
 * declaration gate, and five-core-verticals-only launch enforcement.
 */
import { isSaudiVatNumber, saudiVatGateProblems } from './saudi-vat-gate';
import {
  ProviderType,
  isLaunchOpenProviderType,
  LAUNCH_OPEN_PROVIDER_TYPES,
} from '../modules/provider/provider.enums';

describe('C5 Saudi VAT-registration gate', () => {
  it('a Saudi provider with no declaration is blocked', () => {
    expect(saudiVatGateProblems({}, 'SA')).toEqual(['vat_registration_status_missing']);
    expect(saudiVatGateProblems(null, 'SA')).toEqual(['vat_registration_status_missing']);
    // Legacy unstamped rows are Saudi (launch market).
    expect(saudiVatGateProblems({}, undefined)).toEqual(['vat_registration_status_missing']);
  });

  it('not_registered is a complete declaration', () => {
    expect(saudiVatGateProblems({ vat_registration_status: 'not_registered' }, 'SA')).toEqual([]);
  });

  it('registered requires a 15-digit VAT number', () => {
    expect(saudiVatGateProblems({ vat_registration_status: 'registered' }, 'SA'))
      .toEqual(['vat_number_missing']);
    expect(saudiVatGateProblems({ vat_registration_status: 'registered', vat_number: '123' }, 'SA'))
      .toEqual(['vat_number_invalid']);
    expect(saudiVatGateProblems(
      { vat_registration_status: 'registered', vat_number: '300000000000003' }, 'SA',
    )).toEqual([]);
    // tax_number carries the same number on wizard profiles.
    expect(saudiVatGateProblems(
      { vat_registration_status: 'registered', tax_number: '300000000000003' }, 'SA',
    )).toEqual([]);
    expect(isSaudiVatNumber('300 0000 0000 0003')).toBe(true);
  });

  it('a malformed status is blocked, Egypt is never blocked by this gate', () => {
    expect(saudiVatGateProblems({ vat_registration_status: 'exempt' }, 'SA'))
      .toEqual(['vat_registration_status_invalid']);
    expect(saudiVatGateProblems({}, 'EG')).toEqual([]);
    expect(saudiVatGateProblems({ vat_registration_status: 'exempt' }, 'EG')).toEqual([]);
  });
});

describe('A11 five core provider verticals only', () => {
  it('doctor, laboratory, radiology, pharmacy, nursing (+home_care form) are open', () => {
    for (const t of ['doctor', 'laboratory', 'lab', 'radiology', 'pharmacy', 'nursing', 'home_care']) {
      expect(isLaunchOpenProviderType(t)).toBe(true);
    }
    expect(LAUNCH_OPEN_PROVIDER_TYPES).toHaveLength(6); // five verticals, nursing has two forms
  });

  it('every other type is closed for new registrations', () => {
    for (const t of Object.values(ProviderType)) {
      if (LAUNCH_OPEN_PROVIDER_TYPES.includes(t)) continue;
      expect(isLaunchOpenProviderType(t)).toBe(false);
    }
    for (const t of ['hospital', 'clinic', 'physiotherapy', 'medical_supplier', 'nutrition', 'mental_health', 'telemedicine', 'unknown', '', null, 42]) {
      expect(isLaunchOpenProviderType(t)).toBe(false);
    }
  });
});
