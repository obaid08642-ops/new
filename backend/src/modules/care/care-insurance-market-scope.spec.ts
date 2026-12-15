import 'reflect-metadata';
import { CareService } from './care.service';
import { CareController } from './care.controller';
import { runWithMarketContext } from '../markets/market-context';
import { INSURANCE_COMPANIES } from '../../common/enums';
import { PUBLIC_CACHE_KEY } from '../../common/public-cache.decorator';

/**
 * The care insurance list is a STATIC Saudi slug list (common/enums:
 * "Saudi-market insurance companies"). Served unscoped, an Egypt (or any
 * non-launch) surface offered Saudi insurers as if they were its own —
 * display-only, but a wrong-market claim. Same rule as slice X's Saudi FAQ
 * defaults: launch market (SA) and context-less calls keep the list exactly;
 * a non-launch market answers empty (fail-closed, no invented insurers)
 * until its own companies are configured. The route's public cache must
 * also key by market, or one market's answer is served to another.
 */
const ctx = (market_id: string): any => ({
  market_id, country: market_id, operator_id: `op-${market_id.toLowerCase()}`,
  currency: market_id === 'SA' ? 'SAR' : 'EGP', timezone: 'Asia/Riyadh',
  config_version: 1, source: 'header', config: {},
});

const svc = () => new CareService({} as any, {} as any, {} as any, {} as any);

describe('CareService.insuranceCompanies market scope', () => {
  it('SA request keeps the full Saudi slug list (correct-market rows never hidden)', () => {
    const out = runWithMarketContext(ctx('SA'), () => svc().insuranceCompanies());
    expect(out).toEqual(INSURANCE_COMPANIES.map((slug) => ({ slug })));
    expect(out.length).toBeGreaterThan(0);
  });

  it('EG request does not inherit the Saudi insurers', () => {
    const out = runWithMarketContext(ctx('EG'), () => svc().insuranceCompanies());
    expect(out).toEqual([]);
  });

  it('another non-launch market (BH) is likewise empty, not Saudi', () => {
    const out = runWithMarketContext(ctx('BH'), () => svc().insuranceCompanies());
    expect(out).toEqual([]);
  });

  it('no market context keeps today\'s behaviour exactly', () => {
    expect(svc().insuranceCompanies()).toEqual(INSURANCE_COMPANIES.map((slug) => ({ slug })));
  });

  it('the insurance route public cache varies by market', () => {
    const handler = (CareController.prototype as any).insuranceCompanies;
    const meta = Reflect.getMetadata(PUBLIC_CACHE_KEY, handler);
    expect(meta).toMatchObject({ ttl: 300, varyMarket: true });
  });
});
