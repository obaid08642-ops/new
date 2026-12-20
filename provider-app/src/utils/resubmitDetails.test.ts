import { changedDetails, detailProblems, detailsFromProfile } from './resubmitDetails';

describe('resubmit details', () => {
  const initial = detailsFromProfile({ name_ar: 'مختبر', license_number: '123', license_expiry_date: '2026-01-05T00:00:00.000Z', iban: 'SA0380000000608010167519', city: 'جدة' });

  it('reads the profile, trims, and shows the licence date as a day', () => {
    expect(initial.license_expiry_date).toBe('2026-01-05');
    expect(initial.name_en).toBe('');
    expect(detailsFromProfile(null).city).toBe('');
  });
  it('sends only what changed; an empty box never erases a stored value', () => {
    expect(changedDetails(initial, { ...initial })).toEqual({});
    expect(changedDetails(initial, { ...initial, license_number: ' 456 ', city: '' })).toEqual({ license_number: '456' });
  });
  it('normalises the IBAN', () => {
    expect(changedDetails(initial, { ...initial, iban: 'sa03 1000 0000 6080 1016 7519' })).toEqual({ iban: 'SA0310000000608010167519' });
  });
  it('reads the VAT declaration, falling back to the number stored as tax_number', () => {
    const d = detailsFromProfile({ vat_registration_status: 'registered', tax_number: '300123456700003' });
    expect(d.vat_registration_status).toBe('registered');
    expect(d.vat_number).toBe('300123456700003');
    expect(detailsFromProfile({}).vat_registration_status).toBe('');
  });
  it('sends a new declaration; a not-registered one carries no number', () => {
    expect(changedDetails(initial, { ...initial, vat_registration_status: 'not_registered', vat_number: '300123456700003' }))
      .toEqual({ vat_registration_status: 'not_registered' });
    expect(changedDetails(initial, { ...initial, vat_registration_status: 'registered', vat_number: '3001 2345 6700 003' }))
      .toEqual({ vat_registration_status: 'registered', vat_number: '300123456700003' });
  });
  it('a registered declaration without a 15-digit number is flagged; other edits are not', () => {
    const edited = { ...initial, vat_registration_status: 'registered', vat_number: '123' };
    expect(detailProblems(changedDetails(initial, edited), edited)).toEqual(['vat_number']);
    const ok = { ...initial, vat_registration_status: 'registered', vat_number: '300123456700003' };
    expect(detailProblems(changedDetails(initial, ok), ok)).toEqual([]);
    expect(detailProblems({ license_number: '456' }, { ...initial, license_number: '456' })).toEqual([]);
  });
  it('flags a bad IBAN or date before anything is sent', () => {
    expect(detailProblems({ iban: 'SA12' })).toEqual(['iban']);
    expect(detailProblems({ license_expiry_date: '05/01/2027' })).toEqual(['license_expiry_date']);
    expect(detailProblems({ license_expiry_date: '2027-01-05', iban: 'SA0310000000608010167519' })).toEqual([]);
  });
});
