import { runWithMarketContext } from './market-context';
import { applyOrdersMarketScope, resolveOrdersMarketScope, type OrdersMarketScope } from './orders-market-scope';

const scope = (market_id = 'SA'): OrdersMarketScope => ({ market_id });
const ctx = (market_id: string) => ({ market_id } as any);

describe('resolveOrdersMarketScope (M-03)', () => {
  it('no request market context: unscoped (jobs/seeds/internal reads keep today\'s behaviour)', () => {
    expect(resolveOrdersMarketScope()).toBeNull();
  });

  it('a request context resolves to that request\'s market — never a fixed default', async () => {
    const sa = await runWithMarketContext(ctx('SA'), () => resolveOrdersMarketScope());
    expect(sa).toEqual({ market_id: 'SA' });
    const bh = await runWithMarketContext(ctx('BH'), () => resolveOrdersMarketScope());
    expect(bh).toEqual({ market_id: 'BH' });
  });
});

describe('applyOrdersMarketScope (M-03)', () => {
  it('a null scope returns the filter untouched', () => {
    const f: Record<string, any> = { patient_id: 'p1' };
    expect(applyOrdersMarketScope(f, null)).toBe(f);
    expect(f).toEqual({ patient_id: 'p1' });
  });

  it('no market constraint yet: the scope becomes the market_id constraint', () => {
    const f: Record<string, any> = { patient_id: 'p1' };
    applyOrdersMarketScope(f, scope());
    expect(f).toEqual({ patient_id: 'p1', market_id: 'SA' });
  });

  it('the same market already constrained: unchanged', () => {
    const f: Record<string, any> = { market_id: 'SA', state: 'CREATED' };
    applyOrdersMarketScope(f, scope('SA'));
    expect(f.market_id).toBe('SA');
  });

  it('a different market already constrained: intersected to an empty match, never widened', () => {
    const f: Record<string, any> = { market_id: 'BH' };
    applyOrdersMarketScope(f, scope('SA'));
    expect(f.market_id).toEqual({ $in: [] });
  });

  it('an existing $in keeps only the scope market', () => {
    const kept: Record<string, any> = { market_id: { $in: ['BH', 'SA'] } };
    applyOrdersMarketScope(kept, scope('SA'));
    expect(kept.market_id).toEqual({ $in: ['SA'] });
    const dropped: Record<string, any> = { market_id: { $in: ['BH'] } };
    applyOrdersMarketScope(dropped, scope('SA'));
    expect(dropped.market_id).toEqual({ $in: [] });
  });

  it('an exotic market shape keeps its own clause and the restriction rides in $and', () => {
    const f: Record<string, any> = { market_id: { $exists: true }, $and: [{ state: 'CREATED' }] };
    applyOrdersMarketScope(f, scope('SA'));
    expect(f.market_id).toEqual({ $exists: true });
    expect(f.$and).toEqual([{ state: 'CREATED' }, { market_id: 'SA' }]);
  });
});
