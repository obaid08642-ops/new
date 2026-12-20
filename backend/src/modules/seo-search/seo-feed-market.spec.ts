import {
  applyGlobalContentMarketScope,
  applyStampedMarketScope,
  feedLocaleAllowed,
  feedMarketGate,
  resolveFeedMarketId,
} from './seo-feed-market';
import { runWithMarketContext } from '../markets/market-context';

/**
 * EG-9 gate: a feed market must be a described surface AND served.
 * Egypt draft (its seeded state) and unknown markets fail closed;
 * the launch market never reads the markets collection.
 */
describe('seo feed market gate (EG-9)', () => {
  const dbWith = (markets: Array<Record<string, unknown>>) => ({
    collection: jest.fn((name: string) => {
      expect(name).toBe('markets');
      return {
        findOne: async (filter: Record<string, unknown>) =>
          markets.find((m) => m.id === filter.id) ?? null,
      };
    }),
  });

  it('defaults to the launch market and reads no collection for it', async () => {
    const db = dbWith([]);
    const feed = await feedMarketGate(db as never);
    expect(feed?.marketId).toBe('SA');
    expect(feed?.surface.locales).toEqual(['ar', 'en', 'ur', 'hi', 'bn', 'fil']);
    expect(feed?.surface.currency).toBe('SAR');
    expect(db.collection).not.toHaveBeenCalled();
  });

  it('Egypt draft is closed; Egypt live opens ar/en EGP on the eg origin', async () => {
    await expect(feedMarketGate(dbWith([{ id: 'EG', status: 'draft' }]) as never, 'EG')).resolves.toBeNull();
    await expect(feedMarketGate(dbWith([{ id: 'EG', status: 'suspended' }]) as never, 'EG')).resolves.toBeNull();
    await expect(feedMarketGate(dbWith([]) as never, 'EG')).resolves.toBeNull();
    const feed = await feedMarketGate(dbWith([{ id: 'EG', status: 'live' }]) as never, 'eg');
    expect(feed?.marketId).toBe('EG');
    expect(feed?.surface.origin).toBe('https://eg.nabd.plus');
    expect(feed?.surface.locales).toEqual(['ar', 'en']);
    expect(feed?.surface.currency).toBe('EGP');
    expect(feedLocaleAllowed(feed!, 'ar')).toBe(true);
    expect(feedLocaleAllowed(feed!, 'ur')).toBe(false);
  });

  it('an unknown market is closed, never the launch market', async () => {
    await expect(feedMarketGate(dbWith([{ id: 'BH', status: 'live' }]) as never, 'BH')).resolves.toBeNull();
    await expect(feedMarketGate(dbWith([]) as never, 'XX')).resolves.toBeNull();
  });

  it('explicit selector beats context; context beats the launch default', () => {
    const ctx: any = { market_id: 'EG', country: 'EG', operator_id: 'op', currency: 'EGP', timezone: 'Africa/Cairo', config_version: 1, source: 'header', config: {} };
    expect(resolveFeedMarketId()).toBe('SA');
    runWithMarketContext(ctx, () => {
      expect(resolveFeedMarketId()).toBe('EG');
      expect(resolveFeedMarketId('SA')).toBe('SA');
      expect(resolveFeedMarketId('  ')).toBe('EG');
    });
  });

  it('stamped scope: EG exact, SA keeps legacy unstamped, neither widens', () => {
    expect(applyStampedMarketScope({}, 'EG')).toEqual({ market_id: 'EG' });
    expect(applyStampedMarketScope({ market_id: 'SA' }, 'EG')).toEqual({ market_id: { $in: [] } });
    expect(applyStampedMarketScope({ market_id: { $in: ['SA', 'EG'] } }, 'EG')).toEqual({ market_id: { $in: ['EG'] } });
    expect(applyStampedMarketScope({ type: 'doctor' }, 'SA')).toEqual({
      type: 'doctor',
      $and: [{ $or: [{ market_id: 'SA' }, { market_id: { $exists: false } }, { market_id: null }] }],
    });
  });

  it('global content scope: unstamped shared, other-market stamp excluded', () => {
    expect(applyGlobalContentMarketScope({}, 'EG')).toEqual({
      $and: [{ $or: [{ market_id: 'EG' }, { market_id: { $exists: false } }, { market_id: null }] }],
    });
  });
});
