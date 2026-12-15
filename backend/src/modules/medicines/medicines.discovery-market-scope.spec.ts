import { MedicinesService } from './medicines.service';
import { MedicinesController, PublicMedicinesController } from './medicines.controller';
import { PUBLIC_CACHE_KEY } from '../../common/public-cache.decorator';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Market scope of the public medicine DISCOVERY family (autocomplete, barcode, compare, hot,
 * categories, filters, catalog fragment, did-you-mean, scan candidates, recently-viewed): the
 * list reads (M-02) and the detail family scope to what the request's market offers, so discovery
 * must too — and its caches must key by market, or one market is served the other's cached answer.
 * The fakes really apply the filters and really cache by key, so these are behaviour tests.
 */
const ROWS = [
  { id: 'm-sa', name_en: 'Panadol SA', name_ar: 'بنادول', active_ingredient: 'paracetamol', barcode: '111', category: 'pain', sub_category: null, manufacturer: 'SaudiCo', form: 'tablet', price: 10, requires_prescription: false, usage_count: 90, indexing_eligibility: true, is_deleted: false, public_eligibility: true, medical_review_status: 'approved' },
  { id: 'm-eg', name_en: 'Panadol EG', name_ar: 'بنادول', active_ingredient: 'paracetamol', barcode: '222', category: 'pain-eg', sub_category: null, manufacturer: 'EgyptCo', form: 'capsule', price: 20, requires_prescription: false, usage_count: 80, indexing_eligibility: true, is_deleted: false, public_eligibility: true, medical_review_status: 'approved' },
];
const OFFERED: Record<string, string[]> = { SA: ['m-sa'], EG: ['m-eg'] };

function matches(row: any, filter: any): boolean {
  for (const [key, clause] of Object.entries(filter ?? {})) {
    if (key === '$and') { if (!(clause as any[]).every((c) => matches(row, c))) return false; continue; }
    if (key === '$or') { if (!(clause as any[]).some((c) => matches(row, c))) return false; continue; }
    const cell = row[key];
    if (clause instanceof RegExp) { if (!clause.test(String(cell ?? ''))) return false; continue; }
    if (clause && typeof clause === 'object') {
      const c = clause as any;
      if (Array.isArray(c.$in) && !c.$in.map(String).includes(String(cell))) return false;
      if (c.$ne !== undefined && cell === c.$ne) return false;
      if (c.$gt !== undefined && !(cell > c.$gt)) return false;
      if (c.$regex !== undefined && !new RegExp(c.$regex, c.$options ?? '').test(String(cell ?? ''))) return false;
      continue;
    }
    if (cell !== clause) return false;
  }
  return true;
}

class FakeQuery {
  constructor(private rows: any[]) {}
  sort() { return this; }
  maxTimeMS() { return this; }
  limit(n: number) { this.rows = this.rows.slice(0, n); return this; }
  lean() { return Promise.resolve(this.rows); }
  then(onF: any, onR: any) { return Promise.resolve(this.rows).then(onF, onR); }
}

function build(offered: Record<string, string[]> = OFFERED) {
  const redisStore = new Map<string, any>();
  const hotStore = new Map<string, any>();
  const model: any = {
    db: { models: {} },
    find: (filter: any) => new FakeQuery(ROWS.filter((r) => matches(r, filter))),
    findOne: (filter: any) => ({ lean: async () => ROWS.find((r) => matches(r, filter)) ?? null }),
    distinct: async (field: string, filter: any) => [...new Set(ROWS.filter((r) => matches(r, filter)).map((r: any) => r[field]))],
    aggregate: async (pipeline: any[]) => {
      const match = pipeline.find((s) => s.$match)?.$match ?? {};
      return ROWS.filter((r) => matches(r, match)).map((r) => ({ _id: { cat: r.category, sub: r.sub_category }, count: 1 }));
    },
  };
  const conn: any = {
    collection: (name: string) => name === 'product_views'
      ? { aggregate: () => ({ toArray: async () => ROWS.map((r) => ({ _id: r.id, last_viewed: new Date(), views: 1 })) }) }
      : { createIndex: async () => null, aggregate: () => ({ toArray: async () => [{ _id: 'panadol sa', n: 50 }] }), insertOne: () => Promise.resolve() },
  };
  const svc: any = Object.assign(Object.create(MedicinesService.prototype), {
    model, conn,
    catalogueRegs: { offeredConceptIds: jest.fn(async (_k: string, m: string) => offered[m] ?? []) },
    redis: {
      getJson: async (k: string) => redisStore.get(k) ?? null,
      setJson: async (k: string, v: any) => { redisStore.set(k, v); },
    },
    hotCache: {
      get: async (k: string, _o: any, buildFn: () => Promise<any>) => {
        if (!hotStore.has(k)) hotStore.set(k, await buildFn());
        return hotStore.get(k);
      },
    },
  });
  return { svc: svc as MedicinesService, redisStore, hotStore };
}

const ctx = (market_id: string) => ({ market_id } as any);
const ids = (rows: any[]) => rows.map((r) => r.id);

