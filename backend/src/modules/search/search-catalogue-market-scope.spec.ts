import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { SearchService } from './search.service';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * Catalogue search documents (medicine, lab test/package, radiology, nursing) are GLOBAL
 * concepts: what a market offers is the registration layer, and every public list/detail read
 * is already restricted to the request market's offered concept ids. The search index documents
 * carry no stamp, so home search, suggestions and the catalogue lists' search box
 * (`matchIds`) must apply the same registration scope at query time — otherwise Egypt search
 * answers with the Saudi catalogue (rows whose pages then refuse) and Saudi search answers
 * with Egypt-only concepts. Same empty rules as every catalogue read: an empty launch-market
 * set means "not configured" (legacy read kept, correct-market rows never vanish); an empty
 * non-launch set offers nothing. Specialties are the global master registry and stay global.
 * No request context keeps today's global read.
 */
describe('search: catalogue documents are registration-scoped to the request market', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let svc: SearchService;
  const ok = { public_eligibility: true, medical_review_status: 'approved' };
  const ctx = (market_id: string) => ({ market_id }) as any;
  const inMarket = <T>(market: string, fn: () => Promise<T>) => runWithMarketContext(ctx(market), fn);
  const typeIds = (r: any, type: string) => (r.groups ?? []).filter((g: any) => g.type === type).flatMap((g: any) => g.items.map((i: any) => i.id)).sort();
  const reg = (kind: string, concept_id: string, market_id: string, extra: Record<string, unknown> = {}) => ({
    kind, concept_id, market_id, status: 'active', effective_from: new Date('2020-01-01'), ...extra,
  });

  beforeAll(async () => {
    delete process.env.MEILI_URL;
    mongo = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'searchcatms' }).asPromise();
    const db = conn.db!;
    await db.collection('medicines').insertMany([
      { ...ok, id: 'm-sa', name_en: 'Ahmedol Saudi', slug: 'ahmedol-saudi', active: true },
      { ...ok, id: 'm-eg', name_en: 'Ahmedol Egypt', slug: 'ahmedol-egypt', active: true },
      { ...ok, id: 'm-both', name_en: 'Ahmedol Both', slug: 'ahmedol-both', active: true },
      { ...ok, id: 'm-none', name_en: 'Ahmedol Nowhere', slug: 'ahmedol-nowhere', active: true },
    ]);
    await db.collection('lab_services').insertMany([
      { ...ok, id: 'l-sa', name_en: 'Ahmed panel Saudi', active: true },
      { ...ok, id: 'l-eg', name_en: 'Ahmed panel Egypt', active: true },
      { ...ok, id: 'lp-eg', name_en: 'Ahmed package Egypt', active: true, is_package: true },
    ]);
    await db.collection('radiology_services').insertMany([
      { ...ok, id: 'r-sa', name_en: 'Ahmed scan Saudi', active: true },
    ]);
    await db.collection('nursing_services').insertMany([
      { ...ok, id: 'n-eg', name_en: 'Ahmed nursing Egypt', active: true },
      { ...ok, id: 'n-sa', name_en: 'Ahmed nursing Saudi', active: true },
    ]);
    await db.collection('specialties').insertMany([
      { id: 's-1', name_en: 'Ahmed specialty', code: 'ahmed-spec', active: true },
    ]);
    await db.collection('catalogue_registrations').insertMany([
      reg('medicine', 'm-sa', 'SA'),
      reg('medicine', 'm-both', 'SA'),
      reg('medicine', 'm-eg', 'EG'),
      reg('medicine', 'm-both', 'EG'),
      // A retired Egypt registration offers nothing, and a future one does not offer yet.
      reg('medicine', 'm-sa', 'EG', { status: 'retired' }),
      reg('medicine', 'm-none', 'EG', { effective_from: new Date('2999-01-01') }),
      reg('lab_test', 'l-sa', 'SA'),
      reg('lab_test', 'l-eg', 'EG'),
      reg('lab_test', 'lp-eg', 'EG'),
      reg('radiology_service', 'r-sa', 'SA'),
      reg('nursing_service', 'n-eg', 'EG'),
      reg('nursing_service', 'n-sa', 'SA'),
    ]);
    svc = new SearchService(conn as never);
    (svc as any).meili = null; // the MongoDB path; the engine belt is pinned separately below
    await svc.rebuild();
  });
  afterAll(async () => { await conn?.close(); await mongo?.stop(); });

  it('EG search answers only Egypt-offered catalogue rows; the global specialty still answers', async () => {
    const r: any = await inMarket('EG', () => svc.search('ahmed', { locale: 'en', limit: 20 }));
    expect(typeIds(r, 'medicine')).toEqual(['m-both', 'm-eg']);
    expect(typeIds(r, 'lab_test')).toEqual(['l-eg']);
    expect(typeIds(r, 'lab_package')).toEqual(['lp-eg']);
    expect(typeIds(r, 'radiology')).toEqual([]);
    expect(typeIds(r, 'nursing')).toEqual(['n-eg']);
    expect(typeIds(r, 'specialty')).toEqual(['s-1']);
  });

  it('SA search answers only Saudi-offered rows once Saudi registrations exist', async () => {
    const r: any = await inMarket('SA', () => svc.search('ahmed', { locale: 'en', limit: 20 }));
    expect(typeIds(r, 'medicine')).toEqual(['m-both', 'm-sa']);
    expect(typeIds(r, 'lab_test')).toEqual(['l-sa']);
    expect(typeIds(r, 'lab_package')).toEqual([]);
    expect(typeIds(r, 'radiology')).toEqual(['r-sa']);
    expect(typeIds(r, 'nursing')).toEqual(['n-sa']);
  });

  it('the pharmacy section is scoped the same way', async () => {
    const eg: any = await inMarket('EG', () => svc.search('ahmedol', { section: 'pharmacy', locale: 'en' }));
    expect(eg.items.map((i: any) => i.id).sort()).toEqual(['m-both', 'm-eg']);
    const sa: any = await inMarket('SA', () => svc.search('ahmedol', { section: 'pharmacy', locale: 'en' }));
    expect(sa.items.map((i: any) => i.id).sort()).toEqual(['m-both', 'm-sa']);
  });

  it('suggestions never offer another market\'s catalogue', async () => {
    const eg = await inMarket('EG', () => svc.suggest('ahmedol', 'en'));
    expect(eg.suggestions.filter((s) => s.type === 'medicine').map((s) => s.id).sort()).toEqual(['m-both', 'm-eg']);
    const sa = await inMarket('SA', () => svc.suggest('ahmedol', 'en'));
    expect(sa.suggestions.filter((s) => s.type === 'medicine').map((s) => s.id).sort()).toEqual(['m-both', 'm-sa']);
  });

  it('matchIds (the catalogue lists\' search box) returns only offered ids', async () => {
    expect(await inMarket('EG', () => svc.matchIds('ahmed', ['lab_test', 'lab_package']))).toEqual(expect.arrayContaining(['l-eg', 'lp-eg']));
    const eg = await inMarket('EG', () => svc.matchIds('ahmed', ['lab_test', 'lab_package']));
    expect(eg).not.toContain('l-sa');
    expect(await inMarket('SA', () => svc.matchIds('ahmed', ['lab_test']))).toEqual(['l-sa']);
  });

  it('a cross-market catalogue hit returned by the engine is still dropped', async () => {
    const hit = (id: string) => ({
      key: `medicine-${id}`, id, type: 'medicine', section: 'pharmacy', names: { en: `Ahmedol ${id}` },
      text: 'ahmedol', name_text: 'ahmedol', boost: 0, slug: id, code: null, specialty: null,
      requires_prescription: false, online_exclusive: false, market_id: null,
    });
    (svc as any).meili = { search: async () => ({ medicine: [hit('m-sa'), hit('m-eg'), hit('m-both'), hit('m-none')] }) };
    try {
      const eg: any = await inMarket('EG', () => svc.search('ahmedol', { locale: 'en', limit: 20 }));
      expect(typeIds(eg, 'medicine')).toEqual(['m-both', 'm-eg']);
      const sa: any = await inMarket('SA', () => svc.search('ahmedol', { locale: 'en', limit: 20 }));
      expect(typeIds(sa, 'medicine')).toEqual(['m-both', 'm-sa']);
    } finally {
      (svc as any).meili = null;
    }
  });

  it("no request context keeps today's global read", async () => {
    const r: any = await svc.search('ahmed', { locale: 'en', limit: 20 });
    expect(typeIds(r, 'medicine')).toEqual(['m-both', 'm-eg', 'm-none', 'm-sa']);
    expect(typeIds(r, 'lab_test')).toEqual(['l-eg', 'l-sa']);
  });

  it('empty registrations: SA keeps the legacy read, EG offers nothing (specialty unaffected)', async () => {
    await conn.db!.collection('catalogue_registrations').deleteMany({});
    const sa: any = await inMarket('SA', () => svc.search('ahmed', { locale: 'en', limit: 20 }));
    expect(typeIds(sa, 'medicine')).toEqual(['m-both', 'm-eg', 'm-none', 'm-sa']);
    const eg: any = await inMarket('EG', () => svc.search('ahmed', { locale: 'en', limit: 20 }));
    expect(typeIds(eg, 'medicine')).toEqual([]);
    expect(typeIds(eg, 'lab_test')).toEqual([]);
    expect(typeIds(eg, 'specialty')).toEqual(['s-1']);
  });
});
