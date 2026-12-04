import { runWithMarketContext } from './market-context';
import { applyReportsMarketScope, resolveReportsMarketScope, type ReportsMarketScope } from './reports-market-scope';

const scope = (market_id = 'SA'): ReportsMarketScope => ({ market_id });
const ctx = (market_id: string) => ({ market_id } as any);

describe('resolveReportsMarketScope (M-05)', () => {
  it('no request market context: unscoped (jobs/seeds/internal reads keep today\'s behaviour)', () => {
    expect(resolveReportsMarketScope()).toBeNull();
  });

  it('a request context resolves to that request\'s market — never a fixed default', async () => {
    const sa = await runWithMarketContext(ctx('SA'), () => resolveReportsMarketScope());
    expect(sa).toEqual({ market_id: 'SA' });
    const bh = await runWithMarketContext(ctx('BH'), () => resolveReportsMarketScope());
    expect(bh).toEqual({ market_id: 'BH' });
  });
});

describe('applyReportsMarketScope (M-05)', () => {
  it('a null scope returns the filter untouched', () => {
    const f: Record<string, any> = { status: 'paid' };
    expect(applyReportsMarketScope(f, null)).toBe(f);
    expect(f).toEqual({ status: 'paid' });
  });

  it('no market constraint yet: the scope becomes the market_id constraint', () => {
    const f: Record<string, any> = { status: 'paid' };
    applyReportsMarketScope(f, scope());
    expect(f).toEqual({ status: 'paid', market_id: 'SA' });
  });

  it('the same market already constrained: unchanged', () => {
    const f: Record<string, any> = { market_id: 'SA', type: 'refund' };
    applyReportsMarketScope(f, scope('SA'));
    expect(f.market_id).toBe('SA');
  });

  it('a different market already constrained: intersected to an empty match, never widened', () => {
    const f: Record<string, any> = { market_id: 'BH' };
    applyReportsMarketScope(f, scope('SA'));
    expect(f.market_id).toEqual({ $in: [] });
  });

  it('a $in constraint keeps only the scope market', () => {
    const f: Record<string, any> = { market_id: { $in: ['BH', 'SA'] } };
    applyReportsMarketScope(f, scope('SA'));
    expect(f.market_id).toEqual({ $in: ['SA'] });
    const g: Record<string, any> = { market_id: { $in: ['BH'] } };
    applyReportsMarketScope(g, scope('SA'));
    expect(g.market_id).toEqual({ $in: [] });
  });

  it('a $eq constraint resolves to the scope market or an empty match', () => {
    const f: Record<string, any> = { market_id: { $eq: 'SA' } };
    applyReportsMarketScope(f, scope('SA'));
    expect(f.market_id).toEqual({ $in: ['SA'] });
    const g: Record<string, any> = { market_id: { $eq: 'BH' } };
    applyReportsMarketScope(g, scope('SA'));
    expect(g.market_id).toEqual({ $in: [] });
  });

  it('an exotic market_id shape keeps its own clause and the restriction rides in $and', () => {
    const f: Record<string, any> = { market_id: { $exists: true } };
    applyReportsMarketScope(f, scope('SA'));
    expect(f.market_id).toEqual({ $exists: true });
    expect(f.$and).toEqual([{ market_id: 'SA' }]);
  });

  it('a report window ($or date clause) keeps its shape and gains the restriction alongside', () => {
    const f: Record<string, any> = { status: { $in: ['paid'] }, $or: [{ paid_at: { $gte: new Date(0) } }, { paid_at: null }] };
    applyReportsMarketScope(f, scope('BH'));
    expect(f.market_id).toBe('BH');
    expect(f.$or).toHaveLength(2);
  });
});
