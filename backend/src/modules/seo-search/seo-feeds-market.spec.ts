import { SeoSearchController, SeoSearchService } from './seo-search.module';

/**
 * EG-9 negative controls at the service boundary, against a fake Mongo
 * that actually applies the filters (a mock that ignores them would pass
 * while the real feed leaks):
 *  - Egypt draft  => every feed empty/0, documents 404 noindex;
 *  - Egypt live   => EG rows only (ar/en, EGP merchant price home), SA
 *    rows never in EG feeds and EG rows never in SA feeds;
 *  - empty EG registrations => empty product feeds, never global;
 *  - SA feeds unchanged (six-locale alternates, SAR merchant rows,
 *    legacy unstamped doctor still listed).
 */

type Row = Record<string, any>;

function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([k, v]) => {
    if (k === '$or') return (v as Row[]).some((f) => matches(row, f));
    if (k === '$and') return (v as Row[]).every((f) => matches(row, f));
    const val = row[k];
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
      const o = v as Row;
      if ('$ne' in o && val === o.$ne) return false;
      if ('$in' in o && !(o.$in as unknown[]).includes(val)) return false;
      if ('$nin' in o && (o.$nin as unknown[]).includes(val)) return false;
      if ('$exists' in o && (val !== undefined) !== o.$exists) return false;
      if ('$lte' in o && !(val instanceof Date && val.getTime() <= (o.$lte as Date).getTime())) return false;
      if ('$gt' in o && !(typeof val === 'number' && val > o.$gt)) return false;
      if ('$type' in o && typeof val !== o.$type) return false;
      return true;
    }
    return val === v;
  });
}

function fakeConn(data: Record<string, Row[]>) {
  const collection = (name: string) => {
    const rows = data[name] ?? [];
    return {
      find: (filter: Row = {}) => {
        let out = rows.filter((r) => matches(r, filter));
        const chain: any = {
          sort: () => chain,
          skip: (n: number) => { out = out.slice(n); return chain; },
          limit: (n: number) => { out = out.slice(0, n); return chain; },
          batchSize: () => chain,
          toArray: async () => out,
        };
        return chain;
      },
      findOne: async (filter: Row = {}) => rows.find((r) => matches(r, filter)) ?? null,
      countDocuments: async (filter: Row = {}) => rows.filter((r) => matches(r, filter)).length,
      aggregate: (pipeline: Row[]) => ({
        toArray: async () => {
          const match = pipeline.find((s) => s.$match)?.$match ?? {};
          const matched = rows.filter((r) => matches(r, match));
          const group = pipeline.find((s) => s.$group)?.$group;
          if (!group) return matched;
          // doctor-cities group and category-tree group, by their _id shape
          const groups = new Map<string, Row>();
          for (const r of matched) {
            const id: Row = {};
            for (const [k, expr] of Object.entries(group._id as Row)) {
              id[k] = typeof expr === 'string' && expr.startsWith('$') ? r[expr.slice(1)] : expr;
            }
            const key = JSON.stringify(id);
            const g = groups.get(key) ?? { _id: id, n: 0, updatedAt: r.updatedAt };
            g.n += 1;
            groups.set(key, g);
          }
          return [...groups.values()];
        },
      }),
    };
  };
  return { collection: jest.fn(collection) } as any;
}

const med = (o: Row): Row => ({
  public_eligibility: true, medical_review_status: 'approved', indexing_eligibility: true,
  price: 10, image: 'p/a.webp', availability_status: 'none',
  translations: { ar: { slug: `${o.id}-ar` }, en: { slug: `${o.id}-en` }, ur: { slug: `${o.id}-ur` } },
  ...o,
});
const governed = { public_eligibility: true, medical_review_status: 'approved', indexing_eligibility: true };
const reg = (concept_id: string, market_id: string, extra: Row = {}): Row => ({
  kind: 'medicine', concept_id, market_id, status: 'active', effective_from: new Date(0), ...extra,
});

