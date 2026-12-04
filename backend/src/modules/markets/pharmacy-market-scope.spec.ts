import { runWithMarketContext } from './market-context';
import { applyPharmacyMarketScope, resolvePharmacyMarketScope } from './pharmacy-market-scope';

/**
 * M-04 helper units: the scope resolves from the ambient request context only, and merging it
 * into a filter can only ever narrow the read.
 */
const ctx: any = { market_id: 'SA', country: 'SA', operator_id: 'op-sa', currency: 'SAR', timezone: 'Asia/Riyadh', config_version: 1, source: 'header', config: {} };

describe('pharmacy market scope (M-04)', () => {
  it('resolves null without a request context (jobs/seeds/specs stay global)', () => {
    expect(resolvePharmacyMarketScope()).toBeNull();
  });

  it('resolves the request market inside a context', async () => {
    const scope = await runWithMarketContext(ctx, async () => resolvePharmacyMarketScope());
    expect(scope).toEqual({ market_id: 'SA' });
  });

  it('a null scope leaves the filter untouched', () => {
    const f: any = { patient_account_id: 'p1' };
    expect(applyPharmacyMarketScope(f, null)).toBe(f);
    expect(f).toEqual({ patient_account_id: 'p1' });
  });

  it('stamps market_id onto a filter that has none', () => {
    const f: any = { pharmacy_account_id: 'ph1' };
    applyPharmacyMarketScope(f, { market_id: 'SA' });
    expect(f.market_id).toBe('SA');
  });

  it('keeps an identical existing market_id and empties a conflicting one', () => {
    const same: any = { market_id: 'SA' };
    applyPharmacyMarketScope(same, { market_id: 'SA' });
    expect(same.market_id).toBe('SA');
    const other: any = { market_id: 'BH' };
    applyPharmacyMarketScope(other, { market_id: 'SA' });
    expect(other.market_id).toEqual({ $in: [] });
  });

  it('intersects an existing $in / $eq market constraint instead of replacing it', () => {
    const inF: any = { market_id: { $in: ['BH', 'SA'] } };
    applyPharmacyMarketScope(inF, { market_id: 'SA' });
    expect(inF.market_id).toEqual({ $in: ['SA'] });
    const eqF: any = { market_id: { $eq: 'BH' } };
    applyPharmacyMarketScope(eqF, { market_id: 'SA' });
    expect(eqF.market_id).toEqual({ $in: [] });
  });

  it('rides an exotic market_id shape in $and rather than overwriting it', () => {
    const f: any = { market_id: { $exists: true } };
    applyPharmacyMarketScope(f, { market_id: 'SA' });
    expect(f.market_id).toEqual({ $exists: true });
    expect(f.$and).toEqual([{ market_id: 'SA' }]);
  });
});
