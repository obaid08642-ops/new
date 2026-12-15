import { ProductRankingEventService } from './product-ranking-event.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Medicines are global concepts; what a market offers is the registration layer and
 * every public medicine read/feed is restricted to the request market's offered ids.
 * The public ranking-events endpoint (`POST /medicines/events`) was the exception:
 * a client view/search/click for ANY drug id from ANY market inflated its ranking
 * metrics (an Egypt-surface signal for a Saudi-only medicine, and the reverse).
 * Server-recorded events (cart, wishlist, purchase) are not gated here — the order
 * flow already validated the market upstream. Same empty rules as catalogue reads:
 * empty launch set = not configured (legacy counting); empty non-launch = nothing.
 */
describe('product-ranking: client events are registration-scoped to the request market', () => {
  const inMarket = <T>(market: string, fn: () => Promise<T>) =>
    runWithMarketContext({ market_id: market } as any, fn);

  function build(regs: Array<{ kind: string; concept_id: string; market_id: string }>) {
    const updates: any[] = [];
    const mem = new Map<string, string>();
    const metricsModel: any = {
      db: {
        collection: (name: string) => ({
          find: (filter: any) => ({
            toArray: async () => name === 'catalogue_registrations'
              ? regs.filter((r) => r.kind === filter.kind && r.market_id === filter.market_id)
                  .map((r) => ({ concept_id: r.concept_id }))
              : [],
          }),
          findOne: async () => null,
        }),
      },
      findOneAndUpdate: jest.fn(async (filter: any, update: any) => { updates.push({ filter, update }); return {}; }),
    };
    const rankingService: any = {
      coldStartPublishedAt: jest.fn(async () => new Date(0)),
      updateScores: jest.fn(async () => ({ compositeScore: 1 })),
    };
    const redis: any = {
      exists: async (k: string) => mem.has(k),
      set: async (k: string, v: string) => { mem.set(k, v); },
      keys: async () => [],
      del: async () => 0,
    };
    const svc = new ProductRankingEventService(metricsModel, rankingService, redis);
    return { svc, updates, mem };
  }
  const both = [
    { kind: 'medicine', concept_id: 'drug-sa', market_id: 'SA' },
    { kind: 'medicine', concept_id: 'drug-eg', market_id: 'EG' },
    { kind: 'medicine', concept_id: 'drug-both', market_id: 'SA' },
    { kind: 'medicine', concept_id: 'drug-both', market_id: 'EG' },
  ];
  const view = (drugId: string) => ({ eventType: 'product_viewed' as const, drugId, ipAddress: '203.0.113.9' });

  it('Egypt client view of a Saudi-only medicine is not counted', async () => {
    const { svc, updates } = build(both);
    expect(await inMarket('EG', () => svc.recordEvent(view('drug-sa')))).toEqual({ success: true, counted: false });
    expect(updates).toHaveLength(0);
  });

  it('Saudi client view of an Egypt-only medicine is not counted', async () => {
    const { svc, updates } = build(both);
    expect(await inMarket('SA', () => svc.recordEvent(view('drug-eg')))).toEqual({ success: true, counted: false });
    expect(updates).toHaveLength(0);
  });

  it('in-market client view counts', async () => {
    const { svc, updates } = build(both);
    const r = await inMarket('EG', () => svc.recordEvent(view('drug-eg')));
    expect(r.counted).toBe(true);
    expect(updates).toHaveLength(1);
  });

  it('dedupe is per market: same visitor counts once in each market', async () => {
    const { svc } = build(both);
    expect((await inMarket('SA', () => svc.recordEvent(view('drug-both')))).counted).toBe(true);
    expect((await inMarket('EG', () => svc.recordEvent(view('drug-both')))).counted).toBe(true);
    expect((await inMarket('EG', () => svc.recordEvent(view('drug-both')))).counted).toBe(false);
  });

  it('empty non-launch registration set offers nothing: client event not counted', async () => {
    const { svc } = build(both.filter((r) => r.market_id === 'SA'));
    expect((await inMarket('EG', () => svc.recordEvent(view('drug-both')))).counted).toBe(false);
  });

  it('empty launch registration set is not configured: legacy counting kept', async () => {
    const { svc } = build(both.filter((r) => r.market_id === 'EG'));
    expect((await inMarket('SA', () => svc.recordEvent(view('drug-sa')))).counted).toBe(true);
  });

  it('server-recorded purchase is never gated by the client scope', async () => {
    const { svc, updates } = build(both);
    const r = await inMarket('EG', () => svc.recordEvent({ eventType: 'purchase_completed', drugId: 'drug-sa', quantity: 1 }));
    expect(r.counted).toBe(true);
    expect(updates).toHaveLength(1);
  });

  it('no request context keeps today behaviour', async () => {
    const { svc } = build(both);
    expect((await svc.recordEvent(view('drug-sa'))).counted).toBe(true);
  });
});