function build(egStatus: string, egRegs: Row[] = [reg('eg-med', 'EG', { reference_price: 55, reference_currency: 'EGP' })]) {
  return new SeoSearchService(fakeConn({
    markets: [{ id: 'EG', status: egStatus }],
    catalogue_registrations: [reg('sa-med', 'SA'), ...egRegs],
    medicines: [
      med({ id: 'sa-med', slug: 'sa-med', name_ar: 'دواء سعودي', name_en: 'SA Med', sku: 1, category: 'أدوية' }),
      med({ id: 'eg-med', slug: 'eg-med', name_ar: 'دواء مصري', name_en: 'EG Med', sku: 2, category: 'أدوية' }),
      med({ id: 'unreg-med', slug: 'unreg', name_ar: 'غير مسجل', name_en: 'Unregistered', sku: 3, category: 'أدوية' }),
    ],
    provider_profiles: [
      { id: 'doc-sa', slug: 'doc-sa', type: 'doctor', status: 'active', specialty: 'cardio', city: 'riyadh', market_id: 'SA', ...governed },
      { id: 'doc-eg', slug: 'doc-eg', type: 'doctor', status: 'active', specialty: 'cardio', city: 'cairo', market_id: 'EG', ...governed },
      { id: 'doc-legacy', slug: 'doc-legacy', type: 'doctor', status: 'active', specialty: 'derm', city: 'jeddah', ...governed },
      { id: 'ph-eg', slug: 'ph-eg', type: 'pharmacy', status: 'active', market_id: 'EG', ...governed },
      { id: 'ph-sa', slug: 'ph-sa', type: 'pharmacy', status: 'active', market_id: 'SA', ...governed },
    ],
    facilities: [
      { id: 'fac-sa', slug: 'fac-sa', is_active: true, market_id: 'SA', ...governed },
      { id: 'fac-eg', slug: 'fac-eg', is_active: true, market_id: 'EG', ...governed },
    ],
    conditions: [
      { code: 'headache', is_active: true },
      { code: 'eg-only', is_active: true, market_id: 'EG' },
    ],
    articles: [
      { slug: 'global-article', status: 'PUBLISHED', title_ar: 'مقال', title_en: 'Article' },
      { slug: 'eg-article', status: 'PUBLISHED', title_ar: 'مقال مصري', market_id: 'EG' },
    ],
    locations: [
      { code: 'sa-riyadh', name_en: 'Riyadh', type: 'city', is_active: true, market_id: 'SA' },
      { code: 'eg-cairo', name_en: 'Cairo', type: 'city', is_active: true, market_id: 'EG' },
      { code: 'legacy-city', name_en: 'Legacy', type: 'city', is_active: true },
    ],
  }));
}

