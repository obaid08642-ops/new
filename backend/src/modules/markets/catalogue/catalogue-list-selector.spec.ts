import { LabsService } from '../../labs/labs.service';
import { HomeCareCompatController } from '../../home-care/home-care-compat.module';
import { AiCommerceService } from '../../ai-commerce/ai-commerce.service';
import { CatalogPublicationService } from '../../events/catalog-publication.service';

/**
 * Endpoint-level negative controls for the ?market= catalogue selector:
 * draft/unknown market => empty (never Saudi rows); served EG => EG rows
 * only; SA/absent => today's Saudi rows (correct-market rows never hidden).
 * A tiny in-memory matcher evaluates the exact filters the endpoints build.
 */
function matchValue(actual: any, cond: any): boolean {
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    if ('$in' in cond) return cond.$in.map(String).includes(String(actual));
    if ('$ne' in cond) return String(actual) !== String(cond.$ne);
    if ('$exists' in cond) return (actual !== undefined) === cond.$exists;
    if ('$eq' in cond) return String(actual) === String(cond.$eq);
    if ('$lte' in cond) return new Date(actual).getTime() <= new Date(cond.$lte).getTime();
    if ('$type' in cond) return typeof actual === cond.$type;
  }
  return String(actual) === String(cond);
}
function matches(row: any, filter: any): boolean {
  return Object.entries(filter ?? {}).every(([k, v]: [string, any]) => {
    if (k === '$and') return v.every((c: any) => matches(row, c));
    if (k === '$or') return v.some((c: any) => matches(row, c));
    return matchValue(row?.[k], v);
  });
}
const cursor = (rows: any[]) => {
  const c: any = { toArray: async () => rows, lean: async () => rows };
  c.sort = () => c; c.limit = () => c; c.skip = () => c;
  return c;
};

function fakeDb(collections: Record<string, any[]>) {
  return {
    collection: (name: string) => ({
      findOne: async (f: any) => (collections[name] ?? []).find((r) => matches(r, f)) ?? null,
      find: (f: any) => cursor((collections[name] ?? []).filter((r) => matches(r, f))),
      updateOne: async (f: any, u: any) => {
        const rows = collections[name] ?? (collections[name] = []);
        const i = rows.findIndex((r) => matches(r, f));
        const doc = { ...(i >= 0 ? rows[i] : {}), ...(u.$setOnInsert ?? {}), ...(u.$set ?? {}) };
        if (i >= 0) rows[i] = doc; else rows.push(doc);
        return { modifiedCount: 1 };
      },
    }),
  } as any;
}

const MARKETS_DRAFT = [{ id: 'SA', status: 'live' }, { id: 'EG', status: 'draft' }];
const MARKETS_LIVE = [{ id: 'SA', status: 'live' }, { id: 'EG', status: 'live' }];
const REGS = [
  { kind: 'lab_test', concept_id: 'lab-eg', market_id: 'EG', status: 'active', effective_from: new Date(0) },
  { kind: 'nursing_service', concept_id: 'nurse-eg', market_id: 'EG', status: 'active', effective_from: new Date(0) },
];
const LAB_ROWS = [
  { id: 'lab-sa', active: true, public_eligibility: true, medical_review_status: 'approved', category: 'blood' },
  { id: 'lab-eg', active: true, public_eligibility: true, medical_review_status: 'approved', category: 'blood' },
];
const NURSE_ROWS = [
  { id: 'nurse-sa', active: true, public_eligibility: true, medical_review_status: 'approved' },
  { id: 'nurse-eg', active: true, public_eligibility: true, medical_review_status: 'approved' },
];
const PROFILES = [
  { account_id: 'p-sa', type: 'lab', status: 'active', public_eligibility: true, medical_review_status: 'approved', test_categories: ['lab-sa', 'lab-eg'], market_id: 'SA' },
  { account_id: 'p-eg', type: 'lab', status: 'active', public_eligibility: true, medical_review_status: 'approved', test_categories: ['lab-eg'], market_id: 'EG' },
  { account_id: 'd-sa', type: 'doctor', status: 'active', public_eligibility: true, medical_review_status: 'approved', slug: 'dr-sa', price_clinic: 100, market_id: 'SA' },
  { account_id: 'd-eg', type: 'doctor', status: 'active', public_eligibility: true, medical_review_status: 'approved', slug: 'dr-eg', price_clinic: 500, market_id: 'EG' },
  { account_id: 'd-legacy', type: 'doctor', status: 'active', public_eligibility: true, medical_review_status: 'approved', slug: 'dr-legacy', price_clinic: 80 },
];

function labsService(markets: any[]) {
  const db = fakeDb({ markets, catalogue_registrations: REGS, provider_profiles: PROFILES, provider_service_offers: [] });
  const svcModel: any = { db, find: (f: any) => cursor(LAB_ROWS.filter((r) => matches(r, f))) };
  const regs = { offeredConceptIds: async (kind: string, m: string) => REGS.filter((r) => r.kind === kind && r.market_id === m).map((r) => r.concept_id) };
  const profiles: any = { find: (f: any) => cursor(PROFILES.filter((r) => matches(r, f))) };
  return new LabsService(svcModel, {} as any, {} as any, profiles, {} as any, {} as any, {} as any, {} as any,
    undefined, undefined, undefined, undefined, undefined, regs as any);
}

