/**
 * B1/B2 verification (owner+lawyer decisions 2026-12-13): Egypt stays
 * fail-closed until the legal gates close — the seeded market is `draft`,
 * a draft market is never served traffic, and no Egyptian public/SEO
 * surface emits anything indexable while draft. Consent separation itself
 * is covered in modules/pdpl/consent-separation.spec.ts.
 */
import { EG_MARKET } from './eg-market.seed';
import { MarketContextMiddleware } from './market-context.middleware';
import {
  canonicalForSeoMarket,
  discoveryUrlsForSeoMarket,
  isSeoMarketServed,
  seoIndexingDecision,
} from '../seo-search/seo-market-surface';

describe('B1 Egypt fail-closed gates', () => {
  it('Egypt is seeded draft, not served', () => {
    expect(EG_MARKET.status).toBe('draft');
    expect(isSeoMarketServed(EG_MARKET.status)).toBe(false);
    expect(isSeoMarketServed('pilot')).toBe(true);
    expect(isSeoMarketServed('live')).toBe(true);
    expect(isSeoMarketServed(undefined)).toBe(false);
  });

  it('an explicit Egypt request is refused while Egypt is draft (no silent default)', async () => {
    const markets = { servedMarketIds: jest.fn(async () => new Set(['SA'])) };
    const mw = new MarketContextMiddleware(markets as any);
    const next = jest.fn();
    await mw.use({ headers: { 'x-market': 'EG' }, path: '/api/v1/doctors' } as any, {}, next);
    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err).toBeDefined();
    expect(String(err?.message ?? err)).toContain('market_not_available');
  });

  it('no Egyptian entity is indexable while draft, however eligible', () => {
    expect(
      seoIndexingDecision({
        marketId: 'EG', status: EG_MARKET.status, locale: 'ar',
        offeredInMarket: true, governanceEligible: true,
      }),
    ).toEqual({ indexable: false, reason: 'market_not_served' });
    expect(canonicalForSeoMarket('EG', EG_MARKET.status, 'ar', '/doctors/x')).toBeNull();
    expect(discoveryUrlsForSeoMarket('EG', EG_MARKET.status)).toBeNull();
  });

  it('the same entity becomes indexable only on a governed served status', () => {
    expect(
      seoIndexingDecision({
        marketId: 'EG', status: 'pilot', locale: 'ar',
        offeredInMarket: true, governanceEligible: true,
      }),
    ).toEqual({ indexable: true, reason: 'ok' });
  });
});
