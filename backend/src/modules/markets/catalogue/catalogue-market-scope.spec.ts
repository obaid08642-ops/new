import { runWithMarketContext } from '../market-context';
import { applyCatalogueMarketScope, applyStampedMarketFilter, catalogueListGate, resolveCatalogueMarketScope, resolveCatalogueSelectorScope, resolveCatalogueSelectorScopeFromDb, type CatalogueMarketScope } from './catalogue-market-scope';

const scope = (ids: string[], market_id = 'SA'): CatalogueMarketScope => ({ market_id, concept_ids: ids });
const ctx = (market_id: string) => ({ market_id } as any);

describe('resolveCatalogueMarketScope (M-02)', () => {
  it('no registration service wired: unscoped (bare-constructed services keep today\'s behaviour)', async () => {
    const out = await runWithMarketContext(ctx('SA'), () => resolveCatalogueMarketScope(undefined, 'medicine'));
    expect(out).toBeNull();
  });

  it('no request market context: unscoped (jobs/seeds/internal reads are unchanged)', async () => {
    const regs = { offeredConceptIds: jest.fn(async () => ['m1']) };
    const out = await resolveCatalogueMarketScope(regs as any, 'medicine');
    expect(out).toBeNull();
    expect(regs.offeredConceptIds).not.toHaveBeenCalled();
  });

  it('registrations wired but no active rows for this kind+market: unscoped (empty means not configured, never offers-nothing)', async () => {
    const regs = { offeredConceptIds: jest.fn(async () => []) };
    const out = await runWithMarketContext(ctx('SA'), () => resolveCatalogueMarketScope(regs as any, 'medicine'));
    expect(out).toBeNull();
    expect(regs.offeredConceptIds).toHaveBeenCalledWith('medicine', 'SA');
  });
  it('empty registrations for a non-launch market scope to NOTHING (Egypt never inherits the global catalogue)', async () => {
    const regs = { offeredConceptIds: jest.fn(async () => []) };
    const out = await runWithMarketContext(ctx('EG'), () => resolveCatalogueMarketScope(regs as any, 'medicine'));
    expect(out).toEqual({ market_id: 'EG', concept_ids: [] });
    const filter: Record<string, unknown> = {};
    applyCatalogueMarketScope(filter, out);
    expect(filter).toEqual({ id: { $in: [] } });
  });

  it('a request context resolves the ids the REQUEST market offers, for the read\'s kind', async () => {
    const regs = { offeredConceptIds: jest.fn(async (kind: string, market: string) => (market === 'BH' ? ['b1', 'b2'] : ['s1'])) };
    const out = await runWithMarketContext(ctx('BH'), () => resolveCatalogueMarketScope(regs as any, 'lab_test'));
    expect(out).toEqual({ market_id: 'BH', concept_ids: ['b1', 'b2'] });
    expect(regs.offeredConceptIds).toHaveBeenCalledWith('lab_test', 'BH');
  });
});

describe('applyCatalogueMarketScope (M-02)', () => {
  it('a null scope returns the filter untouched', () => {
    const f: Record<string, any> = { active: true };
    expect(applyCatalogueMarketScope(f, null)).toBe(f);
    expect(f).toEqual({ active: true });
  });

  it('no id constraint yet: the offered set becomes the id constraint', () => {
    const f: Record<string, any> = { active: true };
    applyCatalogueMarketScope(f, scope(['m1', 'm2']));
    expect(f.id).toEqual({ $in: ['m1', 'm2'] });
  });

  it('an existing $in (a search match set) is INTERSECTED with the offered set, never widened', () => {
    const f: Record<string, any> = { id: { $in: ['m2', 'x9'] } };
    applyCatalogueMarketScope(f, scope(['m1', 'm2']));
    expect(f.id).toEqual({ $in: ['m2'] });
  });

  it('a single-id constraint survives only when the market offers that id', () => {
    const kept: Record<string, any> = { id: 'm1' };
    applyCatalogueMarketScope(kept, scope(['m1']));
    expect(kept.id).toEqual({ $in: ['m1'] });
    const dropped: Record<string, any> = { id: 'zz' };
    applyCatalogueMarketScope(dropped, scope(['m1']));
    expect(dropped.id).toEqual({ $in: [] });
  });

  it('an exotic id shape keeps its own clause and the restriction rides in $and', () => {
    const f: Record<string, any> = { id: { $gt: 'm0' }, $and: [{ active: true }] };
    applyCatalogueMarketScope(f, scope(['m1']));
    expect(f.id).toEqual({ $gt: 'm0' });
    expect(f.$and).toEqual([{ active: true }, { id: { $in: ['m1'] } }]);
  });
});

