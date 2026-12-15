import { SearchIntentService } from './search-intent.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * POST /search/intent is public and market-blind: the canonical path fell back to the
 * Saudi capital (`riyadh`) when no city resolved, the insurance dictionary is the Saudi
 * insurer list, and query analytics carried no market stamp — so an Egypt-surface query
 * was answered with a Saudi city page + Saudi insurers and merged into Saudi analytics.
 * Location resolution itself is already market-scoped. Launch/no-context stays identical.
 */
describe('search-intent: canonical path, insurers and analytics follow the request market', () => {
  const ctx = (market_id: string) => ({ market_id }) as any;
  const inMarket = <T>(market: string, fn: () => Promise<T>) => runWithMarketContext(ctx(market), fn);

  function build(resolved: any = null) {
    const created: any[] = [];
    const pipelines: any[] = [];
    const analyticsModel = {
      create: jest.fn(async (doc: any) => { created.push(doc); return doc; }),
      aggregate: jest.fn(async (p: any) => { pipelines.push(p); return []; }),
    } as any;
    const locationService = { resolveFromText: jest.fn(async () => resolved) } as any;
    const svc = new SearchIntentService({} as any, analyticsModel, locationService);
    return { svc, created, pipelines };
  }
  const flush = () => new Promise((r) => setImmediate(r));

  it('Egypt query with no resolved city never gets the Riyadh canonical path', async () => {
    const { svc } = build(null);
    const r = await inMarket('EG', () => svc.extractIntent('طبيب جلدية', 'ar', 'web'));
    expect(r.canonical_path).toBe('/ar/search');
    expect(r.canonical_path).not.toContain('riyadh');
  });

  it('Egypt home-nursing query with no resolved city never gets the Riyadh path', async () => {
    const { svc } = build(null);
    const r = await inMarket('EG', () => svc.extractIntent('تمريض منزلي', 'ar', 'web'));
    expect(r.canonical_path).not.toContain('riyadh');
  });

  it('Egypt query naming an Egypt city keeps that city in the canonical path', async () => {
    const { svc } = build({ city: { code: 'eg-cai' } });
    const r = await inMarket('EG', () => svc.extractIntent('طبيب جلدية في القاهرة', 'ar', 'web'));
    expect(r.canonical_path).toBe('/ar/doctors/dermatology/cai');
  });

  it('Saudi insurers are not detected on a non-launch surface', async () => {
    const { svc } = build(null);
    const eg = await inMarket('EG', () => svc.extractIntent('طبيب جلدية بوبا', 'ar', 'web'));
    expect(eg.insurance).toBeUndefined();
    const sa = await inMarket('SA', () => svc.extractIntent('طبيب جلدية بوبا', 'ar', 'web'));
    expect(sa.insurance).toBe('bupa');
  });

  it('launch and no-context keep the Riyadh fallback byte-identical', async () => {
    const { svc } = build(null);
    const sa = await inMarket('SA', () => svc.extractIntent('طبيب جلدية', 'ar', 'web'));
    expect(sa.canonical_path).toBe('/ar/doctors/dermatology/riyadh');
    const none = await svc.extractIntent('طبيب جلدية', 'ar', 'web');
    expect(none.canonical_path).toBe('/ar/doctors/dermatology/riyadh');
  });

  it('query analytics are stamped with the request market', async () => {
    const { svc, created } = build(null);
    await inMarket('EG', () => svc.extractIntent('طبيب جلدية', 'ar', 'web'));
    await flush();
    expect(created).toHaveLength(1);
    expect(created[0].market_id).toBe('EG');
  });

  it('top-queries groups by market so Egypt queries never merge into Saudi counts', async () => {
    const { svc, pipelines } = build(null);
    await svc.topQueries(50, 30);
    const group = pipelines[0].find((s: any) => s.$group);
    expect(JSON.stringify(group)).toContain('market_id');
  });
});
