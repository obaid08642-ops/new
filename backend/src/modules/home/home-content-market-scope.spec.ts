import { HomeService } from './home.service';
import { SupportService } from '../support/support.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Public content reads outside the articles module must follow the request
 * market: home global-search article/disease branches and the support FAQ
 * list read collections whose unstamped rows are launch-market (SA) legacy
 * content. SA keeps unstamped + SA-stamped rows (correct-market rows are
 * never hidden), a non-launch market matches only its own stamped rows,
 * and no request context keeps the legacy global read.
 */
const ctx = (market_id: string) => ({ market_id } as any);
const inMarket = <T>(market_id: string, fn: () => Promise<T>) => runWithMarketContext(ctx(market_id), fn);

function matches(row: any, filter: any): boolean {
  return Object.entries(filter).every(([key, cond]: [string, any]) => {
    if (key === '$and') return cond.every((c: any) => matches(row, c));
    if (key === '$or') return cond.some((c: any) => matches(row, c));
    const value = row[key];
    if (cond instanceof RegExp) return cond.test(String(value ?? ''));
    if (cond && typeof cond === 'object') {
      if ('$ne' in cond) return value !== cond.$ne;
      if ('$exists' in cond) return (key in row) === cond.$exists;
      if ('$in' in cond) return cond.$in.includes(value);
      if ('$eq' in cond) return value === cond.$eq;
    }
    return value === cond;
  });
}

const ARTICLES = [
  { slug: 'legacy-heart', status: 'PUBLISHED', category: 'أمراض مزمنة', title_ar: 'القلب القديم', title_en: 'Legacy heart', excerpt_ar: 'القلب', tags: ['heart'] },
  { slug: 'sa-heart', status: 'PUBLISHED', category: 'أمراض مزمنة', market_id: 'SA', title_ar: 'القلب السعودي', title_en: 'SA heart', excerpt_ar: 'القلب', tags: ['heart'] },
  { slug: 'eg-heart', status: 'PUBLISHED', category: 'أمراض مزمنة', market_id: 'EG', title_ar: 'القلب المصري', title_en: 'EG heart', excerpt_ar: 'القلب', tags: ['heart'] },
];

function homeService() {
  const collection = (name: string) => ({
    find: (filter: any) => {
      const rows = name === 'articles' ? ARTICLES.filter((r) => matches(r, filter)) : [];
      return { limit: () => ({ toArray: async () => rows }), toArray: async () => rows };
    },
    findOne: async () => null,
  });
  const promoModel: any = {
    find: () => ({ limit: () => ({ lean: async () => [] }) }),
    db: { collection },
  };
  return new HomeService(promoModel, {} as any, {});
}

const FAQS = [
  { id: 'legacy', question_ar: 'س قديم', answer_ar: 'ج', sort: 1 },
  { id: 'sa', question_ar: 'س سعودي', answer_ar: 'ج', sort: 2, market_id: 'SA' },
  { id: 'eg', question_ar: 'س مصري', answer_ar: 'ج', sort: 3, market_id: 'EG' },
  { id: 'eg-off', question_ar: 'س مصري معطل', answer_ar: 'ج', sort: 4, market_id: 'EG', active: false },
];

function supportService(capture?: { update?: any[] }) {
  const service: any = Object.create(SupportService.prototype);
  service.conn = {
    collection: () => ({
      find: (filter: any) => {
        const rows = FAQS.filter((r) => matches(r, filter));
        return { sort: () => ({ limit: () => ({ toArray: async () => rows }) }) };
      },
      updateOne: async (...args: any[]) => { if (capture) capture.update = args; return {}; },
    }),
  };
  return service as SupportService;
}

describe('home global-search article branches market scope', () => {
  it('EG search returns only EG-stamped articles, never launch legacy/SA', async () => {
    const out: any[] = await inMarket('EG', () => homeService().globalSearch('heart'));
    expect(out.filter((r) => r.typeEn === 'Article' || r.typeEn === 'Disease').map((r) => r.slug)).toEqual(['eg-heart']);
  });

  it('SA search keeps unstamped legacy and SA-stamped articles, hides EG', async () => {
    const out: any[] = await inMarket('SA', () => homeService().globalSearch('heart'));
    expect(out.filter((r) => r.typeEn === 'Article').map((r) => r.slug).sort()).toEqual(['legacy-heart', 'sa-heart']);
  });

  it('no-context search keeps the legacy global read', async () => {
    const out: any[] = await homeService().globalSearch('heart');
    expect(out.filter((r) => r.typeEn === 'Article').map((r) => r.slug).sort()).toEqual(['eg-heart', 'legacy-heart', 'sa-heart']);
  });
});

describe('support FAQ list market scope', () => {
  it('EG list returns only active EG-stamped FAQs', async () => {
    const out: any[] = await inMarket('EG', () => supportService().getFaqs());
    expect(out.map((r) => r.id)).toEqual(['eg']);
  });

  it('SA list keeps unstamped legacy and SA-stamped FAQs, hides EG', async () => {
    const out: any[] = await inMarket('SA', () => supportService().getFaqs());
    expect(out.map((r) => r.id)).toEqual(['legacy', 'sa']);
  });

  it('no-context list keeps the legacy global read and never exposes market_id', async () => {
    const out: any[] = await supportService().getFaqs();
    expect(out.map((r) => r.id)).toEqual(['legacy', 'sa', 'eg']);
    expect(out.every((r) => !('market_id' in r))).toBe(true);
  });

  it('admin upsert stamps a new FAQ with the creating market, insert-only', async () => {
    const capture: { update?: any[] } = {};
    await inMarket('EG', () => supportService(capture).upsertFaq({ id: 'new-eg', question_ar: 'س', answer_ar: 'ج' }));
    const [filter, update, opts] = capture.update!;
    expect(filter).toEqual({ id: { $eq: 'new-eg' } });
    expect(update.$setOnInsert).toEqual({ market_id: 'EG' });
    expect(update.$set).not.toHaveProperty('market_id');
    expect(opts).toEqual({ upsert: true });
  });
});
