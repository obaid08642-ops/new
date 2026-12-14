import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { CatalogsController } from './catalogs.controller';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * GET /catalogs/:type is market-scoped. It was the last unified public
 * catalogue read answering every market's rows on every surface: concept
 * branches (medicines/labs/radiology/nursing/specialties) read the global
 * concept collections with no registration restriction, and the insurance
 * branch read the market-stamped insurance_companies / insurance_networks
 * with no market clause — while the family_label and the varyMarket cache
 * were already market-scoped (EG-7). Concept rules: the request market sees
 * only its offered concept ids; empty launch (SA) registrations stay legacy
 * unscoped so correct-market rows never vanish; empty non-launch offers
 * nothing (this endpoint's existing `catalog_unavailable` empty answer),
 * never the Saudi catalogue. Stamped rules: non-launch exact, launch keeps
 * unstamped legacy. No request context keeps today's global read.
 */
describe('catalogs: GET /catalogs/:type market scope', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let ctrl: CatalogsController;
  const inMarket = <T>(market_id: string, fn: () => Promise<T>) =>
    runWithMarketContext({ market_id } as any, fn);
  const codes = (rows: any) => (rows as any[]).map((r) => r.code).sort();

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'catalogsms' }).asPromise();
    const db = conn.db!;
    const concept = (id: string) => ({ id, short_code: id, code: id, name_ar: id, name_en: id, test_name_ar: id, test_name_en: id, active: true, is_active: true, popularity: 1 });
    await db.collection('lab_services').insertMany([concept('lab-eg'), concept('lab-sa'), concept('lab-none')]);
    await db.collection('radiology_services').insertMany([concept('rad-1'), concept('rad-2')]);
    await db.collection('nursing_services').insertMany([concept('nurse-eg'), concept('nurse-sa')]);
    await db.collection('specialties').insertMany([concept('spec-eg'), concept('spec-sa')]);
    const medicine = (id: string) => ({
      id, barcode: id, name_ar: id, name_en: id, category: 'general',
      is_deleted: false, public_eligibility: true, indexing_eligibility: true, medical_review_status: 'approved',
    });
    await db.collection('medicines').insertMany([medicine('med-eg'), medicine('med-sa')]);
    const reg = (kind: string, concept_id: string, market_id: string) => ({
      kind, concept_id, market_id, status: 'active', effective_from: new Date(0),
    });
    await db.collection('catalogue_registrations').insertMany([
      reg('lab_test', 'lab-eg', 'EG'),
      reg('lab_test', 'lab-sa', 'SA'),
      reg('medicine', 'med-eg', 'EG'),
      reg('medicine', 'med-sa', 'SA'),
      reg('nursing_service', 'nurse-eg', 'EG'),
      reg('specialty', 'spec-eg', 'EG'),
      // radiology_service: NO registrations in any market (empty-set rules).
    ]);
    const company = (id: string, market_id?: string) => ({
      id, code: id, name_ar: id, name_en: id, is_active: true, ...(market_id ? { market_id } : {}),
    });
    await db.collection('insurance_companies').insertMany([
      company('comp-eg', 'EG'), company('comp-sa', 'SA'), company('comp-legacy'),
    ]);
    const network = (id: string, company_id: string, market_id?: string) => ({
      id, company_id, name_en: id, tier_level: 1, catalog_status: 'active', ...(market_id ? { market_id } : {}),
    });
    await db.collection('insurance_networks').insertMany([
      network('net-eg', 'comp-eg', 'EG'),
      // A Saudi-stamped plan hanging off the Egypt company: must not ride along on the EG surface.
      network('net-sa-on-eg', 'comp-eg', 'SA'),
      network('net-sa', 'comp-sa', 'SA'),
      network('net-eg-on-sa', 'comp-sa', 'EG'),
      network('net-legacy', 'comp-legacy'),
    ]);
    ctrl = new CatalogsController(conn as any);
  });

  afterAll(async () => {
    await conn.close();
    await mongo.stop();
  });

  it('EG labs/nursing/specialties/medicines: only the concepts Egypt offers', async () => {
    expect(codes(await inMarket('EG', () => ctrl.getCatalog('labs')))).toEqual(['lab-eg']);
    expect(codes(await inMarket('EG', () => ctrl.getCatalog('nursing')))).toEqual(['nurse-eg']);
    expect(codes(await inMarket('EG', () => ctrl.getCatalog('specialties')))).toEqual(['spec-eg']);
    expect(codes(await inMarket('EG', () => ctrl.getCatalog('medicines')))).toEqual(['med-eg']);
  });

  it('SA labs/medicines with registrations present: only the concepts SA offers', async () => {
    expect(codes(await inMarket('SA', () => ctrl.getCatalog('labs')))).toEqual(['lab-sa']);
    expect(codes(await inMarket('SA', () => ctrl.getCatalog('medicines')))).toEqual(['med-sa']);
  });

  it('EG radiology with no EG registrations: offers nothing, never the global catalogue', async () => {
    await expect(inMarket('EG', () => ctrl.getCatalog('radiology'))).rejects.toThrow('catalog_unavailable');
  });

  it('SA radiology with no SA registrations: legacy unscoped, correct-market rows never vanish', async () => {
    expect(codes(await inMarket('SA', () => ctrl.getCatalog('radiology')))).toEqual(['rad-1', 'rad-2']);
  });

  it('EG insurance: only Egypt-stamped companies, and only Egypt-stamped plans', async () => {
    const out: any[] = await inMarket('EG', () => ctrl.getCatalog('insurance')) as any[];
    expect(codes(out)).toEqual(['comp-eg']);
    expect(out[0].plans.map((p: any) => p.id)).toEqual(['net-eg']);
  });

  it('SA insurance: Saudi + unstamped legacy companies, never Egypt-stamped rows or plans', async () => {
    const out: any[] = await inMarket('SA', () => ctrl.getCatalog('insurance')) as any[];
    expect(codes(out)).toEqual(['comp-legacy', 'comp-sa']);
    const sa = out.find((c) => c.code === 'comp-sa');
    expect(sa.plans.map((p: any) => p.id)).toEqual(['net-sa']);
    const legacy = out.find((c) => c.code === 'comp-legacy');
    expect(legacy.plans.map((p: any) => p.id)).toEqual(['net-legacy']);
  });

  it('no request context: today\'s global read is unchanged', async () => {
    expect(codes(await ctrl.getCatalog('labs'))).toEqual(['lab-eg', 'lab-none', 'lab-sa']);
    expect(codes(await ctrl.getCatalog('insurance'))).toEqual(['comp-eg', 'comp-legacy', 'comp-sa']);
  });
});
