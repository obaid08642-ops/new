import { NotFoundException } from '@nestjs/common';
import { SeoSearchService } from './seo-search.module';

/**
 * The named sitemap/llms residual was already closed by EG-9 (#3031); the
 * same-class readers left unscoped were the public product catalogue ones:
 * variants, equivalents and category items read the whole medicines
 * collection, so an EG-only concept resolved on the SA surface (and SA rows
 * would answer an EG request). They now scope through the same feed gate +
 * offered-registration set as search / by-slug / by-sku / category tree.
 */
type Row = Record<string, any>;

function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return (cond as Row[]).some((c) => matches(row, c));
    if (key === '$and') return (cond as Row[]).every((c) => matches(row, c));
    const val = key.split('.').reduce<any>((acc, part) => acc?.[part], row);
    if (cond !== null && typeof cond === 'object' && !(cond instanceof RegExp)) {
      return Object.entries(cond).every(([op, arg]: [string, any]) => {
        if (op === '$in') return arg.includes(val);
        if (op === '$nin') return !arg.includes(val);
        if (op === '$ne') return val !== arg;
        if (op === '$gt') return typeof val === 'number' && val > arg;
        if (op === '$gte') return (typeof val === 'number' || val instanceof Date) && val >= arg;
        if (op === '$lte') return (typeof val === 'number' || val instanceof Date) && val <= arg;
        if (op === '$regex') return typeof val === 'string' && new RegExp(arg, cond.$options).test(val);
        if (op === '$options') return true;
        return false;
      });
    }
    return val === cond;
  });
}

function chain(rows: Row[]) {
  const c: any = {
    sort: () => c,
    skip: () => c,
    limit: (n: number) => { c._limit = n; return c; },
    maxTimeMS: () => c,
    toArray: async () => rows.slice(0, c._limit ?? rows.length),
  };
  return c;
}

const PUB = { public_eligibility: true, medical_review_status: 'approved' };
const med = (id: string, extra: Row = {}): Row => ({
  id, slug: id, sku: 1, name_ar: `دواء ${id}`, name_en: `Med ${id}`, price: 10,
  category: 'Medicine', sub_category: 'Pain', active_ingredient: 'Paracetamol',
  strength: '500 mg', form: 'Tablets', usage_count: 1, ...PUB, ...extra,
});
const reg = (concept_id: string, market_id: string): Row => ({
  kind: 'medicine', concept_id, market_id, status: 'active', effective_from: new Date(0),
});

function serviceWith(medicines: Row[], registrations: Row[], markets: Row[] = [{ id: 'EG', status: 'live' }]) {
  const cols: Record<string, Row[]> = { medicines, catalogue_registrations: registrations, markets };
  const collection = (name: string) => ({
    findOne: async (q: Row) => cols[name].find((r) => matches(r, q)) ?? null,
    find: (q: Row) => chain(cols[name].filter((r) => matches(r, q))),
    countDocuments: async (q: Row) => cols[name].filter((r) => matches(r, q)).length,
    aggregate: () => ({ toArray: async () => [] }),
    distinct: async () => [],
  });
  return new SeoSearchService({ collection } as never);
}

describe('public catalogue readers are market-scoped', () => {
  const variant = { kind: 'colour_power', colour: 'hazel', power: -1, position: 0 };
  const rows = [
    med('sa1', { variant_group: 'vg', variant }),
    med('eg1', { variant_group: 'vg', variant: { ...variant, position: 1 } }),
    med('sa2', { strength: '500 mg' }),
    med('eg2', { strength: '500 mg' }),
  ];
  const regs = [reg('sa1', 'SA'), reg('sa2', 'SA'), reg('eg1', 'EG'), reg('eg2', 'EG')];

  it('variants: an EG-only anchor is not found on SA, and EG sees only its own variants', async () => {
    const svc = serviceWith(rows, regs);
    await expect(svc.publicProductVariants('en', 'eg1')).rejects.toBeInstanceOf(NotFoundException);
    expect((await svc.publicProductVariants('en', 'sa1')).variants.map((v) => v.id)).toEqual(['sa1']);
    expect((await svc.publicProductVariants('en', 'eg1', 'EG')).variants.map((v) => v.id)).toEqual(['eg1']);
  });

  it('equivalents: candidates never cross markets, in either direction', async () => {
    const svc = serviceWith(rows, regs);
    expect((await svc.publicProductEquivalents('en', 'sa1')).equivalents.map((e: any) => e.id)).toEqual(['sa2']);
    expect((await svc.publicProductEquivalents('en', 'eg1', 8, 'EG')).equivalents.map((e: any) => e.id)).toEqual(['eg2']);
    await expect(svc.publicProductEquivalents('en', 'eg1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('category items: total and items count only the requested market', async () => {
    const svc = serviceWith(rows, regs);
    const sa = await svc.publicCategoryProducts('en', 'all', undefined, 1, 24, undefined, 'price_asc');
    expect(sa.total).toBe(2);
    expect(sa.items.map((i: any) => i.id).sort()).toEqual(['sa1', 'sa2']);
    const eg = await svc.publicCategoryProducts('en', 'all', undefined, 1, 24, undefined, 'price_asc', {}, 'EG');
    expect(eg.total).toBe(2);
    expect(eg.items.map((i: any) => i.id).sort()).toEqual(['eg1', 'eg2']);
  });

  it('a draft EG market answers empty / not-found, never SA rows', async () => {
    const svc = serviceWith(rows, regs, [{ id: 'EG', status: 'draft' }]);
    await expect(svc.publicProductVariants('en', 'sa1', 'EG')).rejects.toBeInstanceOf(NotFoundException);
    const eg = await svc.publicCategoryProducts('en', 'all', undefined, 1, 24, undefined, 'price_asc', {}, 'EG');
    expect(eg.total).toBe(0);
    expect(eg.items).toEqual([]);
  });
});
