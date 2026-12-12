import { SeoSearchService } from './seo-search.module';

/**
 * j_web_public_cache root cause: admin approval registers the medicine in the
 * approving market, but public search scopes by the 60 s cached offered-id
 * set, so an immediate search for the just-published item answered total 0.
 * catalog.publication.projected (emitted by the same approval) must drop the
 * cache. Negative control included: without the event the stale set still
 * hides the item (that is the defect), and a non-medicine event does not
 * clear it.
 */
type Row = Record<string, any>;

function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([k, v]) => {
    if (k === '$or') return (v as Row[]).some((f) => matches(row, f));
    if (k === '$and') return (v as Row[]).every((f) => matches(row, f));
    const val = k.split('.').reduce<any>((o, p) => o?.[p], row);
    if (v !== null && typeof v === 'object' && !(v instanceof Date) && !(v instanceof RegExp)) {
      const o = v as Row;
      if ('$ne' in o && val === o.$ne) return false;
      if ('$in' in o && !(o.$in as unknown[]).includes(val)) return false;
      if ('$lte' in o && !(val instanceof Date && val.getTime() <= (o.$lte as Date).getTime())) return false;
      return true;
    }
    if (v instanceof RegExp) return typeof val === 'string' && v.test(val);
    return val === v;
  });
}

describe('offered-id cache invalidation on medicine publication', () => {
  it('just-approved medicine is searchable after the projected event, hidden before it', async () => {
    const registrations: Row[] = [];
    const medicines: Row[] = [{
      id: 'cacheol-1', slug: 'cacheol-1', name_ar: 'كاشول', name_en: 'Cacheol abc123',
      public_eligibility: true, medical_review_status: 'approved', indexing_eligibility: true,
      price: 9, translations: { ar: { slug: 'cacheol-1' } },
    }];
    const data: Record<string, Row[]> = { catalogue_registrations: registrations, medicines };
    const conn = {
      collection: (name: string) => ({
        find: (filter: Row = {}) => {
          let out = (data[name] ?? []).filter((r) => matches(r, filter));
          const chain: any = {
            sort: () => chain,
            skip: (n: number) => { out = out.slice(n); return chain; },
            limit: (n: number) => { out = out.slice(0, n); return chain; },
            toArray: async () => out,
          };
          return chain;
        },
        findOne: async (filter: Row = {}) => (data[name] ?? []).find((r) => matches(r, filter)) ?? null,
        countDocuments: async (filter: Row = {}) => (data[name] ?? []).filter((r) => matches(r, filter)).length,
      }),
    } as any;
    const svc = new SeoSearchService(conn);

    // Prime the offered-id cache while the item is unregistered.
    expect((await svc.publicProductSearch('Cacheol abc123', 'ar', 20, 1)).total).toBe(0);
    // Approval registers it in SA.
    registrations.push({ kind: 'medicine', concept_id: 'cacheol-1', market_id: 'SA', status: 'active', effective_from: new Date(0) });
    // Negative control: the stale cache still hides it (the reported defect),
    // and an unrelated entity event does not clear the medicine scope.
    expect((await svc.publicProductSearch('Cacheol abc123', 'ar', 20, 1)).total).toBe(0);
    svc.onCatalogProjected({ entity_type: 'provider' });
    expect((await svc.publicProductSearch('Cacheol abc123', 'ar', 20, 1)).total).toBe(0);
    // The approval's own event drops the cache: the item resolves at once.
    svc.onCatalogProjected({ entity_type: 'medicine' });
    const found: any = await svc.publicProductSearch('Cacheol abc123', 'ar', 20, 1);
    expect(found.total).toBe(1);
    expect(found.items[0].slug).toBeTruthy();
  });
});
