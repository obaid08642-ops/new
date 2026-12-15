import { EntityGraphService } from './entity-graph.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Entity-graph public medicine reads market scope: `GET
 * /entity-graph/related/medicine/:id` (detail + alternatives) and the
 * condition branch's relevant medicines read the global `medicines`
 * concepts with only the public gate — another market's medicine (with
 * its launch price) answered by direct slug/id on every surface, and a
 * non-launch market whose catalogue is still empty inherited the launch
 * alternatives. Medicines are catalogue-registration scoped (the same
 * scope as the medicines detail family): a market sees only the
 * concepts it offers; empty SA registrations keep the legacy read
 * (correct-market rows never hidden), empty non-SA offers nothing, and
 * no request context keeps today's global read.
 */
const ctx = (market_id: string) => ({ market_id } as any);

function matches(row: any, filter: any): boolean {
  return Object.entries(filter ?? {}).every(([key, cond]: [string, any]) => {
    if (key === '$and') return cond.every((c: any) => matches(row, c));
    if (key === '$or') return cond.some((c: any) => matches(row, c));
    const value = row[key];
    if (cond instanceof RegExp) return typeof value === 'string' && cond.test(value);
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('$in' in cond) return cond.$in.some((x: any) => (x instanceof RegExp ? typeof value === 'string' && x.test(value) : value === x));
      if ('$ne' in cond) return value !== cond.$ne;
      if ('$eq' in cond) return value === cond.$eq;
      if ('$lte' in cond) return value <= cond.$lte;
      if ('$exists' in cond) return (key in row) === cond.$exists;
    }
    return value === cond;
  });
}

const med = (id: string) => ({
  _id: `oid-${id}`,
  id,
  slug: `slug-${id}`,
  sku: 1000 + Number(id.split('-')[1]),
  name_ar: `دواء ${id}`,
  name_en: `Medicine ${id}`,
  active_ingredient: 'Paracetamol',
  price: 10,
  form: 'Tablet',
  strength: '500mg',
  requires_prescription: false,
  public_eligibility: true,
  medical_review_status: 'approved',
  is_deleted: false,
});
const MEDICINES = [med('med-1'), med('med-2'), med('med-3'), med('med-4')];
const reg = (market_id: string, concept_id: string) => ({
  kind: 'medicine', market_id, concept_id, status: 'active', effective_from: new Date('2020-01-01'),
});
const REGS = [reg('SA', 'med-1'), reg('SA', 'med-3'), reg('EG', 'med-2'), reg('EG', 'med-4')];

function build(regs: any[] = REGS) {
  const rows: Record<string, any[]> = { medicines: MEDICINES, catalogue_registrations: regs };
  const connection: any = {
    collection: (name: string) => ({
      findOne: async (filter: any) => (rows[name] ?? []).find((r) => matches(r, filter)) ?? null,
      find: (filter: any) => {
        const found = (rows[name] ?? []).filter((r) => matches(r, filter));
        const cursor: any = {
          project: () => cursor,
          limit: (n: number) => ({ toArray: async () => found.slice(0, n) }),
          toArray: async () => found,
        };
        return cursor;
      },
    }),
  };
  const conditionModel: any = {
    findOne: () => ({
      lean: async () => ({
        code: 'headache', is_active: true, specialties: [], relevant_ingredients: ['Paracetamol'], relevant_services: [],
      }),
    }),
    find: () => ({ select: () => ({ lean: async () => [] }) }),
  };
  return new EntityGraphService(conditionModel, {} as any, connection, {} as any);
}

const ids = (list: any[]) => list.map((m) => m.id).sort();

describe('entity-graph medicine market scope', () => {
  it('EG related-medicine detail for a launch-only medicine answers not-found', async () => {
    await expect(runWithMarketContext(ctx('EG'), () => build().getRelated('medicine', 'slug-med-1')))
      .rejects.toThrow(/not found/);
  });

  it('EG related-medicine detail serves its own medicine with EG-only alternatives', async () => {
    const out: any = await runWithMarketContext(ctx('EG'), () => build().getRelated('medicine', 'slug-med-2'));
    expect(out.entity.id).toBe('med-2');
    expect(ids(out.relationships.alternatives)).toEqual(['med-4']);
  });

  it('SA related-medicine detail keeps its medicine, alternatives exclude EG concepts', async () => {
    const out: any = await runWithMarketContext(ctx('SA'), () => build().getRelated('medicine', 'slug-med-1'));
    expect(out.entity.id).toBe('med-1');
    expect(ids(out.relationships.alternatives)).toEqual(['med-3']);
  });

  it('EG condition relevant medicines are EG concepts only', async () => {
    const out: any = await runWithMarketContext(ctx('EG'), () => build().getRelated('condition', 'headache'));
    expect(ids(out.relationships.relevant_medicines)).toEqual(['med-2', 'med-4']);
  });

  it('SA condition relevant medicines are SA concepts only', async () => {
    const out: any = await runWithMarketContext(ctx('SA'), () => build().getRelated('condition', 'headache'));
    expect(ids(out.relationships.relevant_medicines)).toEqual(['med-1', 'med-3']);
  });

  it('EG with no registrations offers nothing: detail 404, condition list empty', async () => {
    const svc = build(REGS.filter((r) => r.market_id === 'SA'));
    await expect(runWithMarketContext(ctx('EG'), () => svc.getRelated('medicine', 'slug-med-1')))
      .rejects.toThrow(/not found/);
    const out: any = await runWithMarketContext(ctx('EG'), () => svc.getRelated('condition', 'headache'));
    expect(out.relationships.relevant_medicines).toEqual([]);
  });

  it('SA with no registrations keeps the legacy read (correct-market rows never hidden)', async () => {
    const out: any = await runWithMarketContext(ctx('SA'), () => build([]).getRelated('medicine', 'slug-med-1'));
    expect(out.entity.id).toBe('med-1');
    expect(ids(out.relationships.alternatives)).toEqual(['med-2', 'med-3', 'med-4']);
  });

  it('no request context keeps the legacy global read', async () => {
    const out: any = await build().getRelated('medicine', 'slug-med-1');
    expect(out.entity.id).toBe('med-1');
    expect(ids(out.relationships.alternatives)).toEqual(['med-2', 'med-3', 'med-4']);
  });
});
