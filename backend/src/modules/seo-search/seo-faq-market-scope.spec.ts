import { SeoSearchService } from './seo-search.module';
import { runWithMarketContext } from '../markets/market-context';

/**
 * GET /seo/site/faq market scope: `faqs` rows written before slice W carry no
 * market_id (unstamped = launch SA legacy). SA keeps unstamped + SA-stamped
 * rows (correct-market rows are never hidden), a non-launch market matches
 * only its own stamped rows and never inherits the launch FAQ defaults, and
 * no request context keeps the legacy global read.
 */
const ctx = (market_id: string) => ({ market_id } as any);
const FAQS = [
  { id: 'legacy', question_ar: 'س قديم', answer_ar: 'ج', sort: 1 },
  { id: 'sa', question_ar: 'س سعودي', answer_ar: 'ج', sort: 2, market_id: 'SA' },
  { id: 'eg', question_ar: 'س مصري', answer_ar: 'ج', sort: 3, market_id: 'EG' },
  { id: 'eg-off', question_ar: 'س مصري معطل', answer_ar: 'ج', sort: 4, market_id: 'EG', active: false },
];

function matches(row: any, filter: any): boolean {
  return Object.entries(filter ?? {}).every(([key, cond]: [string, any]) => {
    if (key === '$and') return cond.every((c: any) => matches(row, c));
    if (key === '$or') return cond.some((c: any) => matches(row, c));
    const value = row[key];
    if (cond && typeof cond === 'object') {
      if ('$ne' in cond) return value !== cond.$ne;
      if ('$exists' in cond) return (key in row) === cond.$exists;
      if ('$eq' in cond) return value === cond.$eq;
    }
    return value === cond;
  });
}

function svcWith(rows: any[] = FAQS) {
  const conn: any = {
    collection: (name: string) => ({
      find: (filter: any) => {
        const found = name === 'faqs' ? rows.filter((r) => matches(r, filter)) : [];
        return { sort: () => ({ limit: () => ({ toArray: async () => found }) }) };
      },
      findOne: async () => null,
      estimatedDocumentCount: async () => 0,
    }),
  };
  return new SeoSearchService(conn);
}
const names = (out: any) => out.mainEntity.map((q: any) => q.name);

describe('site FAQPage market scope', () => {
  it('EG sees only EG-stamped FAQs, never launch legacy', async () => {
    const out: any = await runWithMarketContext(ctx('EG'), () => svcWith().siteFaqJsonLd());
    expect(names(out)).toEqual(['س مصري']);
  });

  it('SA keeps unstamped legacy + SA-stamped, excludes EG', async () => {
    const out: any = await runWithMarketContext(ctx('SA'), () => svcWith().siteFaqJsonLd());
    expect(names(out)).toEqual(['س قديم', 'س سعودي']);
  });

  it('non-launch market with no stamped FAQs gets an empty FAQPage, not the Saudi defaults', async () => {
    const out: any = await runWithMarketContext(ctx('EG'), () => svcWith(FAQS.filter((r) => r.market_id !== 'EG')).siteFaqJsonLd());
    expect(out).toMatchObject({ '@type': 'FAQPage' });
    expect(out.mainEntity).toEqual([]);
  });

  it('SA with an empty collection keeps the long-standing defaults', async () => {
    const out: any = await runWithMarketContext(ctx('SA'), () => svcWith([]).siteFaqJsonLd());
    expect(out.mainEntity.length).toBeGreaterThan(0);
  });

  it('no request context keeps the legacy global read', async () => {
    const out: any = await svcWith().siteFaqJsonLd();
    expect(names(out)).toEqual(['س قديم', 'س سعودي', 'س مصري']);
  });
});
