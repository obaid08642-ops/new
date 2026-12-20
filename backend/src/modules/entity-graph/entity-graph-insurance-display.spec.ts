import { EntityGraphService } from './entity-graph.service';

/**
 * A6/B13 residual: the facility branches of getRelated already send the
 * display-only insurance block (insurance-display.ts); the doctor and
 * pharmacy branches listed bare insurer ids with no
 * display_only/coverage_guaranteed flag and no plan families. Every public
 * surface that lists accepted insurance carries the block.
 */
describe('EntityGraphService insurance display block', () => {
  const conditionModel = {
    find: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
    }),
  } as any;

  const serviceWith = (profiles: Record<string, any>, facility: any = null) => {
    const connection = {
      collection: jest.fn().mockImplementation((name: string) => ({
        findOne: jest.fn().mockImplementation(async (q: any) => {
          if (name === 'facilities') return facility ? { ...facility } : null;
          const id = q?.$or?.[0]?.id ?? q?.$or?.[1]?.slug;
          return profiles[id] ? { ...profiles[id] } : null;
        }),
      })),
    } as any;
    return new EntityGraphService(conditionModel, {} as any, connection, {} as any);
  };

  it('doctor: block travels with the flat list, active contracts only', async () => {
    const service = serviceWith({
      'doc-1': {
        id: 'doc-1', slug: 'dr-a', name_ar: 'د. أ', specialty: 'dermatology', city: 'الرياض',
        accepted_insurance: ['bupa'],
        insurance_class_contracts: [
          { company_id: 'bupa', classes: ['gold', 'silver'], active: true },
          { company_id: 'tawuniya', classes: ['basic'], active: false },
        ],
      },
    });
    const res = await service.getRelated('doctor', 'doc-1');
    expect(res.relationships.insurance_display).toMatchObject({
      display_only: true,
      coverage_guaranteed: false,
      disclaimer_key: 'insuranceDisplayOnly',
      accepted_insurance: ['bupa'],
      insurance_contracts: [{ company_id: 'bupa', classes: ['gold', 'silver'] }],
    });
    expect(res.relationships.accepted_insurance).toEqual(['bupa']);
  });

  it('doctor with no insurance data falls back to the practicing facility block', async () => {
    const service = serviceWith(
      { 'doc-2': { id: 'doc-2', slug: 'dr-b', name_ar: 'د. ب', specialty: 'pediatrics', facility_id: 'fac-1' } },
      {
        id: 'fac-1', name_ar: 'مستشفى', accepted_insurance: ['medgulf'],
        insurance_class_contracts: [{ company_id: 'medgulf', classes: ['vip'], active: true }],
      },
    );
    const res = await service.getRelated('doctor', 'doc-2');
    expect(res.relationships.accepted_insurance).toEqual(['medgulf']);
    expect(res.relationships.insurance_display.insurance_contracts)
      .toEqual([{ company_id: 'medgulf', classes: ['vip'] }]);
    // Raw contracts were projected only to build the block.
    expect(res.relationships.facility.insurance_class_contracts).toBeUndefined();
  });

  it('doctor with an explicit empty list is never filled from the facility', async () => {
    const service = serviceWith(
      { 'doc-3': { id: 'doc-3', slug: 'dr-c', name_ar: 'د. ج', specialty: 'pediatrics', facility_id: 'fac-1', accepted_insurance: [] } },
      { id: 'fac-1', name_ar: 'مستشفى', accepted_insurance: ['medgulf'] },
    );
    const res = await service.getRelated('doctor', 'doc-3');
    expect(res.relationships.accepted_insurance).toEqual([]);
    expect(res.relationships.insurance_display.accepted_insurance).toEqual([]);
    expect(res.relationships.insurance_display.coverage_guaranteed).toBe(false);
  });

  it('pharmacy: block travels with the flat list', async () => {
    const service = serviceWith({
      'ph-1': {
        id: 'ph-1', slug: 'ph-a', name_ar: 'صيدلية', city: 'الرياض',
        accepted_insurance: ['bupa', 'bupa'],
        insurance_class_contracts: [{ company_id: 'bupa', classes: ['gold'], active: true }],
      },
    });
    const res = await service.getRelated('pharmacy', 'ph-1');
    expect(res.entity.accepted_insurance).toEqual(['bupa']);
    expect(res.entity.insurance_display).toMatchObject({
      display_only: true,
      coverage_guaranteed: false,
      insurance_contracts: [{ company_id: 'bupa', classes: ['gold'] }],
    });
  });
});
