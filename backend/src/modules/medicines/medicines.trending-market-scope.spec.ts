import { MedicinesService } from './medicines.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Trending searches market scope: `search_queries` rows written before this
 * slice carry no market_id (unstamped = launch SA legacy). New searches are
 * stamped with the request market, SA trending keeps unstamped + SA-stamped
 * terms, a non-launch market matches only its own stamped terms, the cache
 * keys by market, and no request context keeps the legacy global read.
 */
const ctx = (market_id: string) => ({ market_id } as any);

function matches(row: any, filter: any): boolean {
  return Object.entries(filter ?? {}).every(([key, cond]: [string, any]) => {
    if (key === '$and') return cond.every((c: any) => matches(row, c));
    if (key === '$or') return cond.some((c: any) => matches(row, c));
    const value = row[key];
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('$ne' in cond) return value !== cond.$ne;
      if ('$exists' in cond) return (key in row) === cond.$exists;
      if ('$gte' in cond) return value >= cond.$gte;
      if ('$type' in cond) return typeof value === cond.$type;
    }
    return value === cond;
  });
}

const QUERIES = [
  { term_lc: 'legacy term', createdAt: new Date() },
  { term_lc: 'sa term', createdAt: new Date(), market_id: 'SA' },
  { term_lc: 'eg term', createdAt: new Date(), market_id: 'EG' },
];

function build() {
  const redisStore = new Map<string, any>();
  const inserted: any[] = [];
  const conn: any = {
    collection: (name: string) => ({
      aggregate: (pipeline: any[]) => ({
        toArray: async () => {
          const match = pipeline.find((s) => s.$match)?.$match ?? {};
          return QUERIES.filter((r) => matches(r, match)).map((r) => ({ term: r.term_lc, searches: 9 }));
        },
      }),
      insertOne: async (doc: any) => { inserted.push(doc); },
      findOne: async () => null,
    }),
  };
  const svc: any = Object.assign(Object.create(MedicinesService.prototype), {
    conn,
    redis: {
      getJson: async (k: string) => redisStore.get(k) ?? null,
      setJson: async (k: string, v: any) => { redisStore.set(k, v); },
    },
  });
  return { svc: svc as MedicinesService, redisStore, inserted };
}
const terms = (rows: any[]) => rows.map((r) => r.term);

describe('trending searches market scope', () => {
  it('EG trending shows only EG-stamped terms, never launch legacy', async () => {
    const { svc } = build();
    const out = await runWithMarketContext(ctx('EG'), () => svc.trendingSearches(10));
    expect(terms(out)).toEqual(['eg term']);
  });

  it('SA trending keeps unstamped legacy + SA-stamped, excludes EG', async () => {
    const { svc } = build();
    const out = await runWithMarketContext(ctx('SA'), () => svc.trendingSearches(10));
    expect(terms(out)).toEqual(['legacy term', 'sa term']);
  });

  it('cache keys by market: EG answer is never served to SA', async () => {
    const { svc, redisStore } = build();
    await runWithMarketContext(ctx('EG'), () => svc.trendingSearches(10));
    const sa = await runWithMarketContext(ctx('SA'), () => svc.trendingSearches(10));
    expect(terms(sa)).toEqual(['legacy term', 'sa term']);
    expect([...redisStore.keys()].some((k) => k.includes('EG'))).toBe(true);
    expect([...redisStore.keys()].some((k) => k.includes('SA'))).toBe(true);
  });

  it('no request context keeps the legacy global read', async () => {
    const { svc } = build();
    const out = await svc.trendingSearches(10);
    expect(terms(out)).toEqual(['legacy term', 'sa term', 'eg term']);
  });

  it('trackSearch stamps the request market on the stored query', async () => {
    const { svc, inserted } = build();
    await runWithMarketContext(ctx('EG'), async () => { (svc as any).trackSearch('Panadol', 3); });
    await new Promise((r) => setTimeout(r, 20));
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ term_lc: 'panadol', market_id: 'EG' });
  });
});
