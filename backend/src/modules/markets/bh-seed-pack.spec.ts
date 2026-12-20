import { MarketsService } from './markets.service';
import { BH_CONFIG_V1, BH_MARKET, BH_OPERATOR } from './test-markets/bh-internal-test';
import { planRegistrationBackfill } from './catalogue/catalogue-backfill';

/**
 * M-09: seedInternalTestMarkets now completes the BH pack — operator/market/config
 * (as before) plus catalogue registrations for BH through the parameterised
 * backfill, so the test market's catalogue is scoped and readable from birth.
 * The fake Db is the catalogue.spec pattern: in-memory collections, $setOnInsert
 * upserts only.
 */
function fakeDb(data: Record<string, Array<Record<string, any>>>) {
  const match = (d: Record<string, any>, f: Record<string, any>) => Object.entries(f).every(([k, v]) => {
    if (v && typeof v === 'object' && '$exists' in v) { const ok = d[k] !== undefined; return v.$exists ? ok && (v.$ne === undefined || d[k] !== v.$ne) : !ok; }
    return d[k] === v;
  });
  const col = (name: string) => {
    const docs = data[name] ?? (data[name] = []);
    return {
      find: (f: Record<string, any> = {}) => { const rows = docs.filter((d) => match(d, f)); return { toArray: async () => rows, [Symbol.asyncIterator]: async function* () { for (const r of rows) yield r; } }; },
      countDocuments: async (f: Record<string, any>) => docs.filter((d) => match(d, f)).length,
      deleteMany: async (f: Record<string, any>) => { for (let i = docs.length - 1; i >= 0; i--) if (match(docs[i], f)) docs.splice(i, 1); },
      bulkWrite: async (ops: Array<{ updateOne: { filter: Record<string, any>; update: { $setOnInsert: Record<string, any> } } }>) => {
        let upsertedCount = 0;
        for (const { updateOne: u } of ops) if (!docs.some((d) => match(d, u.filter))) { docs.push({ ...u.update.$setOnInsert }); upsertedCount++; }
        return { upsertedCount };
      },
    };
  };
  return { collection: col } as never;
}

const conceptData = () => ({
  medicines: [{ _id: 1, id: 'm1' }, { _id: 2, id: 'm2', deleted_at: new Date() }],
  lab_services: [{ _id: 3, id: 'l1', short_code: 'CBC', active: true }, { _id: 4, id: 'l2', active: false }],
  radiology_services: [], nursing_services: [{ _id: 5, id: 'n1' }], specialties: [{ _id: 6, id: 'spec-cardio', code: 'cardio', active: true }],
} as Record<string, Array<Record<string, any>>>);

function makeSvc(data: Record<string, Array<Record<string, any>>>) {
  const upserts: Array<{ filter: unknown; update: unknown; opts: unknown }> = [];
  const model = () => ({ updateOne: jest.fn(async (filter: unknown, update: unknown, opts: unknown) => { upserts.push({ filter, update, opts }); return {}; }) });
  const markets = { ...model(), db: { db: fakeDb(data) } };
  const svc = new MarketsService(markets as never, model() as never, model() as never);
  return { svc, upserts };
}

describe('BH seed pack (M-09): seedInternalTestMarkets', () => {
  it('still upserts operator, market and config v1 with $setOnInsert only', async () => {
    const { svc, upserts } = makeSvc(conceptData());
    await svc.seedInternalTestMarkets();
    const inserted = upserts.map((u) => (u.update as { $setOnInsert: Record<string, any> }).$setOnInsert);
    expect(inserted).toContainEqual(BH_OPERATOR);
    expect(inserted).toContainEqual(BH_MARKET);
    expect(inserted).toContainEqual(expect.objectContaining({ market_id: 'BH', version: 1, config: BH_CONFIG_V1, created_by: 'seed' }));
    for (const u of upserts) {
      expect(Object.keys(u.update as object)).toEqual(['$setOnInsert']);
      expect((u.opts as { upsert: boolean }).upsert).toBe(true);
    }
    expect(BH_MARKET.status).toBe('internal_test'); // the pack never flips BH live
  });

  it('registers every concept for BH with local codes, retired for inactive ones, under the seed run id', async () => {
    const data = conceptData();
    const { svc } = makeSvc(data);
    await svc.seedInternalTestMarkets();
    const regs = data.catalogue_registrations;
    expect(regs).toHaveLength(6);
    expect(regs.every((r) => r.market_id === 'BH')).toBe(true);
    expect(regs.every((r) => r.created_by === 'backfill:bh-seed-v1')).toBe(true);
    expect(regs.every((r) => r.effective_from.getTime() === 0)).toBe(true);
    const by = (id: string) => regs.find((x) => x.concept_id === id)!;
    expect(by('l1')).toMatchObject({ kind: 'lab_test', local_code: 'CBC', status: 'active' });
    expect(by('l2').status).toBe('retired');
    expect(by('m2').status).toBe('retired');
    expect(by('spec-cardio').local_code).toBe('cardio');
    // and the BH plan is then empty: nothing left unregistered for this market
    const plan = await planRegistrationBackfill(fakeDb(data), 'BH');
    expect(plan.every((r) => r.missing === 0)).toBe(true);
  });

  it('is idempotent: a second seed writes no new registrations and never undoes a retire', async () => {
    const data = conceptData();
    const { svc } = makeSvc(data);
    await svc.seedInternalTestMarkets();
    data.catalogue_registrations.find((x) => x.concept_id === 'm1')!.status = 'retired';
    await svc.seedInternalTestMarkets();
    expect(data.catalogue_registrations).toHaveLength(6);
    expect(data.catalogue_registrations.find((x) => x.concept_id === 'm1')!.status).toBe('retired');
  });
});
