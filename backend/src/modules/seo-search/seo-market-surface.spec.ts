import {
  canonicalForSeoMarket,
  discoveryUrlsForSeoMarket,
  hreflangAlternatesForSeoMarket,
  isSeoMarketServed,
  offerCurrencyMatchesSeoMarket,
  seoIndexingDecision,
  seoMarketSurface,
  sitemapFamiliesForSeoMarket,
} from './seo-market-surface';

/**
 * EG-5 guard: SEO surfaces are per market, Egypt ar/en only, and a market
 * that is not served (Egypt is seeded draft in EG-1) emits nothing
 * indexable. Saudi is the unchanged control throughout.
 */
describe('SEO market surface (EG-5)', () => {
  it('Egypt is ar/en only on eg.nabd.plus with region tags and EGP; Saudi keeps six locales, SAR', () => {
    const eg = seoMarketSurface('EG');
    expect(eg?.origin).toBe('https://eg.nabd.plus');
    expect(eg?.locales).toEqual(['ar', 'en']);
    expect(eg?.hreflangTags).toEqual({ ar: 'ar-EG', en: 'en-EG' });
    expect(eg?.ogLocales).toEqual({ ar: 'ar_EG', en: 'en_EG' });
    expect(eg?.currency).toBe('EGP');
    const sa = seoMarketSurface('SA');
    expect(sa?.origin).toBe('https://nabd.plus');
    expect(sa?.locales).toEqual(['ar', 'en', 'ur', 'hi', 'bn', 'fil']);
    expect(sa?.currency).toBe('SAR');
    expect(seoMarketSurface('BH')).toBeNull();
  });

  it('served is exactly pilot/live/internal_test (the middleware set)', () => {
    expect(isSeoMarketServed('live')).toBe(true);
    expect(isSeoMarketServed('pilot')).toBe(true);
    expect(isSeoMarketServed('internal_test')).toBe(true);
    expect(isSeoMarketServed('draft')).toBe(false);
    expect(isSeoMarketServed('suspended')).toBe(false);
    expect(isSeoMarketServed(null)).toBe(false);
    expect(isSeoMarketServed(undefined)).toBe(false);
  });

  it('negative control: an offered, eligible EG entity is NOT indexable while Egypt is draft', () => {
    const base = { marketId: 'EG', locale: 'ar', offeredInMarket: true, governanceEligible: true };
    expect(seoIndexingDecision({ ...base, status: 'draft' }))
      .toEqual({ indexable: false, reason: 'market_not_served' });
    expect(seoIndexingDecision({ ...base, status: 'suspended' }).indexable).toBe(false);
    // The same entity becomes indexable only at the governed pilot flip.
    expect(seoIndexingDecision({ ...base, status: 'pilot' }))
      .toEqual({ indexable: true, reason: 'ok' });
    expect(seoIndexingDecision({ ...base, status: 'live', locale: 'en' }).indexable).toBe(true);
  });

  it('negative control: Egypt never indexes ur/hi/bn/fil, even live and eligible', () => {
    for (const locale of ['ur', 'hi', 'bn', 'fil']) {
      expect(seoIndexingDecision({
        marketId: 'EG', status: 'live', locale, offeredInMarket: true, governanceEligible: true,
      })).toEqual({ indexable: false, reason: 'locale_not_in_market' });
    }
  });

  it('Saudi unchanged: live SA entity indexable in all six; unserved/unoffered/ineligible refused', () => {
    for (const locale of ['ar', 'en', 'ur', 'hi', 'bn', 'fil']) {
      expect(seoIndexingDecision({
        marketId: 'SA', status: 'live', locale, offeredInMarket: true, governanceEligible: true,
      }).indexable).toBe(true);
    }
    expect(seoIndexingDecision({
      marketId: 'SA', status: 'live', locale: 'ar', offeredInMarket: false, governanceEligible: true,
    }).reason).toBe('not_offered_in_market');
    expect(seoIndexingDecision({
      marketId: 'EG', status: 'live', locale: 'ar', offeredInMarket: true, governanceEligible: false,
    }).reason).toBe('not_governance_eligible');
    expect(seoIndexingDecision({
      marketId: 'XX', status: 'live', locale: 'ar', offeredInMarket: true, governanceEligible: true,
    }).reason).toBe('unknown_market');
  });

  it('canonicals stay on their own origin and vanish while unserved', () => {
    expect(canonicalForSeoMarket('EG', 'live', 'ar', '/p/x')).toBe('https://eg.nabd.plus/ar/p/x');
    expect(canonicalForSeoMarket('EG', 'live', 'en', '/p/x')).toBe('https://eg.nabd.plus/en/p/x');
    expect(canonicalForSeoMarket('EG', 'draft', 'ar', '/p/x')).toBeNull();
    expect(canonicalForSeoMarket('EG', 'live', 'ur', '/p/x')).toBeNull();
    expect(canonicalForSeoMarket('SA', 'live', 'ur', '/p/x')).toBe('https://nabd.plus/ur/p/x');
    expect(canonicalForSeoMarket('SA', 'live', 'ar')).toBe('https://nabd.plus/ar');
  });

  it('hreflang sets: EG ar-EG/en-EG + x-default only; SA hub six, SA entity ar/en', () => {
    expect(hreflangAlternatesForSeoMarket('EG', 'live', '/doctor/x', ['ar', 'en'])).toEqual([
      { hreflang: 'ar-EG', href: 'https://eg.nabd.plus/ar/doctor/x' },
      { hreflang: 'en-EG', href: 'https://eg.nabd.plus/en/doctor/x' },
      { hreflang: 'x-default', href: 'https://eg.nabd.plus/ar/doctor/x' },
    ]);
    // Even a hub (no content restriction) advertises no ur/hi/bn/fil for Egypt.
    const egHub = hreflangAlternatesForSeoMarket('EG', 'live', '/c');
    expect(egHub.map((a) => a.hreflang)).toEqual(['ar-EG', 'en-EG', 'x-default']);
    expect(hreflangAlternatesForSeoMarket('EG', 'draft', '/c')).toEqual([]);
    const saHub = hreflangAlternatesForSeoMarket('SA', 'live', '/c');
    expect(saHub.map((a) => a.hreflang)).toEqual(['ar', 'en', 'ur', 'hi', 'bn', 'fil', 'x-default']);
    expect(saHub.every((a) => a.href.startsWith('https://nabd.plus/'))).toBe(true);
    const saEntity = hreflangAlternatesForSeoMarket('SA', 'live', '/doctor/x', ['ar', 'en']);
    expect(saEntity.map((a) => a.hreflang)).toEqual(['ar', 'en', 'x-default']);
  });

  it('discovery documents and sitemap families exist only for a served market', () => {
    expect(discoveryUrlsForSeoMarket('EG', 'draft')).toBeNull();
    expect(discoveryUrlsForSeoMarket('EG', 'pilot')).toEqual({
      sitemapIndex: 'https://eg.nabd.plus/sitemap.xml',
      llms: 'https://eg.nabd.plus/llms.txt',
      llmsFull: 'https://eg.nabd.plus/llms-full.txt',
    });
    expect(sitemapFamiliesForSeoMarket('EG', 'draft')).toEqual([]);
    const egFamilies = sitemapFamiliesForSeoMarket('EG', 'live');
    expect(egFamilies.length).toBeGreaterThan(0);
    for (const f of egFamilies) expect(f.locales).toEqual(['ar', 'en']);
    const saFamilies = sitemapFamiliesForSeoMarket('SA', 'live');
    expect(saFamilies.find((f) => f.family === 'products')?.locales)
      .toEqual(['ar', 'en', 'ur', 'hi', 'bn', 'fil']);
    expect(saFamilies.find((f) => f.family === 'doctors')?.locales).toEqual(['ar', 'en']);
  });

  it('currency never crosses markets', () => {
    expect(offerCurrencyMatchesSeoMarket('EG', 'EGP')).toBe(true);
    expect(offerCurrencyMatchesSeoMarket('EG', 'SAR')).toBe(false);
    expect(offerCurrencyMatchesSeoMarket('SA', 'SAR')).toBe(true);
    expect(offerCurrencyMatchesSeoMarket('SA', 'EGP')).toBe(false);
    expect(offerCurrencyMatchesSeoMarket('EG', null)).toBe(false);
    expect(offerCurrencyMatchesSeoMarket('XX', 'EGP')).toBe(false);
  });
});
