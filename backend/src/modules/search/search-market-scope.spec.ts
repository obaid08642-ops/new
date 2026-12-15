import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { SearchService } from './search.service';
import { toSearchDocument } from './search-documents';
import { MeiliClient } from './meili.client';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * Public search/suggest are market-scoped for market-bound documents: doctors (`provider_profiles`)
 * and articles (`articles`, market-stamped since the writer stamp + backfill join). An Egypt-stamped
 * doctor/article must never answer on the Saudi surface (and a Saudi or unstamped-legacy one never
 * on the Egypt surface), while unstamped legacy rows stay visible on SA so correct-market rows are
 * never hidden — the same rules the public article reads already apply. Catalogue types
 * (medicines, lab/radiology/nursing services) carry no stamp either: they are registration-scoped
 * at query time (search-catalogue-market-scope.spec.ts), and the medicine below is registered in
 * both markets so it keeps answering in either — a `market_id` clause over the whole index would
 * hide every correct-market row (the M-03b defect class). Specialties are the global master
 * registry and answer everywhere. No request context (jobs/scripts) keeps today's global read.
 */
describe('search: public search/suggest market scope (doctor + article documents)', () => {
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
      { id: 'a-sa', title_en: 'Ahmed Saudi guide', slug: 'ahmed-sa-guide', status: 'PUBLISHED', market_id: 'SA' },
      { id: 'a-legacy', title_en: 'Ahmed legacy guide', slug: 'ahmed-legacy-guide', status: 'PUBLISHED' },
      { id: 'a-eg', title_en: 'Ahmed Egypt guide', slug: 'ahmed-eg-guide', status: 'PUBLISHED', market_id: 'EG' },
    ]);
    await db.collection('catalogue_registrations').insertMany([
      { kind: 'medicine', concept_id: 'm-1', market_id: 'SA', status: 'active', effective_from: new Date('2020-01-01') },
      { kind: 'medicine', concept_id: 'm-1', market_id: 'EG', status: 'active', effective_from: new Date('2020-01-01') },
    ]);
    await db.collection('specialties').insertMany([
      { id: 's-1', name_en: 'Ahmed specialty', code: 'ahmed-spec', active: true },
    ]);
    svc = new SearchService(conn as never);
    (svc as any).meili = null; // the MongoDB path; the engine filter is pinned separately below
    await svc.rebuild();
  });
  afterAll(async () => { await conn?.close(); await mongo?.stop(); });

  it('the index document carries the stamp for doctors and articles, never for catalogue/global rows', () => {
    const eg = toSearchDocument('provider_profiles', { ...ok, id: 'x', type: 'doctor', status: 'active', name_en: 'X', market_id: 'EG' })!;
    expect((eg as any).market_id).toBe('EG');
    const legacy = toSearchDocument('provider_profiles', { ...ok, id: 'y', type: 'doctor', status: 'active', name_en: 'Y' })!;
    expect((legacy as any).market_id).toBeNull();
    const art = toSearchDocument('articles', { id: 'a', title_en: 'A', status: 'PUBLISHED', market_id: 'EG' })!;
    expect((art as any).market_id).toBe('EG');
    const artLegacy = toSearchDocument('articles', { id: 'b', title_en: 'B', status: 'PUBLISHED' })!;
    expect((artLegacy as any).market_id).toBeNull();
    // Even if a catalogue row somehow carried a stamp, its document must not: it is not market-bound.
    const med = toSearchDocument('medicines', { ...ok, id: 'z', name_en: 'Zed', active: true, market_id: 'EG' })!;
    expect((med as any).market_id).toBeNull();
  });

  it('EG search: only the Egypt doctor and Egypt article, both-market medicine/specialty still answer', async () => {
    const r: any = await inMarket('EG', () => svc.search('ahmed', { locale: 'en' }));
    expect(doctorIds(r)).toEqual(['d-eg']);
    expect(typeIds(r, 'medicine')).toEqual(['m-1']);
    expect(typeIds(r, 'article')).toEqual(['a-eg']);
    expect(typeIds(r, 'specialty')).toEqual(['s-1']);
  });

  it('SA search keeps Saudi + unstamped legacy doctors/articles and excludes the Egypt-stamped ones', async () => {
    const r: any = await inMarket('SA', () => svc.search('ahmed', { locale: 'en' }));
    expect(doctorIds(r)).toEqual(['d-legacy', 'd-sa']);
    expect(typeIds(r, 'article').sort()).toEqual(['a-legacy', 'a-sa']);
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
    expect(eg.suggestions.filter((s) => s.type === 'article').map((s) => s.id)).toEqual(['a-eg']);
    expect(eg.suggestions.some((s) => s.type === 'medicine')).toBe(true);
    const sa = await inMarket('SA', () => svc.suggest('ahmed', 'en'));
    expect(sa.suggestions.filter((s) => s.type === 'doctor').map((s) => s.id).sort()).toEqual(['d-legacy', 'd-sa']);
    expect(sa.suggestions.filter((s) => s.type === 'article').map((s) => s.id).sort()).toEqual(['a-legacy', 'a-sa']);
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

  it('the engine filter scopes market-bound types only and fails closed on a malformed market', async () => {
    const bodies: any[] = [];
    const fake = async (_url: string, init?: any) => {
      bodies.push(init?.body ? JSON.parse(init.body) : undefined);
      return { ok: true, status: 200, json: async () => ({ hits: [], results: [{ hits: [] }] }), text: async () => '' };
    };
    const client = new MeiliClient('http://meili:7700', 'k', fake as any);
    await (client as any).search('ahmed', ['doctor'], 5, [], 'EG');
    expect(bodies[0].queries[0].filter).toBe('type = "doctor" AND ((type != "doctor" AND type != "article") OR market_id = "EG")');
    await (client as any).suggest('ahmed', 8, null, 'SA');
    expect(bodies[1].filter).toContain('market_id NOT EXISTS');
    await (client as any).suggest('ahmed', 8, null, 'eg"; DROP');
    expect(bodies[2].filter).toBe('type != "doctor" AND type != "article"');
    await (client as any).suggest('ahmed', 8, null, undefined);
    expect(bodies[3].filter).toBeUndefined();
  });

  it("no request context keeps today's global read", async () => {
    const r: any = await svc.search('ahmed', { locale: 'en' });
    expect(doctorIds(r)).toEqual(['d-eg', 'd-legacy', 'd-sa']);
    expect(typeIds(r, 'article').sort()).toEqual(['a-eg', 'a-legacy', 'a-sa']);
  });
});
