import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { SearchService } from './search.service';
import { toSearchDocument } from './search-documents';
import { MeiliClient } from './meili.client';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * Public search/suggest are market-scoped for DOCTOR documents only. Doctors are indexed from
 * `provider_profiles`, a market-stamped collection, so an Egypt-stamped doctor must never answer
 * on the Saudi surface (and a Saudi or unstamped-legacy doctor never on the Egypt surface), while
 * unstamped legacy doctors stay visible on SA so correct-market rows are never hidden. Every other
 * indexed type (medicines, lab/radiology/nursing services, specialties, articles) comes from a
 * collection that is NOT market-stamped — catalogue-registration or global content — so those
 * documents carry no stamp and must keep answering in either market: a `market_id` clause over the
 * whole index would hide every correct-market row (the M-03b defect class). No request context
 * (jobs/scripts) keeps today's global read.
 */
describe('search: public search/suggest market scope (doctor documents only)', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let svc: SearchService;
  const ok = { public_eligibility: true, medical_review_status: 'approved' };
  const ctx = (market_id: string) => ({ market_id }) as any;
  const inMarket = <T>(market: string, fn: () => Promise<T>) => runWithMarketContext(ctx(market), fn);
  const doctorIds = (r: any) => (r.groups ?? []).filter((g: any) => g.type === 'doctor').flatMap((g: any) => g.items.map((i: any) => i.id)).sort();
  const typeIds = (r: any, type: string) => (r.groups ?? []).filter((g: any) => g.type === type).flatMap((g: any) => g.items.map((i: any) => i.id));

  beforeAll(async () => {
    delete process.env.MEILI_URL;
    mongo = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'searchms' }).asPromise();
    const db = conn.db!;
    await db.collection('provider_profiles').insertMany([
      { ...ok, id: 'd-sa', type: 'doctor', status: 'active', name_en: 'Ahmed Saudi', specialty: 'cardiology', market_id: 'SA' },
      { ...ok, id: 'd-legacy', type: 'doctor', status: 'active', name_en: 'Ahmed Legacy', specialty: 'cardiology' },
      { ...ok, id: 'd-eg', type: 'doctor', status: 'active', name_en: 'Ahmed Egypt', specialty: 'cardiology', market_id: 'EG' },
    ]);
    await db.collection('medicines').insertMany([
      { ...ok, id: 'm-1', name_en: 'Ahmedol', slug: 'ahmedol', active: true },
    ]);
    await db.collection('articles').insertMany([
      { id: 'a-1', title_en: 'Ahmed health guide', slug: 'ahmed-guide', status: 'PUBLISHED' },
    ]);
    await db.collection('specialties').insertMany([
      { id: 's-1', name_en: 'Ahmed specialty', code: 'ahmed-spec', active: true },
    ]);
    svc = new SearchService(conn as never);
    (svc as any).meili = null; // the MongoDB path; the engine filter is pinned separately below
    await svc.rebuild();
  });
  afterAll(async () => { await conn?.close(); await mongo?.stop(); });

  it('the index document carries the stamp for doctors only, never for catalogue/global rows', () => {
    const eg = toSearchDocument('provider_profiles', { ...ok, id: 'x', type: 'doctor', status: 'active', name_en: 'X', market_id: 'EG' })!;
    expect((eg as any).market_id).toBe('EG');
    const legacy = toSearchDocument('provider_profiles', { ...ok, id: 'y', type: 'doctor', status: 'active', name_en: 'Y' })!;
    expect((legacy as any).market_id).toBeNull();
    // Even if a catalogue row somehow carried a stamp, its document must not: it is not market-bound.
    const med = toSearchDocument('medicines', { ...ok, id: 'z', name_en: 'Zed', active: true, market_id: 'EG' })!;
    expect((med as any).market_id).toBeNull();
  });

  it('EG search: only the Egypt doctor, and unstamped medicine/article/specialty still answer', async () => {
    const r: any = await inMarket('EG', () => svc.search('ahmed', { locale: 'en' }));
    expect(doctorIds(r)).toEqual(['d-eg']);
    expect(typeIds(r, 'medicine')).toEqual(['m-1']);
    expect(typeIds(r, 'article')).toEqual(['a-1']);
    expect(typeIds(r, 'specialty')).toEqual(['s-1']);
  });

  it('SA search keeps Saudi + unstamped legacy doctors and excludes the Egypt-stamped one', async () => {
    const r: any = await inMarket('SA', () => svc.search('ahmed', { locale: 'en' }));
    expect(doctorIds(r)).toEqual(['d-legacy', 'd-sa']);
    expect(typeIds(r, 'medicine')).toEqual(['m-1']);
  });

  it('the consultations section is scoped the same way', async () => {
    const eg: any = await inMarket('EG', () => svc.search('ahmed', { section: 'consultations', locale: 'en' }));
    expect(eg.items.filter((i: any) => i.type === 'doctor').map((i: any) => i.id)).toEqual(['d-eg']);
    const sa: any = await inMarket('SA', () => svc.search('ahmed', { section: 'consultations', locale: 'en' }));
    expect(sa.items.filter((i: any) => i.type === 'doctor').map((i: any) => i.id).sort()).toEqual(['d-legacy', 'd-sa']);
  });

  it('suggestions never cross markets, and non-doctor suggestions still answer in EG', async () => {
    const eg = await inMarket('EG', () => svc.suggest('ahmed', 'en'));
    expect(eg.suggestions.filter((s) => s.type === 'doctor').map((s) => s.id)).toEqual(['d-eg']);
    expect(eg.suggestions.some((s) => s.type === 'medicine')).toBe(true);
    const sa = await inMarket('SA', () => svc.suggest('ahmed', 'en'));
    expect(sa.suggestions.filter((s) => s.type === 'doctor').map((s) => s.id).sort()).toEqual(['d-legacy', 'd-sa']);
  });

  it('a cross-market doctor hit returned by the engine is still dropped', async () => {
    const hit = (id: string, market_id: string | null) => ({
      key: `doctor-${id}`, id, type: 'doctor', section: 'consultations', names: { en: `Ahmed ${id}` },
      text: 'ahmed', name_text: 'ahmed', boost: 0, slug: null, code: null, specialty: 'cardiology',
      requires_prescription: false, online_exclusive: false, market_id,
    });
    (svc as any).meili = { search: async () => ({ doctor: [hit('d-eg', 'EG'), hit('d-sa', 'SA'), hit('d-legacy', null)] }) };
    try {
      const eg: any = await inMarket('EG', () => svc.search('ahmed', { locale: 'en' }));
      expect(doctorIds(eg)).toEqual(['d-eg']);
      const sa: any = await inMarket('SA', () => svc.search('ahmed', { locale: 'en' }));
      expect(doctorIds(sa)).toEqual(['d-legacy', 'd-sa']);
    } finally {
      (svc as any).meili = null;
    }
  });

  it('the engine filter scopes doctors only and fails closed on a malformed market', async () => {
    const bodies: any[] = [];
    const fake = async (_url: string, init?: any) => {
      bodies.push(init?.body ? JSON.parse(init.body) : undefined);
      return { ok: true, status: 200, json: async () => ({ hits: [], results: [{ hits: [] }] }), text: async () => '' };
    };
    const client = new MeiliClient('http://meili:7700', 'k', fake as any);
    await (client as any).search('ahmed', ['doctor'], 5, [], 'EG');
    expect(bodies[0].queries[0].filter).toBe('type = "doctor" AND (type != "doctor" OR market_id = "EG")');
    await (client as any).suggest('ahmed', 8, null, 'SA');
    expect(bodies[1].filter).toContain('market_id NOT EXISTS');
    await (client as any).suggest('ahmed', 8, null, 'eg"; DROP');
    expect(bodies[2].filter).toBe('type != "doctor"');
    await (client as any).suggest('ahmed', 8, null, undefined);
    expect(bodies[3].filter).toBeUndefined();
  });

  it("no request context keeps today's global read", async () => {
    const r: any = await svc.search('ahmed', { locale: 'en' });
    expect(doctorIds(r)).toEqual(['d-eg', 'd-legacy', 'd-sa']);
  });
});
