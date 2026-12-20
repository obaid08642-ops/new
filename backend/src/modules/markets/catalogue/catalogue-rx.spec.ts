import { effectiveRequiresPrescription, requestRxOverrides, rxOverridesByConcept } from './catalogue-rx';
import { runWithMarketContext, type MarketContext } from '../market-context';
import { catalogueFlags } from '../../pharmacy/services/rx-rules';

/**
 * FP-A-54: a market's own prescription classification of a medicine (on its catalogue registration)
 * wins over the concept's global `requires_prescription` flag — in that market only. The concept flag
 * stays the default everywhere else, and context-less reads never see an override.
 */
const AT = new Date('2026-06-01T00:00:00.000Z');
const reg = (o: Record<string, unknown>) => ({
  kind: 'medicine', concept_id: 'm1', market_id: 'BH', status: 'active',
  effective_from: new Date('2026-01-01T00:00:00.000Z'), requires_prescription: true, ...o,
});

/** A registrations collection honouring exactly the filter shape rxOverridesByConcept sends. */
const regCollection = (rows: any[]) => ({
  find: (filter: any) => ({
    toArray: async () => rows.filter((r) =>
      r.kind === filter.kind && r.market_id === filter.market_id && r.status === filter.status
      && filter.concept_id.$in.includes(r.concept_id)
      && r.effective_from.getTime() <= filter.effective_from.$lte.getTime()
      && typeof r.requires_prescription === 'boolean'),
  }),
});
const dbWith = (rows: any[]) => ({ collection: (name: string) => (name === 'catalogue_registrations' ? regCollection(rows) : { find: () => ({ toArray: async () => [] }) }) });

describe('FP-A-54 effectiveRequiresPrescription (pure)', () => {
  it('a boolean override wins in both directions; null/absent keeps the concept flag', () => {
    expect(effectiveRequiresPrescription(true, false)).toBe(false);
    expect(effectiveRequiresPrescription(false, true)).toBe(true);
    expect(effectiveRequiresPrescription(true, null)).toBe(true);
    expect(effectiveRequiresPrescription(false, null)).toBe(false);
    expect(effectiveRequiresPrescription(true, undefined)).toBe(true);
    expect(effectiveRequiresPrescription(undefined, undefined)).toBe(false);
  });
});

describe('FP-A-54 rxOverridesByConcept', () => {
  it('answers only the market\'s own active, effective, boolean overrides', async () => {
    const rows = [
      reg({}),
      reg({ concept_id: 'm2', requires_prescription: false }),
      reg({ concept_id: 'm3', market_id: 'SA' }),
      reg({ concept_id: 'm4', status: 'retired' }),
      reg({ concept_id: 'm5', effective_from: new Date('2027-01-01T00:00:00.000Z') }),
      reg({ concept_id: 'm6', requires_prescription: null }),
    ];
    const map = await rxOverridesByConcept(dbWith(rows) as any, 'BH', ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'], AT);
    expect([...map.entries()]).toEqual([['m1', true], ['m2', false]]);
  });

  it('no market or no concepts = an empty map, and no read is made', async () => {
    const db = { collection: () => { throw new Error('must not read'); } };
    expect((await rxOverridesByConcept(db as any, '', ['m1'], AT)).size).toBe(0);
    expect((await rxOverridesByConcept(db as any, 'BH', [], AT)).size).toBe(0);
  });
});

describe('FP-A-54 requestRxOverrides + the order-enforcement read (catalogueFlags)', () => {
  const ctx = (market_id: string): MarketContext => ({ market_id, country: market_id, operator_id: 'op', currency: 'SAR', timezone: 'Asia/Riyadh', config_version: 1, source: 'header', config: {} as any });
  const med = { id: 'm1', sku: 7, name_ar: 'دواء', name_en: 'Med', requires_prescription: false, controlled: false };
  const connWith = (rows: any[], medicine: any = med) => ({
    collection: (name: string) => (name === 'catalogue_registrations' ? regCollection(rows) : { find: () => ({ toArray: async () => [medicine] }) }),
  });

  it('no request context: null overrides, and catalogueFlags keeps the concept flag', async () => {
    expect(await requestRxOverrides(dbWith([reg({})]) as any, ['m1'], AT)).toBeNull();
    const flags = await catalogueFlags(connWith([reg({})]) as any, [{ medicine_id: 'm1' }]);
    expect(flags[0].requires_prescription).toBe(false);
  });

  it('BH context: an OTC concept with a BH Rx override is enforced as Rx; SA context is untouched', async () => {
    const rows = [reg({})];
    const bh = await runWithMarketContext(ctx('BH'), () => catalogueFlags(connWith(rows) as any, [{ medicine_id: 'm1' }]));
    expect(bh[0].requires_prescription).toBe(true);
    const sa = await runWithMarketContext(ctx('SA'), () => catalogueFlags(connWith(rows) as any, [{ medicine_id: 'm1' }]));
    expect(sa[0].requires_prescription).toBe(false);
  });

  it('BH context: an Rx concept with a BH OTC override is sold without a prescription in BH only', async () => {
    const rows = [reg({ requires_prescription: false })];
    const rxMed = { ...med, requires_prescription: true };
    const bh = await runWithMarketContext(ctx('BH'), () => catalogueFlags(connWith(rows, rxMed) as any, [{ medicine_id: 'm1' }]));
    expect(bh[0].requires_prescription).toBe(false);
    const sa = await runWithMarketContext(ctx('SA'), () => catalogueFlags(connWith(rows, rxMed) as any, [{ medicine_id: 'm1' }]));
    expect(sa[0].requires_prescription).toBe(true);
  });
});
