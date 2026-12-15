import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { DeferredLinksService } from './deferred-links.module';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * Share links are minted by a signed-in user and resolved publicly. Minting was
 * market-blind: an Egypt-surface user could mint a link for a Saudi-only medicine,
 * doctor, facility or article, and every link carried the Saudi universal origin.
 * Minting now follows the request market (medicine = registration scope;
 * doctor/facility/article = market stamp, unstamped = launch legacy), the link is
 * stamped, its universal_url uses that market's surface origin, and resolve
 * revalidates the entity is still in the link's market. No context = today.
 */
describe('deferred-links: mint and resolve follow the market', () => {
  let mongo: MongoMemoryServer;
  let svc: DeferredLinksService;
  const col = (n: string) => mongoose.connection.collection(n);
  const user = { id: 'user-1' };
  const inMarket = <T>(market: string, fn: () => Promise<T>) =>
    runWithMarketContext({ market_id: market } as any, fn);
  const reg = (concept_id: string, market_id: string) => ({
    kind: 'medicine', concept_id, market_id, status: 'active', effective_from: new Date('2020-01-01'),
  });

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri(), { dbName: 'deferred_ms' });
    svc = new DeferredLinksService(mongoose.connection as never);
  });
  afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
  beforeEach(async () => {
    for (const c of ['deferred_links', 'medicines', 'provider_profiles', 'facilities', 'articles',
      'public_catalog_projections', 'catalogue_registrations']) await col(c).deleteMany({});
    await col('medicines').insertMany([
      { id: 'med-sa', slug: 'med-sa' }, { id: 'med-eg', slug: 'med-eg' },
    ] as never);
    await col('provider_profiles').insertMany([
      { id: 'doc-sa', slug: 'doc-sa', market_id: 'SA' },
      { id: 'doc-eg', slug: 'doc-eg', market_id: 'EG' },
      { id: 'doc-legacy', slug: 'doc-legacy' },
    ] as never);
    await col('articles').insertMany([
      { id: 'art-sa', slug: 'art-sa', status: 'PUBLISHED', market_id: 'SA' },
      { id: 'art-eg', slug: 'art-eg', status: 'PUBLISHED', market_id: 'EG' },
    ] as never);
    await col('public_catalog_projections').insertMany([
      { entity_type: 'medicine', entity_id: 'med-sa', published: true },
      { entity_type: 'medicine', entity_id: 'med-eg', published: true },
      { entity_type: 'provider', entity_id: 'doc-sa', published: true },
      { entity_type: 'provider', entity_id: 'doc-eg', published: true },
      { entity_type: 'provider', entity_id: 'doc-legacy', published: true },
    ] as never);
    await col('catalogue_registrations').insertMany([
      reg('med-sa', 'SA'), reg('med-eg', 'EG'),
    ] as never);
  });

  it('Egypt user cannot mint a link for a Saudi-only medicine', async () => {
    await expect(inMarket('EG', () => svc.create(user, { entity_type: 'medicine', entity_ref: 'med-sa' } as any)))
      .rejects.toThrow('not_public');
  });

  it('Egypt user mints an Egypt medicine link stamped EG with the Egypt origin', async () => {
    const link: any = await inMarket('EG', () => svc.create(user, { entity_type: 'medicine', entity_ref: 'med-eg' } as any));
    expect(link.market_id).toBe('EG');
    expect(link.universal_url).toBe('https://eg.nabd.plus/p/med-eg');
  });

  it('Saudi mint keeps the Saudi origin byte-identical', async () => {
    const link: any = await inMarket('SA', () => svc.create(user, { entity_type: 'medicine', entity_ref: 'med-sa' } as any));
    expect(link.universal_url).toBe('https://nabd.plus/p/med-sa');
  });

  it('stamped entities: Egypt user cannot mint Saudi doctor/article, can mint Egypt ones', async () => {
    await expect(inMarket('EG', () => svc.create(user, { entity_type: 'doctor', entity_ref: 'doc-sa' } as any)))
      .rejects.toThrow('not_public');
    await expect(inMarket('EG', () => svc.create(user, { entity_type: 'article', entity_ref: 'art-sa' } as any)))
      .rejects.toThrow('not_public');
    const doc: any = await inMarket('EG', () => svc.create(user, { entity_type: 'doctor', entity_ref: 'doc-eg' } as any));
    expect(doc.universal_url).toBe('https://eg.nabd.plus/doctor/doc-eg');
  });

  it('unstamped legacy doctor is launch-market only', async () => {
    await expect(inMarket('EG', () => svc.create(user, { entity_type: 'doctor', entity_ref: 'doc-legacy' } as any)))
      .rejects.toThrow('not_public');
    const link: any = await inMarket('SA', () => svc.create(user, { entity_type: 'doctor', entity_ref: 'doc-legacy' } as any));
    expect(link.entity_id).toBe('doc-legacy');
  });

  it('resolve refuses when the entity left the link market since minting', async () => {
    const link: any = await inMarket('EG', () => svc.create(user, { entity_type: 'medicine', entity_ref: 'med-eg' } as any));
    await col('catalogue_registrations').deleteMany({ concept_id: 'med-eg', market_id: 'EG' });
    await expect(svc.resolve(link.id)).rejects.toThrow('link_unpublished');
  });

  it('resolve still works for an in-market link and for legacy unstamped links', async () => {
    const link: any = await inMarket('EG', () => svc.create(user, { entity_type: 'article', entity_ref: 'art-eg' } as any));
    const resolved: any = await svc.resolve(link.id);
    expect(resolved.entity_id).toBe('art-eg');
    await col('deferred_links').insertOne({
      id: 'legacy-link-1', entity_type: 'article', entity_id: 'art-sa', slug: 'art-sa',
      expires_at: new Date(Date.now() + 86400000), consumed_at: null, use_count: 0,
    } as never);
    const legacy: any = await svc.resolve('legacy-link-1');
    expect(legacy.entity_id).toBe('art-sa');
  });

  it('no request context keeps today behaviour', async () => {
    const link: any = await svc.create(user, { entity_type: 'medicine', entity_ref: 'med-sa' } as any);
    expect(link.universal_url).toBe('https://nabd.plus/p/med-sa');
    expect(link.market_id).toBeUndefined();
  });
});
