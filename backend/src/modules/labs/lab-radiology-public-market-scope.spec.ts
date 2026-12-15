import { LabsService } from './labs.service';
import { RadiologyOpsService } from '../radiology/radiology.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Public lab/radiology detail + provider reads market scope (the list/categories/modalities/
 * radiology-carousel reads were scoped first): a catalogue concept answers only where the request
 * market's registrations offer it, and a stamped lab/centre profile answers only in its own market
 * (SA keeps unstamped legacy rows — a correct-market provider never vanishes; unstamped is never
 * Egypt's). The fakes really apply the filters, so a missing market clause fails here.
 */
const GOV = { active: true, is_deleted: false, public_eligibility: true, medical_review_status: 'approved' };
const labTests = [
  { id: 't-sa', short_code: 'TSA', name_ar: 'تحليل سعودي', category: 'blood', sample_type: 'blood', price: 50, popularity: 9, is_package: false, ...GOV },
  { id: 't-eg', short_code: 'TEG', name_ar: 'تحليل مصري', category: 'blood', sample_type: 'blood', price: 60, popularity: 8, is_package: false, ...GOV },
];
const scans = [
  { id: 's-sa', short_code: 'SSA', name_ar: 'أشعة سعودية', modality: 'mri', body_part: 'head', price: 500, popularity: 9, ...GOV },
  { id: 's-eg', short_code: 'SEG', name_ar: 'أشعة مصرية', modality: 'mri', body_part: 'head', price: 600, popularity: 8, ...GOV },
];
const tomorrow = new Date(Date.now() + 24 * 3600_000).toISOString().slice(0, 10);
const labProfile = (account_id: string, market_id?: string) => ({
  account_id, id: `p-${account_id}`, type: 'lab', status: 'active', public_eligibility: true,
  medical_review_status: 'approved', name_ar: account_id, rating_avg: 4, rating_count: 2,
  home_visit_supported: true, test_categories: ['t-sa', 't-eg'],
  working_hours: [{ day: 'all', open: '00:00', close: '23:30' }],
  ...(market_id ? { market_id } : {}),
});
const centreProfile = (account_id: string, market_id?: string) => ({
  account_id, id: `p-${account_id}`, type: 'radiology', status: 'active', public_eligibility: true,
  medical_review_status: 'approved', name_ar: account_id, rating_avg: 4, rating_count: 2,
  home_visit_supported: false, equipment_list: ['s-sa', 's-eg'],
  schedule_clinic: [{ day: 'all', open: '00:00', close: '23:30' }],
  ...(market_id ? { market_id } : {}),
});
const labs = [labProfile('lab-sa', 'SA'), labProfile('lab-legacy'), labProfile('lab-eg', 'EG')];
const centres = [centreProfile('rad-sa', 'SA'), centreProfile('rad-legacy'), centreProfile('rad-eg', 'EG')];

const regs = {
  offeredConceptIds: async (kind: string, market: string) =>
    kind === 'lab_test'
      ? (market === 'SA' ? ['t-sa'] : market === 'EG' ? ['t-eg'] : [])
      : (market === 'SA' ? ['s-sa'] : market === 'EG' ? ['s-eg'] : []),
};
const inMarket = (market_id: string, fn: () => Promise<any>) => runWithMarketContext({ market_id, config: { calendar: { holidays: [], weekend: [] } } } as any, fn);

/** Minimal Mongo matcher: enough operators for the filters these reads build, really applied. */
function matches(row: any, filter: any): boolean {
  return Object.entries(filter ?? {}).every(([key, cond]: [string, any]) => {
    if (key === '$or') return cond.some((f: any) => matches(row, f));
    if (key === '$and') return cond.every((f: any) => matches(row, f));
    const value = row?.[key];
    if (cond !== null && typeof cond === 'object' && !Array.isArray(cond) && Object.keys(cond).some((k) => k.startsWith('$'))) {
      return Object.entries(cond).every(([op, arg]: [string, any]) => {
        switch (op) {
          case '$eq': return value === arg;
          case '$ne': return value !== arg;
          case '$in': return Array.isArray(arg) && arg.includes(value);
          case '$exists': return (value !== undefined) === arg;
          case '$all': return Array.isArray(value) && arg.every((x: any) => value.includes(x));
          case '$gt': return value > arg;
          default: throw new Error(`matcher: unsupported ${op}`);
        }
      });
    }
    return value === cond;
  });
}
const chain = (rows: any[]) => {
  const c: any = {
    sort: () => c, limit: () => c, select: () => c,
    lean: async () => rows,
    then: (res: any, rej: any) => Promise.resolve(rows).then(res, rej),
  };
  return c;
};
const model = (rows: any[], db?: any) => ({
  db,
  find: (q: any) => chain(rows.filter((r) => matches(r, q))),
  findOne: (q: any) => {
    const row = rows.find((r) => matches(r, q)) ?? null;
    return { lean: async () => row, then: (res: any, rej: any) => Promise.resolve(row).then(res, rej) };
  },
});
const dbOf = (profiles: any[]) => ({
  collection: (name: string) => ({
    find: (q: any) => {
      const rows = name === 'provider_profiles' ? profiles.filter((r) => matches(r, q)) : [];
      return { limit: () => ({ toArray: async () => rows }), toArray: async () => rows };
    },
    findOne: async (q: any) => (name === 'markets' && q.id === 'EG' ? { id: 'EG', status: 'draft' } : null),
  }),
});

function makeLabs(): LabsService {
  const s: any = Object.create(LabsService.prototype);
  s.svcModel = model(labTests, dbOf(labs));
  s.providerProfiles = model(labs);
  s.bkgModel = model([]);
  s.catalogueRegs = regs;
  return s as LabsService;
}
function makeRad(): RadiologyOpsService {
  const s: any = Object.create(RadiologyOpsService.prototype);
  s.svcModel = model(scans, dbOf(centres));
  s.profileModel = model(centres);
  s.bkgModel = model([]);
  s.catalogueRegs = regs;
  return s as RadiologyOpsService;
}

describe('labs public reads market scope', () => {
  it('detail: a test answers only where the market offers it', async () => {
    await expect(inMarket('EG', () => makeLabs().getById('t-sa'))).rejects.toThrow();
    expect(((await inMarket('EG', () => makeLabs().getById('t-eg'))) as any).id).toBe('t-eg');
    expect(((await inMarket('SA', () => makeLabs().getById('t-sa'))) as any).id).toBe('t-sa');
    await expect(inMarket('SA', () => makeLabs().getById('t-eg'))).rejects.toThrow();
  });

  it('compatible providers: only the request market\u2019s labs (SA keeps unstamped legacy)', async () => {
    const eg: any[] = await inMarket('EG', () => makeLabs().compatibleProviders(['t-eg']));
    expect(eg.map((p) => p.id)).toEqual(['lab-eg']);
    const sa: any[] = await inMarket('SA', () => makeLabs().compatibleProviders(['t-sa']));
    expect(sa.map((p) => p.id).sort()).toEqual(['lab-legacy', 'lab-sa']);
    // a concept the market does not offer has no compatible providers there
    expect(await inMarket('EG', () => makeLabs().compatibleProviders(['t-sa']))).toEqual([]);
  });

  it('public lab page: cross-market lab is not found, own/legacy labs answer', async () => {
    await expect(inMarket('EG', () => makeLabs().publicLab('lab-sa'))).rejects.toThrow('lab_not_found');
    await expect(inMarket('EG', () => makeLabs().publicLab('lab-legacy'))).rejects.toThrow('lab_not_found');
    expect((await inMarket('EG', () => makeLabs().publicLab('lab-eg'))).data.id).toBe('lab-eg');
    expect((await inMarket('SA', () => makeLabs().publicLab('lab-legacy'))).data.id).toBe('lab-legacy');
  });

  it('price comparison: a concept the market does not offer is not found there', async () => {
    await expect(inMarket('EG', () => makeLabs().priceComparison('t-sa'))).rejects.toThrow('service_not_found');
    const sa: any = await inMarket('SA', () => makeLabs().priceComparison('t-sa'));
    expect(sa.service_id).toBe('t-sa');
  });

  it('carousel: scoped concepts + labs, and a draft-market selector closes it', async () => {
    const eg: any[] = await inMarket('EG', () => makeLabs().getCarousel(undefined, 20));
    expect(eg.map((t) => t.id)).toEqual(['t-eg']);
    expect(eg[0].providers.map((p: any) => p.id)).toEqual(['lab-eg']);
    const sa: any[] = await inMarket('SA', () => makeLabs().getCarousel(undefined, 20));
    expect(sa.map((t) => t.id)).toEqual(['t-sa']);
    expect(sa[0].providers.map((p: any) => p.id).sort()).toEqual(['lab-legacy', 'lab-sa']);
    // Egypt is draft/unserved: an explicit ?market=EG ask closes, never the launch catalogue
    expect(await (makeLabs() as any).getCarousel(undefined, 20, 'EG')).toEqual([]);
  });

  it('provider slots: a cross-market lab is not found, own/legacy labs give slots', async () => {
    await expect(inMarket('EG', () => makeLabs().slotsForProvider('lab-sa', tomorrow))).rejects.toThrow('provider_not_found');
    const sa: any = await inMarket('SA', () => makeLabs().slotsForProvider('lab-legacy', tomorrow));
    expect(sa.slots.length).toBeGreaterThan(0);
  });

  it('no request context: the global read is unchanged', async () => {
    expect(((await makeLabs().getById('t-sa')) as any).id).toBe('t-sa');
    const all: any[] = await makeLabs().compatibleProviders(['t-sa']);
    expect(all.map((p) => p.id).sort()).toEqual(['lab-eg', 'lab-legacy', 'lab-sa']);
  });
});

describe('radiology public reads market scope', () => {
  it('detail: a scan answers only where the market offers it', async () => {
    await expect(inMarket('EG', () => makeRad().getById('s-sa'))).rejects.toThrow();
    expect(((await inMarket('EG', () => makeRad().getById('s-eg'))) as any).id).toBe('s-eg');
    expect(((await inMarket('SA', () => makeRad().getById('s-sa'))) as any).id).toBe('s-sa');
    await expect(inMarket('SA', () => makeRad().getById('s-eg'))).rejects.toThrow();
  });

  it('compatible providers: only the request market\u2019s centres (SA keeps unstamped legacy)', async () => {
    const eg: any[] = await inMarket('EG', () => makeRad().compatibleProviders(['s-eg']));
    expect(eg.map((p) => p.id)).toEqual(['rad-eg']);
    const sa: any[] = await inMarket('SA', () => makeRad().compatibleProviders(['s-sa']));
    expect(sa.map((p) => p.id).sort()).toEqual(['rad-legacy', 'rad-sa']);
    expect(await inMarket('EG', () => makeRad().compatibleProviders(['s-sa']))).toEqual([]);
  });

  it('price comparison: a concept the market does not offer is not found there', async () => {
    await expect(inMarket('EG', () => makeRad().priceComparison('s-sa'))).rejects.toThrow('service_not_found');
    const sa: any = await inMarket('SA', () => makeRad().priceComparison('s-sa'));
    expect(sa.service_id).toBe('s-sa');
  });

  it('provider slots: a cross-market centre is not found, own/legacy centres give slots', async () => {
    await expect(inMarket('EG', () => makeRad().slotsForProvider('rad-sa', tomorrow))).rejects.toThrow('provider_not_found');
    const sa: any = await inMarket('SA', () => makeRad().slotsForProvider('rad-legacy', tomorrow));
    expect(sa.slots.length).toBeGreaterThan(0);
  });

  it('no request context: the global read is unchanged', async () => {
    expect(((await makeRad().getById('s-sa')) as any).id).toBe('s-sa');
    const all: any[] = await makeRad().compatibleProviders(['s-sa']);
    expect(all.map((p) => p.id).sort()).toEqual(['rad-eg', 'rad-legacy', 'rad-sa']);
  });
});
