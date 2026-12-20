import { CareService } from './care.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Public care discovery market isolation: the doctor/facility lists, detail,
 * slots, media, smart search and specialty counts are public reads over
 * market-stamped rows (provider_profiles / facilities are in the scoped
 * collection set), but they carried no market clause — an Egypt-stamped
 * doctor would list on the Saudi surface and vice versa. Same rule
 * instant-consultation's inMarket already applies: a provider serves only
 * its own market; legacy unstamped rows belong to the launch market (SA)
 * only, so a scoped read never hides correct-market legacy doctors.
 * No request context keeps today's global behaviour exactly.
 */
const pub = {
  type: 'doctor', status: 'active', public_eligibility: true,
  medical_review_status: 'approved', license_verified: true,
  specialty: 'general_practice', rating: 5,
};
const doctors: any[] = [
  { ...pub, id: 'd-sa', name_en: 'Dr Saudi', market_id: 'SA', facility_id: 'f-sa' },
  { ...pub, id: 'd-eg', name_en: 'Dr Egypt', market_id: 'EG', facility_id: 'f-eg' },
  { ...pub, id: 'd-legacy', name_en: 'Dr Legacy' },
  { ...pub, id: 'd-null', name_en: 'Dr Nullmarket', market_id: null },
];
const facPub = { is_active: true, public_eligibility: true, medical_review_status: 'approved' };
const facilities: any[] = [
  { ...facPub, id: 'f-sa', name_en: 'Saudi Clinic', market_id: 'SA' },
  { ...facPub, id: 'f-eg', name_en: 'Egypt Clinic', market_id: 'EG' },
  { ...facPub, id: 'f-legacy', name_en: 'Legacy Clinic' },
];

function matches(row: any, filter: any): boolean {
  for (const [k, v] of Object.entries(filter ?? {})) {
    if (k === '$and') { if (!(v as any[]).every((f) => matches(row, f))) return false; continue; }
    if (k === '$or') { if (!(v as any[]).some((f) => matches(row, f))) return false; continue; }
    const rv = row?.[k];
    if (v instanceof RegExp) { if (typeof rv !== 'string' || !v.test(rv)) return false; continue; }
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
      const o = v as Record<string, any>;
      if ('$in' in o) { if (!o.$in.some((x: any) => rv === x)) return false; continue; }
      if ('$ne' in o) { if (rv === o.$ne) return false; continue; }
      if ('$exists' in o) { if ((rv !== undefined) !== o.$exists) return false; continue; }
      if ('$not' in o) { if (matches(row, { [k]: o.$not })) return false; continue; }
      if ('$lte' in o) { if (!(rv instanceof Date) || rv > o.$lte) return false; continue; }
      if ('$elemMatch' in o) {
        if (!Array.isArray(rv) || !rv.some((el: any) => matches(el, o.$elemMatch))) return false;
        continue;
      }
    }
    if (rv !== v) return false;
  }
  return true;
}

function make() {
  const chain = (rows: any[]): any => {
    const c: any = {
      sort: () => c, maxTimeMS: () => c, skip: () => c,
      limit: (n: number) => Promise.resolve(rows.slice(0, n).map((r) => ({ ...r, toObject: () => r }))),
      lean: () => Promise.resolve(rows[0] ?? null),
      then: (res: any, rej: any) => Promise.resolve(rows.map((r) => ({ ...r, toObject: () => r }))).then(res, rej),
    };
    return c;
  };
  const providerModel: any = {
    find: (q: any) => chain(doctors.filter((d) => matches(d, q))),
    findOne: (q: any) => {
      const hit = doctors.find((d) => matches(d, q)) ?? null;
      const p: any = Promise.resolve(hit ? { ...hit, toObject: () => hit } : null);
      p.lean = () => Promise.resolve(hit);
      return p;
    },
    countDocuments: async (q: any) => doctors.filter((d) => matches(d, q)).length,
    aggregate: async (pipe: any[]) => {
      const rows = doctors.filter((d) => matches(d, pipe[0].$match));
      return [{ _id: 'general_practice', count: rows.length }];
    },
    db: { collection: () => ({ find: () => ({ sort: () => ({ limit: () => ({ toArray: async () => [] }) }), toArray: async () => [] }) }) },
  };
  const facilityModel: any = {
    find: (q: any) => chain(facilities.filter((f) => matches(f, q))),
    findOne: async (q: any) => {
      const hit = facilities.find((f) => matches(f, q)) ?? null;
      return hit ? { ...hit, toObject: () => hit } : null;
    },
  };
  const slots: any = {
    nextAvailable: jest.fn(async () => null),
    slotsForDate: jest.fn(async () => ({ slots: [] })),
    completedClinicHistories: jest.fn(async () => []),
  };
  const svc: any = new (CareService as any)(providerModel, {}, facilityModel, slots);
  return { svc, slots };
}