describe('backend sitemap/llms family feeds per market (EG-9)', () => {
  it('Egypt draft: every feed is empty/0 (fail-closed, never Saudi rows)', async () => {
    const svc = build('draft');
    await expect(svc.publicProductSitemapPage('ar', 1, 10, 'EG')).resolves.toEqual([]);
    await expect(svc.publicProductCount('EG')).resolves.toBe(0);
    await expect(svc.catalogCount('EG')).resolves.toBe(0);
    await expect(svc.publicMerchantFeedPage('ar', 1, 10, 'EG')).resolves.toMatchObject({ total: 0, items: [] });
    await expect(svc.imageSitemapMedicines('EG')).resolves.toEqual([]);
    await expect(svc.publicDoctorSitemap('EG')).resolves.toEqual([]);
    await expect(svc.publicFacilitySitemap('EG')).resolves.toEqual([]);
    await expect(svc.publicPharmacySitemap('EG')).resolves.toEqual([]);
    await expect(svc.publicDoctorCitySitemap('EG')).resolves.toEqual([]);
    await expect(svc.publicConditionSitemap('EG')).resolves.toEqual([]);
    await expect(svc.publicArticleSitemap('EG')).resolves.toEqual([]);
    await expect(svc.publicLocationSitemap('EG')).resolves.toEqual([]);
    await expect(svc.publicCategories('ar', 'EG')).resolves.toEqual({ locale: 'ar', categories: [] });
    const search: any = await svc.publicProductSearch('', 'ar', 10, 1, 'EG');
    expect(search.total).toBe(0);
    expect(search.items).toEqual([]);
  });

  it('Egypt live: EG rows only, ar/en alternates, EGP merchant price home', async () => {
    const svc = build('live');
    const page: any = await svc.publicProductSitemapPage('ar', 1, 10, 'EG');
    expect(page.map((r: any) => r.slug)).toEqual(['eg-med-ar']);
    expect(Object.keys(page[0].alternates).sort()).toEqual(['ar', 'en']);
    await expect(svc.publicProductSitemapPage('ur', 1, 10, 'EG')).resolves.toEqual([]);
    await expect(svc.publicProductCount('EG')).resolves.toBe(1);
    const merchant: any = await svc.publicMerchantFeedPage('en', 1, 10, 'EG');
    expect(merchant.total).toBe(1);
    expect(merchant.items[0]).toMatchObject({ slug: 'eg-med-en', price: 55, currency: 'EGP' });
    expect((await svc.publicDoctorSitemap('EG')).map((r: any) => r.slug)).toEqual(['doc-eg']);
    expect((await svc.publicFacilitySitemap('EG')).map((r: any) => r.slug)).toEqual(['fac-eg']);
    expect((await svc.publicPharmacySitemap('EG')).map((r: any) => r.slug)).toEqual(['ph-eg']);
    expect(await svc.publicDoctorCitySitemap('EG')).toEqual([{ specialty: 'cardio', city: 'cairo', lastmod: undefined }]);
    // global content is shared; the EG-stamped row joins only EG
    expect((await svc.publicConditionSitemap('EG')).map((r: any) => r.slug).sort()).toEqual(['eg-only', 'headache']);
    expect((await svc.publicArticleSitemap('EG')).map((r: any) => r.slug).sort()).toEqual(['eg-article', 'global-article']);
    expect((await svc.publicLocationSitemap('EG')).map((r: any) => r.slug)).toEqual(['cairo']);
    const cats: any = await svc.publicCategories('ar', 'EG');
    expect(cats.categories).toEqual([{ name: 'أدوية', count: 1, subs: {}, ar_name: 'أدوية' }]);
  });

  it('empty EG registrations: product feeds empty, never global; merchant needs an EGP price home', async () => {
    const noRegs = build('live', []);
    await expect(noRegs.publicProductSitemapPage('ar', 1, 10, 'EG')).resolves.toEqual([]);
    await expect(noRegs.publicProductCount('EG')).resolves.toBe(0);
    const noPrice = build('live', [reg('eg-med', 'EG')]);
    await expect(noPrice.publicProductCount('EG')).resolves.toBe(1);
    const merchant: any = await noPrice.publicMerchantFeedPage('ar', 1, 10, 'EG');
    expect(merchant).toMatchObject({ total: 0, items: [] }); // SAR concept price is never relabelled EGP
  });

  it('SA feeds unchanged: SA rows only, six-locale alternates, SAR, legacy doctor kept', async () => {
    const svc = build('live');
    const page: any = await svc.publicProductSitemapPage('ar', 1, 10);
    expect(page.map((r: any) => r.slug)).toEqual(['sa-med-ar']);
    expect(Object.keys(page[0].alternates).sort()).toEqual(['ar', 'bn', 'en', 'fil', 'hi', 'ur']);
    await expect(svc.publicProductCount()).resolves.toBe(1);
    const merchant: any = await svc.publicMerchantFeedPage('en', 1, 10);
    expect(merchant.items[0]).toMatchObject({ slug: 'sa-med-en', price: 10, currency: 'SAR' });
    expect((await svc.publicDoctorSitemap()).map((r: any) => r.slug).sort()).toEqual(['doc-legacy', 'doc-sa']);
    expect((await svc.publicConditionSitemap()).map((r: any) => r.slug)).toEqual(['headache']);
    expect((await svc.publicArticleSitemap()).map((r: any) => r.slug)).toEqual(['global-article']);
    expect((await svc.publicLocationSitemap()).map((r: any) => r.slug).sort()).toEqual(['legacy', 'riyadh']);
  });

  it('documents: EG draft 404 noindex; EG live llms is ar/en EGP on the eg origin', async () => {
    const call = async (svc: SeoSearchService, market: string) => {
      let body = ''; let status = 200; const headers: Record<string, string> = {};
      const res: any = {
        setHeader: (k: string, v: string) => { headers[k] = v; },
        status: (n: number) => { status = n; return res; },
        send: (b: string) => { body = b; },
        redirect: () => undefined,
      };
      await new SeoSearchController(svc).llmsTxt(res, market);
      return { body, status, headers };
    };
    const draft = await call(build('draft'), 'EG');
    expect(draft.status).toBe(404);
    expect(draft.headers['X-Robots-Tag']).toBe('noindex');
    expect(draft.body).not.toContain('SAR');
    const live = await call(build('live'), 'EG');
    expect(live.status).toBe(200);
    expect(live.body).toContain('https://eg.nabd.plus');
    expect(live.body).toContain('EGP');
    expect(live.body).not.toContain('SAR');
    expect(live.body).not.toContain('ur|hi');
  });
});
