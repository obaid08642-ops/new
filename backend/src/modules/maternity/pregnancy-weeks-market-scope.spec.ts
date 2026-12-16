import 'reflect-metadata';
import { Model } from 'mongoose';
import { Article } from '../../schemas/article.schema';
import { PregnancyWeek } from '../../schemas/pregnancy-week.schema';
import { PregnancyWeeksService } from './pregnancy-weeks.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Maternity "Read this week" market isolation: articles are market-stamped
 * content (unstamped = launch legacy); an Egypt reader must never get launch
 * articles, and launch/no-context reads keep today's behaviour.
 */
const chain = <T>(value: T) => {
  const q = { sort: jest.fn(() => q), limit: jest.fn(() => q), lean: jest.fn(async () => value) };
  return q;
};

/** Honour the stamped-market clause applyStampedMarketFilter merges into $and. */
function matchesMarket(article: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  const and = (filter.$and as Array<Record<string, unknown>> | undefined) ?? [];
  for (const clause of and) {
    if (typeof clause.market_id === 'string') {
      if (article.market_id !== clause.market_id) return false;
    } else if (Array.isArray(clause.$or)) {
      const ok = (clause.$or as Array<Record<string, unknown>>).some((c) =>
        c.market_id === article.market_id
        || (c.market_id && typeof c.market_id === 'object' && (c.market_id as any).$exists === false && article.market_id === undefined)
        || (c.market_id === null && article.market_id == null));
      if (!ok) return false;
    }
  }
  return true;
}

const WEEK_12 = { id: 'w12', week: 12, size_ar: 'lime', size_en: 'lime', development_ar: 'text', development_en: '', image_url: null, published: true, updatedAt: new Date('2026-10-01T00:00:00Z') };
const ARTICLES = [
  { id: 'a1', slug: 'launch-legacy', title_ar: 'legacy', status: 'PUBLISHED', pregnancy_week: 12 },
  { id: 'a2', slug: 'saudi', title_ar: 'sa', status: 'PUBLISHED', pregnancy_week: 12, market_id: 'SA' },
  { id: 'a3', slug: 'egypt', title_ar: 'eg', status: 'PUBLISHED', pregnancy_week: 12, market_id: 'EG' },
  { id: 'a4', slug: 'egypt-draft', title_ar: 'eg draft', status: 'DRAFT', pregnancy_week: 12, market_id: 'EG' },
];

function makeService() {
  const weekModel = { findOne: jest.fn(() => chain(WEEK_12)) };
  const articleModel = {
    find: jest.fn((filter: Record<string, unknown>) => chain(ARTICLES.filter((a) =>
      a.pregnancy_week === (filter.pregnancy_week as { $eq: number }).$eq
      && a.status === filter.status
      && matchesMarket(a as Record<string, unknown>, filter)))),
  };
  return new PregnancyWeeksService(weekModel as unknown as Model<PregnancyWeek>, articleModel as unknown as Model<Article>);
}
const inMarket = <T>(market: string, fn: () => Promise<T>) => runWithMarketContext({ market_id: market } as any, fn);

describe('maternity read-this-week market scope', () => {
  it('EG reader gets only Egypt articles, never launch/legacy ones', async () => {
    const content = await inMarket('EG', () => makeService().contentFor(12));
    expect(content.read_this_week.map((a) => a.slug)).toEqual(['egypt']);
    expect(content.week_content?.week).toBe(12);
  });

  it('SA reader gets launch + unstamped legacy, never Egypt articles', async () => {
    const content = await inMarket('SA', () => makeService().contentFor(12));
    expect(content.read_this_week.map((a) => a.slug).sort()).toEqual(['launch-legacy', 'saudi']);
  });

  it('no request context keeps launch behaviour', async () => {
    const content = await makeService().contentFor(12);
    expect(content.read_this_week.map((a) => a.slug).sort()).toEqual(['launch-legacy', 'saudi']);
  });

  it('null week still answers empty in any market', async () => {
    await expect(inMarket('EG', () => makeService().contentFor(null))).resolves.toEqual({ week: null, week_content: null, read_this_week: [] });
  });
});