const inMarket = (market_id: string, fn: () => Promise<any>) => runWithMarketContext({ market_id } as any, fn);
const ids = (rows: any[]) => rows.map((r) => r.id).sort();

describe('CareService public discovery market scope', () => {
  it('SA list: Saudi + legacy unstamped doctors, never the Egypt-stamped one', async () => {
    const { svc } = make();
    const out = await inMarket('SA', () => svc.listDoctors({}));
    expect(ids(out.items)).toEqual(['d-legacy', 'd-null', 'd-sa']);
    expect(out.total).toBe(3);
  });

  it('EG list: only Egypt-stamped doctors — Saudi and legacy rows never leak in', async () => {
    const { svc } = make();
    const out = await inMarket('EG', () => svc.listDoctors({}));
    expect(ids(out.items)).toEqual(['d-eg']);
    expect(out.total).toBe(1);
  });

  it('no request context keeps the global behaviour exactly', async () => {
    const { svc } = make();
    const out = await svc.listDoctors({});
    expect(ids(out.items)).toEqual(['d-eg', 'd-legacy', 'd-null', 'd-sa']);
  });

  it('detail/slots/media: another market\'s doctor is not found, own-market and SA legacy resolve', async () => {
    const { svc } = make();
    await expect(inMarket('SA', () => svc.doctorById('d-eg'))).rejects.toThrow('doctor_not_found');
    await expect(inMarket('EG', () => svc.doctorById('d-legacy'))).rejects.toThrow('doctor_not_found');
    await expect(inMarket('EG', () => svc.doctorSlots('d-sa', '2026-12-15', 'clinic'))).rejects.toThrow('doctor_not_found');
    const eg = await inMarket('EG', () => svc.doctorById('d-eg'));
    expect(eg.id).toBe('d-eg');
    expect(eg.facility?.id).toBe('f-eg');
    expect(ids(eg.similarDoctors)).toEqual([]);
    const legacy = await inMarket('SA', () => svc.doctorById('d-legacy'));
    expect(legacy.id).toBe('d-legacy');
    expect(ids(legacy.similarDoctors)).toEqual(['d-null', 'd-sa']);
  });

  it('smart search and facilities follow the request market', async () => {
    const { svc } = make();
    const sa = await inMarket('SA', () => svc.smartSearch('Dr'));
    expect(ids(sa.doctors)).toEqual(['d-legacy', 'd-null', 'd-sa']);
    const egFac = await inMarket('EG', () => svc.listFacilities({}));
    expect(ids(egFac)).toEqual(['f-eg']);
    const saFac = await inMarket('SA', () => svc.listFacilities({}));
    expect(ids(saFac)).toEqual(['f-legacy', 'f-sa']);
    await expect(inMarket('SA', () => svc.facilityById('f-eg'))).rejects.toThrow('facility_not_found');
    const egDetail = await inMarket('EG', () => svc.facilityById('f-eg'));
    expect(ids(egDetail.doctors)).toEqual(['d-eg']);
  });

  it('specialty counts count only the request market', async () => {
    const { svc } = make();
    const countOf = (rows: any[]) => rows.find((r) => r.slug === 'general_practice').count;
    expect(countOf(await inMarket('SA', () => svc.specialties()))).toBe(3);
    expect(countOf(await inMarket('EG', () => svc.specialties()))).toBe(1);
    expect(countOf(await svc.specialties())).toBe(4);
  });
});