describe('GET /labs/services?market= (selector negative controls)', () => {
  it('draft EG closes empty; unknown closes empty — Saudi rows never answer', async () => {
    const svc = labsService(MARKETS_DRAFT);
    expect(await svc.list({ market: 'EG' })).toEqual([]);
    expect(await svc.list({ market: 'XX' })).toEqual([]);
    expect(await svc.list({ market: 'EG', page: 1, limit: 10 })).toMatchObject({ data: [], total: 0 });
  });

  it('served EG lists EG-registered tests only, offers counted from EG providers only', async () => {
    const rows: any[] = await labsService(MARKETS_LIVE).list({ market: 'EG' }) as any[];
    expect(rows.map((r) => r.id)).toEqual(['lab-eg']);
    expect(rows[0].providers_count).toBe(1); // p-eg only, not the SA lab
  });

  it('SA selector with no SA registrations keeps the legacy catalogue (nothing hidden)', async () => {
    const rows: any[] = await labsService(MARKETS_LIVE).list({ market: 'SA' }) as any[];
    expect(rows.map((r) => r.id).sort()).toEqual(['lab-eg', 'lab-sa']);
  });
});

describe('GET /home-care/services?market= (was unscoped)', () => {
  function compat(markets: any[]) {
    const db = fakeDb({ markets, catalogue_registrations: REGS, provider_profiles: [], provider_service_offers: [] });
    const services: any = { db, find: (f: any) => cursor(NURSE_ROWS.filter((r) => matches(r, f))) };
    return new HomeCareCompatController({} as any, services, {} as any, {} as any, undefined, undefined, undefined);
  }

  it('draft EG closes empty', async () => {
    expect(await compat(MARKETS_DRAFT).servicesList({ market: 'EG' })).toEqual([]);
  });

  it('served EG lists EG-registered nursing services only', async () => {
    const rows: any[] = await compat(MARKETS_LIVE).servicesList({ market: 'EG' });
    expect(rows.map((r) => r.id)).toEqual(['nurse-eg']);
  });

  it('no selector, no context: legacy catalogue unchanged', async () => {
    const rows: any[] = await compat(MARKETS_LIVE).servicesList({});
    expect(rows.map((r) => r.id).sort()).toEqual(['nurse-eg', 'nurse-sa']);
  });
});

describe('GET /public/ai-catalog/services?market= (was unscoped)', () => {
  const svc = (markets: any[]) => new AiCommerceService(fakeDb({ markets, provider_profiles: PROFILES, facilities: [] }));

  it('draft EG closes empty', async () => {
    const feed = await svc(MARKETS_DRAFT).getServiceFeed({ market: 'EG' });
    expect(feed).toMatchObject({ total_items: 0, items: [] });
  });

  it('served EG: EG doctors only, no SAR relabel, no Saudi-origin url', async () => {
    const feed = await svc(MARKETS_LIVE).getServiceFeed({ market: 'EG' });
    expect(feed.items.map((i: any) => i.slug)).toEqual(['dr-eg']);
    expect(feed.items[0].price_sar).toBeUndefined();
    expect(feed.items[0].priceRange).toBeUndefined();
    expect(feed.items[0].url).toBeUndefined();
  });

  it('SA: stamped SA + unstamped legacy doctors, SAR price and SA url kept', async () => {
    const feed = await svc(MARKETS_LIVE).getServiceFeed({ market: 'SA' });
    expect(feed.items.map((i: any) => i.slug).sort()).toEqual(['dr-legacy', 'dr-sa']);
    const sa = feed.items.find((i: any) => i.slug === 'dr-sa');
    expect(sa.priceRange).toBe('100 SAR');
    expect(sa.url).toContain('https://nabd.plus/');
  });
});

describe('public_catalog_projections market stamp (governed writer)', () => {
  it('concept registered only in EG stamps EG; stamped provider stamps its market', async () => {
    const collections: Record<string, any[]> = {
      catalogue_registrations: REGS,
      lab_services: [{ id: 'lab-eg', active: true, public_eligibility: true, medical_review_status: 'approved', indexing_eligibility: true }],
      provider_profiles: [{ id: 'd-eg', status: 'active', public_eligibility: true, medical_review_status: 'approved', indexing_eligibility: true, market_id: 'EG' }],
      public_catalog_projections: [],
    };
    // CATALOG_COLLECTIONS.lab_services is the real collection name; mirror the row there too.
    const { CATALOG_COLLECTIONS } = require('../../catalogs/catalog-collections');
    collections[CATALOG_COLLECTIONS.lab_services] = collections.lab_services;
    const svc = new CatalogPublicationService(fakeDb(collections), { del: async () => 1 } as any, { emit: async () => undefined } as any);
    const lab = await svc.refresh({ entityType: 'lab_service', entityId: 'lab-eg', actorId: 'a', reason: 'r', idempotencyKey: 'k1' });
    expect(lab).toMatchObject({ market_id: 'EG', market_ids: ['EG'] });
    const doc = await svc.refresh({ entityType: 'provider', entityId: 'd-eg', actorId: 'a', reason: 'r', idempotencyKey: 'k2' });
    expect(doc).toMatchObject({ market_id: 'EG', market_ids: ['EG'] });
    expect(collections.public_catalog_projections).toHaveLength(2);
  });
});