describe('public medicine discovery market scope', () => {
  it('autocomplete: each market sees only its own suggestions, cached under its own key', async () => {
    const { svc, redisStore } = build();
    const eg = await runWithMarketContext(ctx('EG'), () => svc.autocomplete('panadol'));
    const sa = await runWithMarketContext(ctx('SA'), () => svc.autocomplete('panadol'));
    expect(ids(eg)).toEqual(['m-eg']);
    expect(ids(sa)).toEqual(['m-sa']);
    expect([...redisStore.keys()].sort()).toEqual([
      'med:autocomplete:governed-v1:panadol:EG',
      'med:autocomplete:governed-v1:panadol:SA',
    ]);
  });

  it('barcode: another market\'s barcode answers not-found, its own answers', async () => {
    const { svc } = build();
    await runWithMarketContext(ctx('EG'), async () => {
      await expect(svc.byBarcode('111')).resolves.toMatchObject({ found: false });
      await expect(svc.byBarcode('222')).resolves.toMatchObject({ found: true, medicine: { id: 'm-eg' } });
    });
  });

  it('compare: rows are intersected with what the market offers', async () => {
    const { svc } = build();
    const rows = await runWithMarketContext(ctx('EG'), () => svc.compare(['m-sa', 'm-eg']));
    expect(ids(rows)).toEqual(['m-eg']);
  });

  it('hot/categories/filters: scoped rows, market cache keys', async () => {
    const { svc, hotStore } = build();
    const egHot = await runWithMarketContext(ctx('EG'), () => svc.hot());
    const saHot = await runWithMarketContext(ctx('SA'), () => svc.hot());
    expect(ids(egHot)).toEqual(['m-eg']);
    expect(ids(saHot)).toEqual(['m-sa']);
    const egCats = await runWithMarketContext(ctx('EG'), () => svc.categories());
    expect(egCats).toEqual([{ slug: 'pain-eg', count: 1, sub_categories: [] }]);
    const egFilters: any = await runWithMarketContext(ctx('EG'), () => svc.filters());
    expect(egFilters.categories).toEqual(['pain-eg']);
    expect(egFilters.brands).toEqual(['EgyptCo']);
    expect(egFilters.forms).toEqual(['capsule']);
    expect([...hotStore.keys()].sort()).toEqual([
      'med:categories-governed-v1:EG',
      'med:filters-governed-v1:EG',
      'med:hot:governed-v2:EG',
      'med:hot:governed-v2:SA',
    ]);
  });

  it('fragment/scan/recently-viewed: only the market\'s medicines', async () => {
    const { svc } = build();
    const frag = await runWithMarketContext(ctx('EG'), () => svc.publicCatalogFragment('en', 'pain-eg'));
    expect(ids(frag)).toEqual(['m-eg']);
    const fragSaCat = await runWithMarketContext(ctx('EG'), () => svc.publicCatalogFragment('en', 'pain'));
    expect(fragSaCat).toEqual([]);
    const scan = await runWithMarketContext(ctx('EG'), () => svc.publicScanCandidates('panadol'));
    expect(ids(scan)).toEqual(['m-eg']);
    const recent = await runWithMarketContext(ctx('EG'), () => svc.recentlyViewed('u1'));
    expect(ids(recent)).toEqual(['m-eg']);
  });

  it('did-you-mean: a scoped surface suggests only from names it offers, never past global search terms', async () => {
    const { svc } = build();
    const out: any = await runWithMarketContext(ctx('EG'), () => svc.didYouMean('panadol sg'));
    expect(out.suggestion).toBe('Panadol EG');
  });

  it('Egypt with no registrations yet offers nothing: discovery answers empty, never the launch catalogue', async () => {
    const { svc } = build({ SA: OFFERED.SA, EG: [] });
    await runWithMarketContext(ctx('EG'), async () => {
      await expect(svc.autocomplete('panadol')).resolves.toEqual([]);
      await expect(svc.compare(['m-sa'])).resolves.toEqual([]);
      await expect(svc.hot()).resolves.toEqual([]);
      await expect(svc.categories()).resolves.toEqual([]);
      const f: any = await svc.filters();
      expect(f.categories).toEqual([]); expect(f.brands).toEqual([]); expect(f.forms).toEqual([]);
      await expect(svc.byBarcode('111')).resolves.toMatchObject({ found: false });
    });
  });

  it('launch market with no registrations configured + no context keep today\'s global discovery', async () => {
    const { svc } = build({ SA: [], EG: OFFERED.EG });
    const sa = await runWithMarketContext(ctx('SA'), () => svc.autocomplete('panadol'));
    expect(ids(sa).sort()).toEqual(['m-eg', 'm-sa']);
    const rows = await svc.compare(['m-sa', 'm-eg']);
    expect(ids(rows).sort()).toEqual(['m-eg', 'm-sa']);
  });

  it('cached discovery routes vary by market at the shared-cache layer', () => {
    for (const name of ['autocomplete', 'categoriesList', 'filters', 'hot'] as const) {
      const meta = Reflect.getMetadata(PUBLIC_CACHE_KEY, (MedicinesController.prototype as any)[name]);
      expect(meta).toMatchObject({ varyMarket: true });
    }
    const meta = Reflect.getMetadata(PUBLIC_CACHE_KEY, PublicMedicinesController.prototype.list);
    expect(meta).toMatchObject({ varyMarket: true });
  });
});
