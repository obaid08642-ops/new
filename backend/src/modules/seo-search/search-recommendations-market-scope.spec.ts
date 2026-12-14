import { NotFoundException } from '@nestjs/common';
import { SeoSearchController, SeoSearchService } from './seo-search.module';

/**
 * Named residual from #3106: the same seo-search module still had three
 * public readers with no market scope at all — global search (medicines,
 * provider rows and nursing services), medicine recommendations and doctor
 * recommendations read every market's rows, so an EG-only concept/provider
 * answered on the SA surface and SA rows would answer an EG request. They
 * now scope through the same feed gate as the catalogue readers: medicines
 * and nursing services by the market's offered-registration set, providers
 * by their market stamp (launch market keeps unstamped legacy rows, a
 * non-launch market matches its stamp exactly). A draft/unknown market
 * answers empty, never the launch market's rows.
 */
type Row = Record<string, any>;

function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return (cond as Row[]).some((c) => matches(row, c));
    if (key === '$and') return (cond as Row[]).every((c) => matches(row, c));
    const val = key.split('.').reduce<any>((acc, part) => acc?.[part], row);
    if (cond !== null && typeof cond === 'object' && !(cond instanceof RegExp)) {
      return Object.entries(cond).every(([op, arg]: [string, any]) => {
        if (op === '$in') return arg.includes(val);
        if (op === '$nin') return !arg.includes(val);
        if (op === '$ne') return val !== arg;
        if (op === '$exists') return (val !== undefined) === arg;
        if (op === '$gt') return typeof val === 'number' && val > arg;
        if (op === '$lte') return (typeof val === 'number' || val instanceof Date) && val <= arg;
        if (op === '$regex') return typeof val === 'string' && new RegExp(arg, cond.$options).test(val);
        if (op === '$options') return true;
        return false;
      });
    }
    return val === cond;
  });
}

function chain(rows: Row[]) {
  const c: any = {
    sort: () => c,
    skip: () => c,
    limit: (n: number) => { c._limit = n; return c; },
    maxTimeMS: () => c,
    toArray: async () => rows.slice(0, c._limit ?? rows.length),
  };
  return c;
}

const PUB = { public_eligibility: true, medical_review_status: 'approved' };
const med = (id: string, extra: Row = {}): Row => ({
  id, name_ar: `دواء ${id}`, name_en: `Searchmed ${id}`, price: 10,
  category: 'Medicine', sub_category: 'Pain', active_ingredient: 'Paracetamol',
  strength: '500 mg', brand: 'BrandX', usage_count: 1, ...PUB, ...extra,
});
const prov = (id: string, provider_type: string, extra: Row = {}): Row => ({
  id, provider_type, name: `Searchmed ${id}`, full_name: `Searchmed ${id}`,
  facility_name: `Searchmed ${id}`, specialty: 'cardiology', city: 'Jeddah',
  rating: 5, status: 'active', ...PUB, ...extra,
});
const reg = (kind: string, concept_id: string, market_id: string): Row => ({
  kind, concept_id, market_id, status: 'active', effective_from: new Date(0),
});

function serviceWith(markets: Row[] = [{ id: 'EG', status: 'live' }]) {
  const cols: Record<string, Row[]> = {
    medicines: [
      med('sa1'), med('eg1'),
      med('sa2', { name_en: 'Other sa2' }), med('eg2', { name_en: 'Other eg2' }),
    ],
    provider_profiles: [
      prov('sa-doc', 'doctor', { market_id: 'SA' }),
      prov('sa-doc2', 'doctor', { market_id: 'SA' }),
      prov('legacy-doc', 'doctor'),
      prov('eg-doc', 'doctor', { market_id: 'EG' }),
      prov('eg-doc2', 'doctor', { market_id: 'EG' }),
      prov('sa-pharm', 'pharmacy', { market_id: 'SA' }),
      prov('eg-pharm', 'pharmacy', { market_id: 'EG' }),
      prov('sa-hosp', 'hospital', { market_id: 'SA' }),
      prov('eg-hosp', 'hospital', { market_id: 'EG' }),
      prov('sa-lab', 'lab', { market_id: 'SA' }),
      prov('eg-lab', 'lab', { market_id: 'EG' }),
    ],
    nursing_services: [
      { id: 'sa-svc', name_ar: 'تمريض', name_en: 'Searchmed nursing sa', price: 10 },
      { id: 'eg-svc', name_ar: 'تمريض', name_en: 'Searchmed nursing eg', price: 10 },
    ],
    catalogue_registrations: [
      reg('medicine', 'sa1', 'SA'), reg('medicine', 'sa2', 'SA'),
      reg('medicine', 'eg1', 'EG'), reg('medicine', 'eg2', 'EG'),
      reg('nursing_service', 'sa-svc', 'SA'), reg('nursing_service', 'eg-svc', 'EG'),
    ],
    markets,
  };
  const collection = (name: string) => ({
    findOne: async (q: Row) => cols[name].find((r) => matches(r, q)) ?? null,
    find: (q: Row) => chain(cols[name].filter((r) => matches(r, q))),
    countDocuments: async (q: Row) => cols[name].filter((r) => matches(r, q)).length,
    aggregate: () => ({ toArray: async () => [] }),
    distinct: async () => [],
  });
  return new SeoSearchService({ collection } as never);
}

