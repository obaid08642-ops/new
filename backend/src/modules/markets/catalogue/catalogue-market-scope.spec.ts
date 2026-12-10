import { runWithMarketContext } from '../market-context';
import { applyCatalogueMarketScope, resolveCatalogueMarketScope, type CatalogueMarketScope } from './catalogue-market-scope';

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
