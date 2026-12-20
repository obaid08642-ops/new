import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NotFoundException } from '@nestjs/common';
import { EntityGraphService } from './entity-graph.service';
import { ConditionSchema } from './schemas/condition.schema';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * Public entity-graph reads are market-scoped over the STAMPED collections
 * they traverse (`provider_profiles`, `facilities`): an Egypt-resolved
 * request must never open/list a Saudi or unstamped-legacy doctor, pharmacy,
 * facility or typed provider, and a Saudi request must never see an
 * Egypt-stamped one — while unstamped legacy rows stay visible on SA
 * (correct-market rows are never hidden). `medicines`/`conditions` are not
 * market-stamped collections, so they are never stamped-scoped; medicine
 * reads are catalogue-registration-scoped instead (own spec:
 * entity-graph-medicine-market-scope) — with no registrations seeded here,
 * Egypt offers no medicines and SA keeps the legacy read. Conditions stay
 * the global seed. No request context keeps the global read.
 */
describe('entity graph: public reads market scope (stamped collections only)', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let svc: EntityGraphService;
  const ok = { public_eligibility: true, medical_review_status: 'approved' };
  const ctx = (market_id: string) => ({ market_id }) as any;
  const inMarket = <T>(market: string, fn: () => Promise<T>) => runWithMarketContext(ctx(market), fn);

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'egms' }).asPromise();
    const db = conn.db!;
    await db.collection('provider_profiles').insertMany([
      { ...ok, id: 'd-sa', slug: 'dr-sa', type: 'doctor', status: 'active', specialty: 'cardiology', city: 'Riyadh', facility_id: 'f-sa', market_id: 'SA' },
      { ...ok, id: 'd-legacy', slug: 'dr-legacy', type: 'doctor', status: 'active', specialty: 'cardiology', city: 'Riyadh', facility_id: 'f-legacy' },
      { ...ok, id: 'd-eg', slug: 'dr-eg', type: 'doctor', status: 'active', specialty: 'cardiology', city: 'Cairo', facility_id: 'f-eg', market_id: 'EG' },
      { ...ok, id: 'ph-eg', slug: 'ph-eg', type: 'pharmacy', status: 'active', city: 'Cairo', market_id: 'EG' },
      { ...ok, id: 'hosp-eg', slug: 'hosp-eg', type: 'hospital', status: 'active', city: 'Cairo', market_id: 'EG' },
      { ...ok, id: 'lab-sa', slug: 'lab-sa', type: 'lab', status: 'active', city: 'Riyadh', market_id: 'SA' },
      { ...ok, id: 'lab-eg', slug: 'lab-eg', type: 'lab', status: 'active', city: 'Cairo', market_id: 'EG' },
    ]);
    await db.collection('facilities').insertMany([
      { ...ok, id: 'f-sa', slug: 'fac-sa', is_active: true, city: 'Riyadh', market_id: 'SA' },
      { ...ok, id: 'f-legacy', slug: 'fac-legacy', is_active: true, city: 'Riyadh' },
      { ...ok, id: 'f-eg', slug: 'fac-eg', is_active: true, city: 'Cairo', market_id: 'EG' },
    ]);
    // A doctor practicing at a cross-market facility row (data drift): the
    // facility sub-object must not leak across the market boundary either.
    await db.collection('provider_profiles').insertOne(
      { ...ok, id: 'd-eg-xfac', slug: 'dr-eg-xfac', type: 'doctor', status: 'active', specialty: 'dermatology', city: 'Cairo', facility_id: 'f-sa', market_id: 'EG' },
    );
    await db.collection('medicines').insertMany([
      { ...ok, id: 'm-ok', slug: 'panadol', active_ingredient: 'Paracetamol' },
    ]);
    const conditions = conn.model('Condition', ConditionSchema);
    await conditions.create({ code: 'chest-pain', name_ar: 'ألم', name_en: 'Chest pain', specialties: ['cardiology'], relevant_ingredients: ['Paracetamol'], is_active: true });
    svc = new EntityGraphService(conditions as any, {} as any, conn, {} as any);
  });
  afterAll(async () => { await conn?.close(); await mongo?.stop(); });

  it('EG doctor detail: Egypt doctor answers, Saudi and unstamped-legacy doctors are not found', async () => {
    expect(((await inMarket('EG', () => svc.getRelated('doctor', 'dr-eg'))) as any).entity.id).toBe('d-eg');
    await expect(inMarket('EG', () => svc.getRelated('doctor', 'dr-sa'))).rejects.toBeInstanceOf(NotFoundException);
    await expect(inMarket('EG', () => svc.getRelated('doctor', 'dr-legacy'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('SA doctor detail keeps Saudi + unstamped legacy and excludes Egypt-stamped', async () => {
    expect(((await inMarket('SA', () => svc.getRelated('doctor', 'dr-sa'))) as any).entity.id).toBe('d-sa');
    expect(((await inMarket('SA', () => svc.getRelated('doctor', 'dr-legacy'))) as any).entity.id).toBe('d-legacy');
    await expect(inMarket('SA', () => svc.getRelated('doctor', 'dr-eg'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('the practicing-facility sub-object does not cross markets', async () => {
    const r: any = await inMarket('EG', () => svc.getRelated('doctor', 'dr-eg-xfac'));
    expect(r.entity.id).toBe('d-eg-xfac');
    expect(r.relationships.facility).toBeNull();
  });

  it('pharmacy and facility (incl. hospital-profile fallback) details are scoped', async () => {
    expect(((await inMarket('EG', () => svc.getRelated('pharmacy', 'ph-eg'))) as any).entity.id).toBe('ph-eg');
    await expect(inMarket('SA', () => svc.getRelated('pharmacy', 'ph-eg'))).rejects.toBeInstanceOf(NotFoundException);
    expect(((await inMarket('EG', () => svc.getRelated('facility', 'fac-eg'))) as any).entity.id).toBe('f-eg');
    await expect(inMarket('EG', () => svc.getRelated('facility', 'fac-legacy'))).rejects.toBeInstanceOf(NotFoundException);
    expect(((await inMarket('SA', () => svc.getRelated('facility', 'fac-legacy'))) as any).entity.id).toBe('f-legacy');
    await expect(inMarket('SA', () => svc.getRelated('facility', 'hosp-eg'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('condition doctors are scoped; medicines follow the registration scope, condition stays global', async () => {
    const eg: any = await inMarket('EG', () => svc.getRelated('condition', 'chest-pain'));
    expect(eg.relationships.doctors.map((d: any) => d.id)).toEqual(['d-eg']);
    // No Egypt medicine registrations seeded: Egypt offers nothing, it does
    // not inherit the launch catalogue (registration scope, AD/#3135).
    expect(eg.relationships.relevant_medicines).toEqual([]);
    await expect(inMarket('EG', () => svc.getRelated('medicine', 'panadol'))).rejects.toBeInstanceOf(NotFoundException);
    const sa: any = await inMarket('SA', () => svc.getRelated('condition', 'chest-pain'));
    expect(sa.relationships.doctors.map((d: any) => d.id).sort()).toEqual(['d-legacy', 'd-sa']);
    // Empty SA registrations = not configured: the legacy read is kept, so
    // correct-market rows are never hidden.
    expect(sa.relationships.relevant_medicines.map((m: any) => m.slug)).toEqual(['panadol']);
    expect(((await inMarket('SA', () => svc.getRelated('medicine', 'panadol'))) as any).entity.slug).toBe('panadol');
  });

  it('explore doctors/facilities/typed providers are scoped in both directions', async () => {
    const eg: any = await inMarket('EG', () => svc.explore({ specialty: 'cardiology' }));
    expect(eg.doctors.map((d: any) => d.id)).toEqual(['d-eg']);
    const egFac: any = await inMarket('EG', () => svc.explore({}));
    expect(egFac.facilities.map((f: any) => f.id)).toEqual(['f-eg']);
    const egLab: any = await inMarket('EG', () => svc.explore({ type: 'lab' }));
    expect(egLab.providers.map((p: any) => p.id)).toEqual(['lab-eg']);
    const sa: any = await inMarket('SA', () => svc.explore({ specialty: 'cardiology' }));
    expect(sa.doctors.map((d: any) => d.id).sort()).toEqual(['d-legacy', 'd-sa']);
    const saFac: any = await inMarket('SA', () => svc.explore({}));
    expect(saFac.facilities.map((f: any) => f.id).sort()).toEqual(['f-legacy', 'f-sa']);
    const saLab: any = await inMarket('SA', () => svc.explore({ type: 'lab' }));
    expect(saLab.providers.map((p: any) => p.id)).toEqual(['lab-sa']);
  });

  it('no request context keeps today\'s global read', async () => {
    expect(((await svc.getRelated('doctor', 'dr-eg')) as any).entity.id).toBe('d-eg');
    const r: any = await svc.explore({ specialty: 'cardiology' });
    expect(r.doctors.map((d: any) => d.id).sort()).toEqual(['d-eg', 'd-legacy', 'd-sa']);
  });
});