const ids = (rows: Row[]) => rows.map((r) => r.id).sort();

describe('global search and recommendations are market-scoped', () => {
  it('global search: SA (no selector) sees SA rows plus unstamped legacy providers, never EG', async () => {
    const out = await serviceWith().globalSearch('searchmed', 10);
    expect(ids(out.results.medicines)).toEqual(['sa1']);
    expect(ids(out.results.doctors)).toEqual(['legacy-doc', 'sa-doc', 'sa-doc2']);
    expect(ids(out.results.pharmacies)).toEqual(['sa-pharm']);
    expect(ids(out.results.hospitals)).toEqual(['sa-hosp']);
    expect(ids(out.results.labs)).toEqual(['sa-lab']);
    expect(ids(out.results.services)).toEqual(['sa-svc']);
  });

  it('global search: EG sees only EG-stamped/offered rows, never SA or unstamped legacy', async () => {
    const out = await serviceWith().globalSearch('searchmed', 10, 'EG');
    expect(ids(out.results.medicines)).toEqual(['eg1']);
    expect(ids(out.results.doctors)).toEqual(['eg-doc', 'eg-doc2']);
    expect(ids(out.results.pharmacies)).toEqual(['eg-pharm']);
    expect(ids(out.results.hospitals)).toEqual(['eg-hosp']);
    expect(ids(out.results.labs)).toEqual(['eg-lab']);
    expect(ids(out.results.services)).toEqual(['eg-svc']);
  });

  it('medicine recommendations: anchor and candidates never cross markets', async () => {
    const svc = serviceWith();
    expect(ids((await svc.medicineRecommendations('sa1')).items)).toEqual(['sa2']);
    expect(await svc.medicineRecommendations('eg1')).toEqual({ strategy: 'none', items: [] });
    expect(ids((await svc.medicineRecommendations('eg1', 12, 'EG')).items)).toEqual(['eg2']);
  });

  it('doctor recommendations: anchor and candidates never cross markets', async () => {
    const svc = serviceWith();
    const sa = await svc.doctorRecommendations('sa-doc');
    expect(ids(sa.same_specialty)).toEqual(['legacy-doc', 'sa-doc2']);
    expect(await svc.doctorRecommendations('eg-doc')).toEqual({ same_specialty: [], nearby: [] });
    const eg = await svc.doctorRecommendations('eg-doc', 10, 'EG');
    expect(ids(eg.same_specialty)).toEqual(['eg-doc2']);
    expect(ids(eg.nearby)).toEqual(['eg-doc2']);
  });

  it('a draft EG market answers empty on all three readers, never SA rows', async () => {
    const svc = serviceWith([{ id: 'EG', status: 'draft' }]);
    const out = await svc.globalSearch('searchmed', 10, 'EG');
    expect(out.total).toBe(0);
    expect(Object.values(out.results).every((rows: any) => rows.length === 0)).toBe(true);
    expect(await svc.medicineRecommendations('sa1', 12, 'EG')).toEqual({ strategy: 'none', items: [] });
    expect(await svc.doctorRecommendations('sa-doc', 10, 'EG')).toEqual({ same_specialty: [], nearby: [] });
  });

  it('an unknown market is a 404 at the controller, never the launch market', async () => {
    const ctl = new SeoSearchController(serviceWith());
    expect(() => ctl.globalSearch('searchmed', '5', 'XX')).toThrow(NotFoundException);
    await expect(ctl.medicineRecommendations('sa1', '12', 'XX')).rejects.toBeInstanceOf(NotFoundException);
    expect(() => ctl.doctorRecommendations('sa-doc', '10', 'XX')).toThrow(NotFoundException);
  });
});
