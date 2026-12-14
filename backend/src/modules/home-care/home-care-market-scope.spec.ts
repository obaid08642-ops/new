import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NotFoundException } from '@nestjs/common';
import { HomeCareCompatController } from './home-care-compat.module';
import { PatientHomeCareController } from './patient-home-care.controller';
import { HomeCareSvc } from './home-care.service';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * Public nursing reads are market-scoped. The services/packages lists were
 * already catalogue-registration scoped, but the nurse surfaces were not:
 * `provider_profiles` is a market-stamped collection, yet GET
 * /home-care/providers, /home-care/providers/:id, the public slots read and
 * the nearest-nurse join in services/search answered every market's nurses
 * on every surface, and GET /home-care/services/:id opened a catalogue row
 * the request market does not offer. Stamped reads use
 * applyStampedMarketFilter (non-launch exact, launch SA keeps unstamped
 * legacy, another market's stamp excluded); the catalogue detail uses the
 * registration scope — never a `market_id` clause on the unstamped concept
 * rows, which would hide every correct-market service. No request context
 * keeps today's global read.
 */
describe('home-care: public nursing reads market scope', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let compat: HomeCareCompatController;
  let patient: PatientHomeCareController;
  let svc: HomeCareSvc;
  const ctx = (market_id: string) => ({ market_id }) as any;
  const inMarket = <T>(market: string, fn: () => Promise<T>) => runWithMarketContext(ctx(market), fn);
  const futureDate = new Date(Date.now() + 7 * 24 * 3600_000).toISOString().slice(0, 10);

  // Minimal mongoose-Model-shaped fakes over the real collections, so the
  // filters the controllers build are really applied by Mongo.
  const model = (name: string) => ({
    db: conn.db,
    find: (filter: any, projection?: any) => {
      const cursor = conn.db!.collection(name).find(filter, projection ? { projection } : undefined);
      const chain: any = {
        limit: (n: number) => { cursor.limit(n); return chain; },
        sort: (s: any) => { cursor.sort(s); return chain; },
        lean: () => cursor.toArray(),
      };
      return chain;
    },
    findOne: (filter: any, projection?: any) => ({
      lean: () => conn.db!.collection(name).findOne(filter, projection ? { projection } : undefined),
    }),
  });

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'hcms' }).asPromise();
    const db = conn.db!;
    const nurse = (id: string, market_id: string | undefined, geo: any, keys: string[]) => ({
      id, account_id: id, type: 'nursing', status: 'active', public_eligibility: true,
      medical_review_status: 'approved', name_ar: id, rating_avg: 5, rating_count: 3,
      ...(market_id ? { market_id } : {}), geo,
      nursing_services: keys.map((key) => ({ key, price: 100 })),
      schedule_home: [{ day: 'all', open: '09:00', close: '17:00' }],
    });
    await db.collection('provider_profiles').insertMany([
      nurse('nurse-sa', 'SA', { lat: 24.71, lng: 46.68 }, ['wound', 'iv']),
      nurse('nurse-legacy', undefined, { lat: 24.72, lng: 46.69 }, ['wound']),
      nurse('nurse-eg', 'EG', { lat: 30.05, lng: 31.25 }, ['wound']),
    ]);
    const services = [
      { id: 'wound', name_ar: 'غيار', price: 150, active: true, public_eligibility: true, medical_review_status: 'approved' },
      { id: 'iv', name_ar: 'محاليل', price: 200, active: true, public_eligibility: true, medical_review_status: 'approved' },
      { id: 'sa-only', name_ar: 'خدمة', price: 90, active: true, public_eligibility: true, medical_review_status: 'approved' },
    ];
    await db.collection('nursing_services').insertMany(services);
    await db.collection('nursing_catalog').insertMany(services.map((s) => ({ ...s })));
    // Egypt offers wound + iv; sa-only is not registered for EG. SA has no
    // registrations at all (not configured = legacy unscoped, never emptied).
    await db.collection('catalogue_registrations').insertMany([
      { kind: 'nursing_service', market_id: 'EG', concept_id: 'wound', status: 'active', effective_from: new Date(0) },
      { kind: 'nursing_service', market_id: 'EG', concept_id: 'iv', status: 'active', effective_from: new Date(0) },
    ]);
    compat = new HomeCareCompatController({} as any, model('nursing_services') as any, model('provider_profiles') as any, {} as any);
    const regs = {
      offeredConceptIds: async (_kind: string, market: string) => (market === 'EG' ? ['wound', 'iv'] : []),
    };
    patient = new PatientHomeCareController(conn, {} as any, undefined, regs as any);
    const bkg = { find: () => ({ select: () => ({ lean: async () => [] }) }) };
    svc = new HomeCareSvc({ db } as any, bkg as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  });
  afterAll(async () => { await conn?.close(); await mongo?.stop(); });

  it('providers list: EG sees only Egypt nurses, SA keeps Saudi + unstamped legacy', async () => {
    const eg: any[] = await inMarket('EG', () => compat.providers({}));
    expect(eg.map((n) => n.id)).toEqual(['nurse-eg']);
    const sa: any[] = await inMarket('SA', () => compat.providers({}));
    expect(sa.map((n) => n.id).sort()).toEqual(['nurse-legacy', 'nurse-sa']);
    const egWound: any[] = await inMarket('EG', () => compat.providers({ type: 'wound' }));
    expect(egWound.map((n) => n.id)).toEqual(['nurse-eg']);
  });

  it('provider detail: cross-market and (on EG) unstamped nurses are not found', async () => {
    expect((await inMarket('EG', () => compat.provider('nurse-eg'))).id).toBe('nurse-eg');
    await expect(inMarket('EG', () => compat.provider('nurse-sa'))).rejects.toBeInstanceOf(NotFoundException);
    await expect(inMarket('EG', () => compat.provider('nurse-legacy'))).rejects.toBeInstanceOf(NotFoundException);
    expect((await inMarket('SA', () => compat.provider('nurse-legacy'))).id).toBe('nurse-legacy');
    await expect(inMarket('SA', () => compat.provider('nurse-eg'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('service detail: catalogue-registration scope, unstamped concept rows never hidden on SA', async () => {
    expect((await inMarket('EG', () => compat.serviceOne('wound'))).id).toBe('wound');
    await expect(inMarket('EG', () => compat.serviceOne('sa-only'))).rejects.toBeInstanceOf(NotFoundException);
    // SA registrations empty = not configured: the correct-market row answers.
    expect((await inMarket('SA', () => compat.serviceOne('sa-only'))).id).toBe('sa-only');
  });

  it('public slots: another market\'s nurse answers provider_not_found', async () => {
    const eg: any = await inMarket('EG', () => svc.slotsForProvider('nurse-eg', futureDate, 30));
    expect(eg.slots.length).toBeGreaterThan(0);
    await expect(inMarket('EG', () => svc.slotsForProvider('nurse-sa', futureDate, 30))).rejects.toBeInstanceOf(NotFoundException);
    await expect(inMarket('SA', () => svc.slotsForProvider('nurse-eg', futureDate, 30))).rejects.toBeInstanceOf(NotFoundException);
    const legacy: any = await inMarket('SA', () => svc.slotsForProvider('nurse-legacy', futureDate, 30));
    expect(legacy.slots.length).toBeGreaterThan(0);
  });

  it('services/search nearest join: only this market\'s nurses rank a service', async () => {
    // Caller stands next to the Saudi nurse (offers iv); the Egypt nurse
    // (wound) is far away. On the EG surface iv must be unserved (null,
    // last) — the Saudi nurse must not rank it first.
    const eg: any = await inMarket('EG', () => patient.searchServices(undefined, undefined, undefined, undefined, '24.7', '46.67'));
    expect(eg.data.map((s: any) => s.id)).toEqual(['wound', 'iv']);
    expect(eg.data[1].nearest_provider_km).toBeNull();
  });

  it('no request context keeps today\'s global read', async () => {
    const all: any[] = await compat.providers({});
    expect(all.map((n) => n.id).sort()).toEqual(['nurse-eg', 'nurse-legacy', 'nurse-sa']);
    expect((await compat.provider('nurse-eg')).id).toBe('nurse-eg');
    expect((await compat.serviceOne('sa-only')).id).toBe('sa-only');
  });
});
