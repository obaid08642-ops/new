import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NotFoundException } from '@nestjs/common';
import { OffersDetailController } from './offers-detail.controller';
import { PromotionsOffersController } from './promotions-offers.controller';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * Offer detail reads are market-scoped. The home offers list was scoped in
 * an earlier slice, but GET /offers/:id and GET /promotions/offers/:id/providers
 * still answered any market's offer by id: `promotioncampaigns` and
 * `provider_profiles` are both market-stamped collections, yet neither read
 * carried a market clause, so an Egypt-stamped offer (and its provider join)
 * answered on the Saudi surface and vice versa. Stamped rules apply
 * (non-launch exact, launch SA keeps unstamped legacy so correct-market
 * offers never vanish, another market's stamp is not-found / excluded);
 * no request context keeps today's global read.
 */
describe('offers: detail + providers market scope', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let detail: OffersDetailController;
  let providers: PromotionsOffersController;
  const inMarket = <T>(market_id: string, fn: () => Promise<T>) =>
    runWithMarketContext({ market_id } as any, fn);

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'offersms' }).asPromise();
    const db = conn.db!;
    const offer = (id: string, market_id: string | undefined, provider_id: string, provider_ids: string[] = []) => ({
      id, title_ar: id, title_en: id, original_price: 200, discounted_price: 100,
      status: 'active', provider_id, provider_ids,
      ...(market_id ? { market_id } : {}),
    });
    await db.collection('promotioncampaigns').insertMany([
      offer('offer-sa', 'SA', 'prov-sa', ['prov-sa', 'prov-eg', 'prov-legacy']),
      offer('offer-eg', 'EG', 'prov-eg', ['prov-eg', 'prov-sa', 'prov-legacy']),
      offer('offer-legacy', undefined, 'prov-legacy'),
      // Egypt offer whose provider row is Saudi-stamped: the join must not
      // surface the cross-market provider on the Egypt surface.
      offer('offer-eg-cross-provider', 'EG', 'prov-sa'),
    ]);
    const provider = (id: string, market_id: string | undefined) => ({
      id, name: id, specialty: 'general', city: 'x', rating_avg: 5, rating_count: 2,
      ...(market_id ? { market_id } : {}),
    });
    await db.collection('provider_profiles').insertMany([
      provider('prov-sa', 'SA'),
      provider('prov-eg', 'EG'),
      provider('prov-legacy', undefined),
    ]);
    detail = new OffersDetailController(conn as any);
    providers = new PromotionsOffersController(conn as any);
  });

  afterAll(async () => {
    await conn.close();
    await mongo.stop();
  });

  it('EG context: Egypt offer answers with its Egypt provider', async () => {
    const res: any = await inMarket('EG', () => detail.getOffer('offer-eg', null));
    expect(res.id).toBe('offer-eg');
    expect(res.provider?.id).toBe('prov-eg');
  });

  it('EG context: Saudi and unstamped-legacy offers are not-found', async () => {
    await expect(inMarket('EG', () => detail.getOffer('offer-sa', null))).rejects.toBeInstanceOf(NotFoundException);
    await expect(inMarket('EG', () => detail.getOffer('offer-legacy', null))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('EG context: cross-market provider join is suppressed, offer still answers', async () => {
    const res: any = await inMarket('EG', () => detail.getOffer('offer-eg-cross-provider', null));
    expect(res.id).toBe('offer-eg-cross-provider');
    expect(res.provider).toBeNull();
  });

  it('SA context: Saudi + unstamped-legacy offers answer, Egypt offer is not-found', async () => {
    const sa: any = await inMarket('SA', () => detail.getOffer('offer-sa', null));
    expect(sa.provider?.id).toBe('prov-sa');
    const legacy: any = await inMarket('SA', () => detail.getOffer('offer-legacy', null));
    expect(legacy.provider?.id).toBe('prov-legacy');
    await expect(inMarket('SA', () => detail.getOffer('offer-eg', null))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('promotions providers: EG lists only Egypt providers; SA offer is not-found in EG', async () => {
    const rows: any[] = await inMarket('EG', () => providers.offerProviders('offer-eg'));
    expect(rows.map((r) => r.id)).toEqual(['prov-eg']);
    await expect(inMarket('EG', () => providers.offerProviders('offer-sa'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('promotions providers: SA lists Saudi + unstamped-legacy, never Egypt', async () => {
    const rows: any[] = await inMarket('SA', () => providers.offerProviders('offer-sa'));
    expect(rows.map((r) => r.id).sort()).toEqual(['prov-legacy', 'prov-sa']);
  });

  it('no request context keeps the global read', async () => {
    const res: any = await detail.getOffer('offer-eg', null);
    expect(res.id).toBe('offer-eg');
    expect(res.provider?.id).toBe('prov-eg');
  });
});
