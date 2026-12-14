/**
 * A6/B13 residual: the public provider list/detail and the provider map
 * listed accepted insurance as bare ids with no display-only block (and the
 * list/detail passed the raw class contracts through, inactive included).
 * Insurance is display only; the disclaimer block travels with the data, as
 * on care / entity-graph / AI-feed reads.
 */
import { ProvidersService } from './providers.service';

const doctor = {
  id: 'doc-1', type: 'doctor', name_ar: 'د. سارة', name_en: 'Dr Sara', city: 'Jeddah',
  medical_review_status: 'approved', license_verified: true, scfhs_license_number: '18-RM-0012345',
  accepted_insurance: ['bupa', 'bupa', ' tawuniya '],
  insurance_class_contracts: [
    { company_id: 'medgulf', classes: ['A', 'B'], active: true },
    { company_id: 'inactive-co', classes: ['A'], active: false },
  ],
  location: { lat: 21.5, lng: 39.1 },
};

const svcWith = (doc: any) => {
  const svc: any = Object.create(ProvidersService.prototype);
  svc.providerModel = {
    findOne: async (q: any) => (q.id === doc.id ? { toObject: () => ({ ...doc }) } : null),
    find: () => ({
      sort: () => ({ limit: () => ({ lean: async () => [{ ...doc }] }) }),
      limit: () => ({ lean: async () => [{ ...doc }] }),
    }),
  };
  return svc;
};

describe('public provider insurance display (A6/B13)', () => {
  it('detail carries the display-only block; flat list is deduped and includes active contracts only', async () => {
    const out: any = await svcWith(doctor).getPublicById('doc-1');
    expect(out.insurance_display).toMatchObject({
      display_only: true,
      coverage_guaranteed: false,
      disclaimer_key: 'insuranceDisplayOnly',
      accepted_insurance: ['bupa', 'tawuniya', 'medgulf'],
      insurance_contracts: [{ company_id: 'medgulf', classes: ['A', 'B'] }],
    });
    expect(out.accepted_insurance).toEqual(['bupa', 'tawuniya', 'medgulf']);
    expect(out.accepted_insurance).not.toContain('inactive-co');
    // Raw contracts (inactive included) stay internal.
    expect(out.insurance_class_contracts).toBeUndefined();
  });

  it('the public list carries the same block', async () => {
    const [row]: any[] = await svcWith(doctor).listPublic();
    expect(row.insurance_display?.display_only).toBe(true);
    expect(row.insurance_display?.coverage_guaranteed).toBe(false);
    expect(row.accepted_insurance).toEqual(['bupa', 'tawuniya', 'medgulf']);
    expect(row.insurance_class_contracts).toBeUndefined();
  });

  it('the provider map carries the block beside the flat list', async () => {
    const [row]: any[] = await svcWith(doctor).mapProviders(undefined, 21.5, 39.1, 50);
    expect(row.insurance_display).toMatchObject({
      display_only: true,
      coverage_guaranteed: false,
      disclaimer_key: 'insuranceDisplayOnly',
    });
    expect(row.accepted_insurance).toEqual(['bupa', 'tawuniya', 'medgulf']);
  });

  it('no insurance data still answers an honest empty block, never an invented insurer', async () => {
    const bare = { id: 'lab-1', type: 'lab', name_en: 'Lab', location: { lat: 21.5, lng: 39.1 } };
    const out: any = await svcWith(bare).getPublicById('lab-1');
    expect(out.insurance_display).toEqual({
      display_only: true,
      coverage_guaranteed: false,
      disclaimer_key: 'insuranceDisplayOnly',
      accepted_insurance: [],
      insurance_contracts: [],
    });
    expect(out.accepted_insurance).toEqual([]);
  });
});
