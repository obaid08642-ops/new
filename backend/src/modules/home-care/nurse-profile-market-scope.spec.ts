import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NotFoundException } from '@nestjs/common';
import { PatientNurseProfileController } from './nurse-profile.controller';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * Public nurse detail is market-scoped. The home-care provider list/detail/
 * slots/search reads were scoped in an earlier slice, but the legacy public
 * GET /nursing/nurses/:id still answered any nurse by id with no market
 * clause. Classification of `nurses`: writer-less external seed, absent from
 * MARKET_BACKFILL_COLLECTIONS, SCFHS licence aliases — unstamped rows are
 * launch-market (SA) legacy, never Egypt's; Egypt nurses register into
 * provider_profiles, not here. Stamped rules apply (non-launch exact,
 * launch SA keeps unstamped legacy so correct-market nurses never vanish,
 * another market's stamp is not-found); no request context keeps today's
 * global read, and the Q-22 public allow-list is unchanged.
 */
describe('nursing: public nurse detail market scope', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let ctrl: PatientNurseProfileController;
  const inMarket = <T>(market_id: string, fn: () => Promise<T>) =>
    runWithMarketContext({ market_id } as any, fn);

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'nursesms' }).asPromise();
    const nurse = (id: string, market_id: string | undefined) => ({
      id, name: id, specialties: ['icu'], languages: ['ar'], rating: 4.5,
      verified: true, scfhs_licence: `L-${id}`,
      phone: '+966500000000', national_id: 'secret',
      ...(market_id ? { market_id } : {}),
    });
    await conn.db!.collection('nurses').insertMany([
      nurse('nurse-sa', 'SA'),
      nurse('nurse-eg', 'EG'),
      nurse('nurse-legacy', undefined),
    ]);
    ctrl = new PatientNurseProfileController(conn as any);
  });

  afterAll(async () => {
    await conn.close();
    await mongo.stop();
  });

  it('EG context: Egypt-stamped nurse answers, allow-list intact', async () => {
    const res: any = await inMarket('EG', () => ctrl.one('nurse-eg'));
    expect(res.data.id).toBe('nurse-eg');
    expect(res.data.phone).toBeUndefined();
    expect(res.data.national_id).toBeUndefined();
    expect(res.data.market_id).toBeUndefined();
  });

  it('EG context: Saudi and unstamped-legacy nurses are not-found', async () => {
    await expect(inMarket('EG', () => ctrl.one('nurse-sa'))).rejects.toBeInstanceOf(NotFoundException);
    await expect(inMarket('EG', () => ctrl.one('nurse-legacy'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('SA context: Saudi + unstamped-legacy nurses answer, Egypt nurse is not-found', async () => {
    const sa: any = await inMarket('SA', () => ctrl.one('nurse-sa'));
    expect(sa.data.id).toBe('nurse-sa');
    const legacy: any = await inMarket('SA', () => ctrl.one('nurse-legacy'));
    expect(legacy.data.id).toBe('nurse-legacy');
    expect(legacy.data.scfhs_licence).toBe('L-nurse-legacy');
    await expect(inMarket('SA', () => ctrl.one('nurse-eg'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('no request context keeps the global read', async () => {
    const res: any = await ctrl.one('nurse-eg');
    expect(res.data.id).toBe('nurse-eg');
  });
});
