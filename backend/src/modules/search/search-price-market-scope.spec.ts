import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { SearchService } from './search.service';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * A catalogue search document's price is the GLOBAL concept row's figure — the launch
 * market's price. Row visibility is already registration-scoped (Egypt search answers only
 * Egypt-offered concepts), but the answer still carried that launch price/old_price/discount,
 * so an Egypt-surface result published a Saudi price under an Egyptian currency — the claim
 * the SEO merchant feed and the MCP discovery slice already refuse. A non-launch catalogue
 * answer therefore carries no price claim (the registration reference price is a regulator
 * reference, not a selling price to substitute); the row itself still answers. Market-bound
 * documents (an Egypt doctor) carry their own market's price and keep it. The launch market
 * and no request context keep today's figures byte-identical.
 */
describe('search: a non-launch answer carries no launch catalogue price', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let svc: SearchService;
  const ok = { public_eligibility: true, medical_review_status: 'approved' };
  const ctx = (market_id: string) => ({ market_id }) as any;
  const inMarket = <T>(market: string, fn: () => Promise<T>) => runWithMarketContext(ctx(market), fn);
  const item = (r: any, type: string, id: string) =>
    (r.groups ?? []).filter((g: any) => g.type === type).flatMap((g: any) => g.items).find((i: any) => i.id === id);
  const reg = (kind: string, concept_id: string, market_id: string) => ({
    kind, concept_id, market_id, status: 'active', effective_from: new Date('2020-01-01'),
  });

  beforeAll(async () => {
    delete process.env.MEILI_URL;
    mongo = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'searchpricems' }).asPromise();
    const db = conn.db!;
    await db.collection('medicines').insertMany([
      { ...ok, id: 'm-both', name_en: 'Pricedol Both', slug: 'pricedol-both', active: true, price: 80, old_price: 100 },
    ]);
    await db.collection('lab_services').insertMany([
      { ...ok, id: 'l-both', name_en: 'Priced panel Both', active: true, price: 200, old_price: 250 },
    ]);
    await db.collection('provider_profiles').insertMany([
      { ...ok, id: 'd-eg', type: 'doctor', status: 'active', name_en: 'Priced Doctor Egypt', slug: 'priced-doctor-egypt', price_clinic: 500, market_id: 'EG' },
      { ...ok, id: 'd-sa', type: 'doctor', status: 'active', name_en: 'Priced Doctor Saudi', slug: 'priced-doctor-saudi', price_clinic: 300, market_id: 'SA' },
    ]);
    await db.collection('catalogue_registrations').insertMany([
      reg('medicine', 'm-both', 'SA'),
      reg('medicine', 'm-both', 'EG'),
      reg('lab_test', 'l-both', 'SA'),
      reg('lab_test', 'l-both', 'EG'),
    ]);
    svc = new SearchService(conn as never);
    (svc as any).meili = null; // the MongoDB path; the engine belt is pinned separately below
    await svc.rebuild();
  });
  afterAll(async () => { await conn?.close(); await mongo?.stop(); });

  it('EG catalogue rows still answer, with no launch price claim', async () => {
    const r: any = await inMarket('EG', () => svc.search('priced', { locale: 'en', limit: 20 }));
    const med = item(r, 'medicine', 'm-both');
    expect(med).toBeDefined();
    expect(med.price).toBeNull();
    expect(med.old_price).toBeNull();
    expect(med.discount_percent).toBe(0);
    const lab = item(r, 'lab_test', 'l-both');
    expect(lab).toBeDefined();
    expect(lab.price).toBeNull();
    expect(lab.old_price).toBeNull();
    expect(lab.discount_percent).toBe(0);
  });

  it('EG pharmacy section is stripped the same way', async () => {
    const eg: any = await inMarket('EG', () => svc.search('pricedol', { section: 'pharmacy', locale: 'en' }));
    expect(eg.items.map((i: any) => i.id)).toEqual(['m-both']);
    expect(eg.items[0].price).toBeNull();
    expect(eg.items[0].old_price).toBeNull();
  });

  it('an EG doctor keeps his own market price', async () => {
    const r: any = await inMarket('EG', () => svc.search('priced', { locale: 'en', limit: 20 }));
    expect(item(r, 'doctor', 'd-eg')?.price).toBe(500);
    expect(item(r, 'doctor', 'd-sa')).toBeUndefined();
  });

  it('SA keeps the concept price, old price and discount', async () => {
    const r: any = await inMarket('SA', () => svc.search('priced', { locale: 'en', limit: 20 }));
    const med = item(r, 'medicine', 'm-both');
    expect(med.price).toBe(80);
    expect(med.old_price).toBe(100);
    expect(med.discount_percent).toBe(20);
    expect(item(r, 'lab_test', 'l-both')?.price).toBe(200);
    expect(item(r, 'doctor', 'd-sa')?.price).toBe(300);
  });

  it("no request context keeps today's figures", async () => {
    const r: any = await svc.search('priced', { locale: 'en', limit: 20 });
    expect(item(r, 'medicine', 'm-both')?.price).toBe(80);
    expect(item(r, 'medicine', 'm-both')?.discount_percent).toBe(20);
  });

  it('EG price refine fails closed instead of filtering on a relabelled launch price', async () => {
    const ranged: any = await inMarket('EG', () => svc.search('pricedol', { section: 'pharmacy', locale: 'en', refine: { price_max: 1000 } }));
    expect(ranged.items).toEqual([]);
    const sale: any = await inMarket('EG', () => svc.search('pricedol', { section: 'pharmacy', locale: 'en', refine: { on_sale: true } }));
    expect(sale.items).toEqual([]);
    const sorted: any = await inMarket('EG', () => svc.search('pricedol', { section: 'pharmacy', locale: 'en', refine: { sort: 'price_asc' } }));
    expect(sorted.items.map((i: any) => i.id)).toEqual(['m-both']);
  });

  it('a catalogue hit returned by the engine is stripped the same way', async () => {
    const hit = {
      key: 'medicine-m-both', id: 'm-both', type: 'medicine', section: 'pharmacy', names: { en: 'Pricedol Both' },
      text: 'pricedol', name_text: 'pricedol', boost: 0, slug: 'pricedol-both', code: null, specialty: null,
      price: 80, old_price: 100, requires_prescription: false, online_exclusive: false, market_id: null,
    };
    (svc as any).meili = { search: async () => ({ medicine: [hit] }) };
    try {
      const eg: any = await inMarket('EG', () => svc.search('pricedol', { locale: 'en', limit: 20 }));
      expect(item(eg, 'medicine', 'm-both')?.price).toBeNull();
      expect(item(eg, 'medicine', 'm-both')?.discount_percent).toBe(0);
      const sa: any = await inMarket('SA', () => svc.search('pricedol', { locale: 'en', limit: 20 }));
      expect(item(sa, 'medicine', 'm-both')?.price).toBe(80);
    } finally {
      (svc as any).meili = null;
    }
  });
});
