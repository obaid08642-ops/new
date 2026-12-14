import { AiCommerceService } from './ai-commerce.service';

/**
 * A6/B13 residual: the AI service feed listed bare insurer ids
 * (acceptedInsurance) with no display-only flag — to an AI reader that
 * reads as a coverage promise. The insurance_display block now travels
 * with the flat list, as on care/entity-graph.
 */
describe('AiCommerceService service feed insurance display block', () => {
  const doctors = [{
    id: 'doc-1', slug: 'dr-sara', name_ar: 'د. سارة', name_en: 'Dr. Sara',
    specialty: 'pediatrics', city: 'الرياض',
    accepted_insurance: ['bupa'],
    insurance_class_contracts: [
      { company_id: 'bupa', classes: ['gold'], active: true },
      { company_id: 'tawuniya', classes: ['basic'], active: false },
    ],
  }];
  const facilities = [{
    id: 'fac-1', slug: 'dallah', name_ar: 'دله', name_en: 'Dallah',
    type: 'hospital', city: 'الرياض', district: 'النخيل',
    accepted_insurance: [],
    insurance_class_contracts: [{ company_id: 'medgulf', classes: ['vip'], active: true }],
  }];

  const connection = {
    collection: jest.fn().mockImplementation((name: string) => {
      if (name === 'finance_config') return { findOne: jest.fn().mockResolvedValue(null) };
      if (name === 'provider_profiles') {
        return { find: jest.fn().mockReturnValue({ limit: jest.fn().mockReturnValue({ toArray: jest.fn().mockResolvedValue(doctors) }) }) };
      }
      if (name === 'facilities') {
        return { find: jest.fn().mockReturnValue({ limit: jest.fn().mockReturnValue({ toArray: jest.fn().mockResolvedValue(facilities) }) }) };
      }
      return {};
    }),
  } as any;

  it('doctor and facility items carry the block; inactive contracts never show', async () => {
    const feed = await new AiCommerceService(connection).getServiceFeed({ city: 'الرياض', locale: 'ar' });
    const doctor = feed.items.find((i: any) => i.kind === 'doctor');
    const facility = feed.items.find((i: any) => i.kind === 'facility');
    expect(doctor.acceptedInsurance).toEqual(['bupa']);
    expect(doctor.insurance_display).toMatchObject({
      display_only: true,
      coverage_guaranteed: false,
      disclaimer_key: 'insuranceDisplayOnly',
      insurance_contracts: [{ company_id: 'bupa', classes: ['gold'] }],
    });
    // A contracted insurer is accepted even when the flat list was never synced.
    expect(facility.acceptedInsurance).toEqual(['medgulf']);
    expect(facility.insurance_display.insurance_contracts)
      .toEqual([{ company_id: 'medgulf', classes: ['vip'] }]);
  });
});
