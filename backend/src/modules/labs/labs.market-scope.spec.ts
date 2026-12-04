import { LabsService } from './labs.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * M-02 cross-market fixture (the fix programme's acceptance shape): registrations decide what a market
 * offers — t1/t2 are offered in SA, t3 in BH, t4 nowhere. A list read inside an SA request must never
 * return a BH row, a BH read never an SA row, and a read with no registrations wired (or no request
 * context) keeps the pre-M-02 global behaviour exactly.
 */
const services = [
  { id: 't1', name_ar: 'أ', category: 'blood', price: 30, popularity: 5 },
  { id: 't2', name_ar: 'ب', category: 'blood', price: 10, popularity: 9 },
  { id: 't3', name_ar: 'ج', category: 'hormones', price: 20, popularity: 1 },
  { id: 't4', name_ar: 'د', category: 'hormones', price: 40, popularity: 7 },
];

function make(regs?: unknown) {
  const queries: any[] = [];
  const svcModel: any = {
    // the offers the list adds (providers_count, from_price...) read the provider collections: none here
    db: { collection: () => ({ find: () => ({ toArray: async () => [] }) }) },
    find: jest.fn((q: any) => {
      queries.push(q);
      // honour ONLY the id restriction (the market scope / a search match set); like labs.catalogue.spec,
      // every other clause of the governed filter is the fake's business to ignore
      const rows = q?.id?.$in ? services.filter((s) => q.id.$in.includes(s.id)) : [...services];
      const chain: any = {
        sort: () => chain,
        limit: () => chain,
        lean: () => Promise.resolve(rows),
        then: (res: any, rej: any) => Promise.resolve(rows).then(res, rej),
      };
      return chain;
    }),
  };
  const providerProfiles: any = { find: jest.fn(() => ({ lean: () => Promise.resolve([]) })) };
  const svc = new (LabsService as any)(
    svcModel, {}, {}, providerProfiles, {}, {}, {}, {},
    undefined, undefined, undefined, undefined, undefined, regs,
  );
  return { svc, queries };
}

const regs = {
  offeredConceptIds: jest.fn(async (_kind: string, market: string) =>
    market === 'SA' ? ['t1', 't2'] : market === 'BH' ? ['t3'] : []),
};
const inMarket = (market_id: string, fn: () => Promise<any>) =>
  runWithMarketContext({ market_id } as any, fn);

describe('LabsService.list market scope (M-02)', () => {
  it('an SA-scoped list returns only SA-offered tests — never a BH row', async () => {
    const { svc, queries } = make(regs);
    const out = await inMarket('SA', () => svc.list({}));
    expect(out.map((s: any) => s.id).sort()).toEqual(['t1', 't2']);
    expect(queries[0].id).toEqual({ $in: ['t1', 't2'] });
  });

  it('a BH-scoped list returns only the BH-offered test', async () => {
    const { svc } = make(regs);
    const out = await inMarket('BH', () => svc.list({}));
    expect(out.map((s: any) => s.id)).toEqual(['t3']);
  });

  it('a scoped page total counts only the market\'s rows', async () => {
    const { svc } = make(regs);
    const out = await inMarket('SA', () => svc.list({ page: 1, limit: 30 }));
    expect(out.total).toBe(2);
    expect(out.data.map((s: any) => s.id).sort()).toEqual(['t1', 't2']);
  });

  it('no registrations wired: the global catalogue, exactly as before', async () => {
    const { svc, queries } = make(undefined);
    const out = await inMarket('SA', () => svc.list({}));
    expect(out.map((s: any) => s.id).sort()).toEqual(['t1', 't2', 't3', 't4']);
    expect(queries[0].id).toBeUndefined();
  });

  it('registrations wired but no request context (internal read): unscoped', async () => {
    const { svc, queries } = make(regs);
    const out = await svc.list({});
    expect(out.map((s: any) => s.id).sort()).toEqual(['t1', 't2', 't3', 't4']);
    expect(queries[0].id).toBeUndefined();
  });
});
