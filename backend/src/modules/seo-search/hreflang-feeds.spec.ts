import { SeoSearchService } from './seo-search.module';

/**
 * Visibility S1: the feeds behind the web sitemaps report the language identity the hreflang
 * alternates need — an article's declared languages (from its titles) and a category's Arabic
 * canonical name (the join key across the six locale trees). Absent data stays absent.
 */
describe('hreflang feed identity (visibility S1)', () => {
  it('publicArticleSitemap reports locales from title presence only', async () => {
    const rows = [
      { slug: 'both', title_ar: 'عنوان', title_en: 'Title', updatedAt: new Date('2026-12-01T00:00:00Z') },
      { slug: 'arabic-only', title_ar: 'عنوان فقط', title_en: '  ' },
      { slug: 'english-only', title_en: 'Title only' },
      { slug: '', title_ar: 'x' },
    ];
    const conn: any = {
      collection: jest.fn(() => ({ find: jest.fn(() => ({ limit: jest.fn(() => ({ toArray: jest.fn().mockResolvedValue(rows) })) })) })),
    };
    const svc = new SeoSearchService(conn);
    const out: any = await svc.publicArticleSitemap();
    expect(out).toEqual([
      { slug: 'both', locales: ['ar', 'en'], lastmod: '2026-12-01' },
      { slug: 'arabic-only', locales: ['ar'], lastmod: undefined },
      { slug: 'english-only', locales: ['en'], lastmod: undefined },
    ]);
  });

  it('publicCategories attaches ar_name/sub_ar_names from the Arabic pair, majority pairing wins', async () => {
    const treeRows = [
      { _id: { c: 'Medicines', s: 'Pain relief' }, n: 10 },
      { _id: { c: 'Medicines', s: 'Vitamins' }, n: 4 },
      { _id: { c: 'Unmapped', s: 'Misc' }, n: 1 },
    ];
    const pairRows = [
      { _id: { ar: 'الأدوية والعلاج', loc: 'Medicines', ars: 'مسكنات', locs: 'Pain relief' }, n: 9 },
      { _id: { ar: 'الأدوية والعلاج', loc: 'Medicines', ars: 'فيتامينات', locs: 'Vitamins' }, n: 4 },
      // a stray mistranslated row must not rename the category
      { _id: { ar: 'فئة خاطئة', loc: 'Medicines', ars: 'مسكنات', locs: 'Pain relief' }, n: 1 },
      { _id: { ar: null, loc: 'Unmapped', ars: null, locs: 'Misc' }, n: 1 },
    ];
    const aggregate = jest.fn()
      .mockReturnValueOnce({ toArray: jest.fn().mockResolvedValue(treeRows) })
      .mockReturnValueOnce({ toArray: jest.fn().mockResolvedValue(pairRows) });
    // EG-9: the category tree counts only the feed market's offered
    // catalogue, so the registrations read answers alongside the aggregates.
    const conn: any = {
      collection: jest.fn((name: string) => (name === 'catalogue_registrations'
        ? { find: jest.fn(() => ({ toArray: async () => [{ concept_id: 'm1' }] })) }
        : { aggregate })),
    };
    const svc = new SeoSearchService(conn);
    const out: any = await svc.publicCategories('en');
    const meds = out.categories.find((c: any) => c.name === 'Medicines');
    expect(meds.ar_name).toBe('الأدوية والعلاج');
    expect(meds.sub_ar_names).toEqual({ 'Pain relief': 'مسكنات', Vitamins: 'فيتامينات' });
    const unmapped = out.categories.find((c: any) => c.name === 'Unmapped');
    expect(unmapped.ar_name).toBeUndefined();
    expect(unmapped.sub_ar_names).toBeUndefined();
  });
});
