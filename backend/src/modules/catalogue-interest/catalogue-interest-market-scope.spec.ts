import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NotFoundException } from '@nestjs/common';
import { CatalogueInterestService, INTEREST_COLLECTION } from './catalogue-interest.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Catalogue-interest market isolation: an Egypt patient must never leave demand
 * on the Saudi catalogue, Egypt demand never blends into the launch demand, and
 * the context-less sweep never fires an Egypt interest on a Saudi provider.
 * Launch/no-context behaviour stays as today (unstamped = launch legacy).
 */
jest.setTimeout(120_000);
let mongod: MongoMemoryServer;
const raw = () => mongoose.connection.db!;
const col = (n: string) => raw().collection(n);
const sent: any[] = [];
const notifications: any = { create: jest.fn(async (n: any) => { sent.push(n); return n; }) };
let svc: CatalogueInterestService;
const visible = { active: true, is_deleted: false, public_eligibility: true, medical_review_status: 'approved' };
const inMarket = <T>(market: string, fn: () => Promise<T>) => runWithMarketContext({ market_id: market } as any, fn);

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: 'catalogue_interest_market_test' });
  svc = new CatalogueInterestService(mongoose.connection as never, notifications);
  await svc.onModuleInit();
});
afterAll(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  sent.length = 0;
  for (const c of await raw().listCollections().toArray()) await col(c.name).deleteMany({});
  await col('radiology_services').insertMany([
    { id: 'PETCT', short_code: 'PETCT', name_ar: 'PET', name_en: 'PET-CT', modality: 'pet', body_part: 'whole_body', ...visible },
    { id: 'MAMMO', short_code: 'MAMMO', name_ar: 'MAMMO', name_en: 'Mammography', modality: 'mammography', body_part: 'breast', ...visible },
  ]);
});

describe('catalogue interest market scope', () => {
  it('EG add on a service Egypt does not offer is not found and stores nothing', async () => {
    await expect(inMarket('EG', () => svc.add('p1', 'radiology', 'PETCT'))).rejects.toBeInstanceOf(NotFoundException);
    expect(await col(INTEREST_COLLECTION).countDocuments({})).toBe(0);
  });

  it('EG add succeeds once Egypt offers it and stamps the market; SA legacy (no registrations) still succeeds', async () => {
    await col('catalogue_registrations').insertOne({ kind: 'radiology_service', concept_id: 'PETCT', market_id: 'EG', status: 'active', effective_from: new Date(Date.now() - 1000) });
    const eg: any = await inMarket('EG', () => svc.add('p1', 'radiology', 'PETCT'));
    expect(eg).toMatchObject({ ok: true, interested: true, providers_count: 0 });
    expect((await col(INTEREST_COLLECTION).findOne({ user_id: 'p1' }))?.market_id).toBe('EG');
    const sa: any = await inMarket('SA', () => svc.add('p2', 'radiology', 'PETCT'));
    expect(sa.interested).toBe(true);
    expect((await col(INTEREST_COLLECTION).findOne({ user_id: 'p2' }))?.market_id).toBe('SA');
  });

  it('no-context add stores exactly today\'s unstamped document', async () => {
    await svc.add('p1', 'radiology', 'PETCT');
    const row: any = await col(INTEREST_COLLECTION).findOne({ user_id: 'p1' });
    expect(row.market_id).toBeUndefined();
  });

  it('mine is scoped to the request market; unstamped legacy is launch-only', async () => {
    await col(INTEREST_COLLECTION).insertMany([
      { id: 'i1', service_type: 'radiology', service_id: 'PETCT', user_id: 'p1', market_id: 'EG', created_at: new Date(), notified_at: null },
      { id: 'i2', service_type: 'radiology', service_id: 'MAMMO', user_id: 'p1', created_at: new Date(), notified_at: null },
    ]);
    expect((await inMarket('EG', () => svc.mine('p1'))).map((r: any) => r.service_id)).toEqual(['PETCT']);
    expect((await inMarket('SA', () => svc.mine('p1'))).map((r: any) => r.service_id)).toEqual(['MAMMO']);
  });

  it('admin demand splits by market instead of blending Egypt into launch', async () => {
    await col(INTEREST_COLLECTION).insertMany([
      { id: 'i1', service_type: 'radiology', service_id: 'PETCT', user_id: 'p1', market_id: 'EG', created_at: new Date(), notified_at: null },
      { id: 'i2', service_type: 'radiology', service_id: 'PETCT', user_id: 'p2', created_at: new Date(), notified_at: null },
      { id: 'i3', service_type: 'radiology', service_id: 'PETCT', user_id: 'p3', market_id: 'SA', created_at: new Date(), notified_at: null },
    ]);
    const d: any[] = await svc.demand();
    expect(d.map((r) => [r.market_id, r.interested]).sort()).toEqual([['EG', 1], ['SA', 2]]);
  });

  it('sweep never fires an EG interest on a Saudi provider, nor before Egypt offers the service', async () => {
    await col(INTEREST_COLLECTION).insertOne({ id: 'i1', service_type: 'radiology', service_id: 'PETCT', user_id: 'p1', market_id: 'EG', created_at: new Date(), notified_at: null });
    await col('provider_profiles').insertOne({ account_id: 'sa1', type: 'radiology', name_ar: 'SA centre', status: 'active', public_eligibility: true, medical_review_status: 'approved', equipment_list: ['pet'] });
    expect(await svc.sweep()).toBe(0);
    await col('provider_profiles').insertOne({ account_id: 'eg1', type: 'radiology', name_ar: 'EG centre', status: 'active', public_eligibility: true, medical_review_status: 'approved', equipment_list: ['pet'], market_id: 'EG' });
    expect(await svc.sweep()).toBe(0); // Egypt does not offer PETCT yet (no registration)
    await col('catalogue_registrations').insertOne({ kind: 'radiology_service', concept_id: 'PETCT', market_id: 'EG', status: 'active', effective_from: new Date(Date.now() - 1000) });
    expect(await svc.sweep()).toBe(1);
    expect(sent.map((n) => n.user_id)).toEqual(['p1']);
    expect(await svc.sweep()).toBe(0);
  });

  it('sweep still fires a legacy unstamped interest on a launch provider', async () => {
    await col(INTEREST_COLLECTION).insertOne({ id: 'i1', service_type: 'radiology', service_id: 'PETCT', user_id: 'p1', created_at: new Date(), notified_at: null });
    await col('provider_profiles').insertOne({ account_id: 'sa1', type: 'radiology', name_ar: 'SA centre', status: 'active', public_eligibility: true, medical_review_status: 'approved', equipment_list: ['pet'] });
    expect(await svc.sweep()).toBe(1);
  });
});