describe('catalogueListGate (?market= selector)', () => {
  const dbWith = (status: string | null) => ({
    collection: jest.fn(() => ({
      findOne: jest.fn(async () => (status === null ? null : { status })),
      find: jest.fn(() => ({ toArray: async () => [] })),
    })),
  }) as any;

  it('absent/blank selector: context governs (existing callers unchanged, no market read)', async () => {
    const db = dbWith('draft');
    expect(await catalogueListGate(db, undefined)).toEqual({ state: 'context' });
    expect(await catalogueListGate(db, '  ')).toEqual({ state: 'context' });
    expect(db.collection).not.toHaveBeenCalled();
  });

  it('launch selector: served by definition, no market read (SA byte-identical)', async () => {
    const db = dbWith(null);
    expect(await catalogueListGate(db, 'sa')).toEqual({ state: 'market', market_id: 'SA' });
    expect(db.collection).not.toHaveBeenCalled();
  });

  it('served non-launch selector passes; draft/suspended/missing/malformed close (never SA rows)', async () => {
    expect(await catalogueListGate(dbWith('live'), 'EG')).toEqual({ state: 'market', market_id: 'EG' });
    expect(await catalogueListGate(dbWith('pilot'), 'eg')).toEqual({ state: 'market', market_id: 'EG' });
    expect(await catalogueListGate(dbWith('draft'), 'EG')).toEqual({ state: 'closed' });
    expect(await catalogueListGate(dbWith('suspended'), 'EG')).toEqual({ state: 'closed' });
    expect(await catalogueListGate(dbWith(null), 'XX')).toEqual({ state: 'closed' });
    expect(await catalogueListGate(dbWith('live'), 'EGY')).toEqual({ state: 'closed' });
    expect(await catalogueListGate(dbWith('live'), 'E1')).toEqual({ state: 'closed' });
    expect(await catalogueListGate(undefined, 'EG')).toEqual({ state: 'closed' });
  });

  it('unreadable markets table closes a non-launch selector', async () => {
    const db = { collection: () => ({ findOne: async () => { throw new Error('down'); }, find: () => ({ toArray: async () => [] }) }) } as any;
    expect(await catalogueListGate(db, 'EG')).toEqual({ state: 'closed' });
  });
});

describe('resolveCatalogueSelectorScope', () => {
  it('explicit EG with registrations: exactly the EG-offered ids', async () => {
    const regs = { offeredConceptIds: jest.fn(async (_k: string, m: string) => (m === 'EG' ? ['e1'] : ['s1'])) };
    expect(await resolveCatalogueSelectorScope(regs as any, 'lab_test', 'EG')).toEqual({ market_id: 'EG', concept_ids: ['e1'] });
  });

  it('explicit EG, empty registrations: scoped to nothing (isolation, no SA inheritance)', async () => {
    const regs = { offeredConceptIds: jest.fn(async () => []) };
    expect(await resolveCatalogueSelectorScope(regs as any, 'lab_test', 'EG')).toEqual({ market_id: 'EG', concept_ids: [] });
  });

  it('explicit SA, empty registrations: legacy unscoped (correct-market rows never hidden)', async () => {
    const regs = { offeredConceptIds: jest.fn(async () => []) };
    expect(await resolveCatalogueSelectorScope(regs as any, 'lab_test', 'SA')).toBeNull();
  });

  it('no registration service: explicit EG still empty, explicit SA legacy', async () => {
    expect(await resolveCatalogueSelectorScope(undefined, 'lab_test', 'EG')).toEqual({ market_id: 'EG', concept_ids: [] });
    expect(await resolveCatalogueSelectorScope(undefined, 'lab_test', 'SA')).toBeNull();
    expect(await resolveCatalogueSelectorScopeFromDb(undefined, 'lab_test', 'EG')).toEqual({ market_id: 'EG', concept_ids: [] });
  });

  it('db reader: active registrations for the kind+market only', async () => {
    const seen: any[] = [];
    const db = { collection: (name: string) => ({ findOne: async () => null, find: (f: any) => { seen.push([name, f]); return { toArray: async () => [{ concept_id: 'n1' }, { concept_id: 'n2' }] }; } }) } as any;
    expect(await resolveCatalogueSelectorScopeFromDb(db, 'nursing_service', 'EG')).toEqual({ market_id: 'EG', concept_ids: ['n1', 'n2'] });
    expect(seen[0][0]).toBe('catalogue_registrations');
    expect(seen[0][1]).toMatchObject({ kind: 'nursing_service', market_id: 'EG', status: 'active' });
  });
});

describe('applyStampedMarketFilter', () => {
  it('non-launch: exact stamp only (unstamped is never Egypt\u2019s)', () => {
    const f: Record<string, any> = { status: 'active' };
    applyStampedMarketFilter(f, 'EG');
    expect(f.$and).toEqual([{ market_id: 'EG' }]);
  });

  it('launch: stamp or unstamped legacy, other-market stamps excluded', () => {
    const f: Record<string, any> = { status: 'active', $and: [{ type: 'lab' }] };
    applyStampedMarketFilter(f, 'SA');
    expect(f.$and).toEqual([{ type: 'lab' }, { $or: [{ market_id: 'SA' }, { market_id: { $exists: false } }, { market_id: null }] }]);
  });
});
