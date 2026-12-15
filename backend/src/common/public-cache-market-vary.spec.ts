import { of } from 'rxjs';
import { Reflector } from '@nestjs/core';
import { PUBLIC_CACHE_KEY, PublicCacheOptions } from './public-cache.decorator';
import { CacheControlInterceptor } from './cache-control.interceptor';
import { NursingController } from '../modules/home-care/home-care.controller';
import { PatientHomeCareController } from '../modules/home-care/patient-home-care.controller';
import { SeoController } from '../modules/seo-search/seo.controller';
import { SeoSearchController } from '../modules/seo-search/seo-search.module';

/**
 * Market-dependent public reads must vary the shared cache by the resolved market.
 *
 * These bodies are already market-scoped at the origin (home-care catalogue via
 * catalogueListGate/context scope, nurse slots via the stamped-profile gate,
 * SEO documents via feedMarketGate — explicit ?market=, else the request market
 * context, else launch). The ?market= form rides in the URL cache key, but the
 * context leg (X-Market / IP country) does not: without `varyMarket` the edge
 * (and Redis, where wired) serves the first market's catalogue, nurse slots or
 * sitemap/llms/robots document to every other market at the same URL — the
 * cross-market leak the read scopes exist to prevent, reintroduced by caching.
 * The @Res document handlers bypass CacheControlInterceptor (headersSent), so
 * they must also set `Vary: X-Market` themselves.
 */
type Ctl = { prototype: object };
const handler = (c: Ctl, name: string) => (c.prototype as Record<string, unknown>)[name] as (...a: unknown[]) => unknown;
const meta = (c: Ctl, name: string) => Reflect.getMetadata(PUBLIC_CACHE_KEY, handler(c, name)) as PublicCacheOptions | undefined;

const MARKET_VARY: Array<[Ctl, string]> = [
  [NursingController, 'getCatalog'],
  [PatientHomeCareController, 'providerSlots'],
  [SeoController, 'sitemap'],
  [SeoController, 'llmsTxt'],
  [SeoController, 'robots'],
  [SeoSearchController, 'sitemap'],
];

const runInterceptor = (c: Ctl, name: string) => {
  const set: Record<string, string> = {};
  const ctx = {
    getHandler: () => handler(c, name),
    getClass: () => c,
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', headers: {} }),
      getResponse: () => ({ headersSent: false, setHeader: (k: string, v: string) => { set[k] = v; } }),
    }),
  };
  new CacheControlInterceptor(new Reflector()).intercept(ctx as never, { handle: () => of({}) }).subscribe();
  return set;
};

const fakeRes = () => {
  const set: Record<string, string> = {};
  return {
    set,
    res: {
      headersSent: false,
      setHeader: (k: string, v: string) => { set[k] = v; },
      status: () => undefined,
      send: () => undefined,
      redirect: () => undefined,
    } as never,
  };
};

describe('market-dependent public reads vary the shared cache by market', () => {
  it.each(MARKET_VARY)('%p.%s is @PublicCache varyMarket', (c, name) => {
    expect(meta(c, name)?.varyMarket).toBe(true);
  });

  it.each([
    [NursingController, 'getCatalog'],
    [PatientHomeCareController, 'providerSlots'],
  ] as Array<[Ctl, string]>)('%p.%s answers Vary: X-Market to an anonymous request', (c, name) => {
    const h = runInterceptor(c, name);
    expect(h['Cache-Control']).toContain('public');
    expect(h['Vary']).toContain('X-Market');
  });

  it('seo document handlers set Vary: X-Market themselves (@Res bypass)', async () => {
    const svc = {
      sitemap: async () => '<urlset/>',
      llmsTxt: async () => '# llms',
      robots: async () => 'User-agent: *',
    };
    const ctrl = new SeoController(svc as never, {} as never);
    for (const name of ['sitemap', 'llmsTxt', 'robots'] as const) {
      const { set, res } = fakeRes();
      await (ctrl[name] as (r: never) => Promise<void>)(res);
      expect(set['Cache-Control']).toContain('public');
      expect(set['Vary']).toContain('X-Market');
    }
  });

  it('the static indexnow key stays market-blind (same body for every market)', () => {
    expect(meta(SeoController, 'indexNowKey')?.varyMarket).toBe(false);
  });
});
