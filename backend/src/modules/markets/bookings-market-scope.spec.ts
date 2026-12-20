import { runWithMarketContext } from './market-context';
import { applyBookingsMarketScope, resolveBookingsMarketScope } from './bookings-market-scope';

/**
 * M-03b helper units: the scope resolves from the ambient request context only, and merging it
 * into a filter can only ever narrow the read.
 */
const ctx: any = { market_id: 'SA', country: 'SA', operator_id: 'op-sa', currency: 'SAR', timezone: 'Asia/Riyadh', config_version: 1, source: 'header', config: {} };

describe('bookings market scope (M-03b)', () => {
  it('resolves null without a request context (jobs/seeds/specs stay global)', () => {
    expect(resolveBookingsMarketScope()).toBeNull();
  });

  it('resolves the request market inside a context', async () => {
    const scope = await runWithMarketContext(ctx, async () => resolveBookingsMarketScope());
    expect(scope).toEqual({ market_id: 'SA' });
  });

  it('a null scope leaves the filter untouched', () => {
    const f: any = { patient_id: 'p1' };
    expect(applyBookingsMarketScope(f, null)).toBe(f);
    expect(f).toEqual({ patient_id: 'p1' });
  });

  it('stamps market_id onto a filter that has none', () => {
    const f: any = { patient_id: 'p1' };
    applyBookingsMarketScope(f, { market_id: 'SA' });
    expect(f.market_id).toBe('SA');
  });

  it('keeps an identical existing market_id and empties a conflicting one', () => {
    const same: any = { market_id: 'SA' };
    applyBookingsMarketScope(same, { market_id: 'SA' });
    expect(same.market_id).toBe('SA');
    const other: any = { market_id: 'BH' };
    applyBookingsMarketScope(other, { market_id: 'SA' });
    expect(other.market_id).toEqual({ $in: [] });
  });

  it('intersects an existing $in / $eq market constraint instead of replacing it', () => {
    const inF: any = { market_id: { $in: ['BH', 'SA'] } };
    applyBookingsMarketScope(inF, { market_id: 'SA' });
    expect(inF.market_id).toEqual({ $in: ['SA'] });
    const eqF: any = { market_id: { $eq: 'BH' } };
    applyBookingsMarketScope(eqF, { market_id: 'SA' });
    expect(eqF.market_id).toEqual({ $in: [] });
  });

  it('rides an exotic market_id shape in $and rather than overwriting it', () => {
    const f: any = { market_id: { $exists: true } };
    applyBookingsMarketScope(f, { market_id: 'SA' });
    expect(f.market_id).toEqual({ $exists: true });
    expect(f.$and).toEqual([{ market_id: 'SA' }]);
  });
});
