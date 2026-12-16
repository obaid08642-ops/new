import { RumService } from './rum.service';
import { runWithMarketContext } from '../markets/market-context';

/** RUM vitals are market-stamped; the admin summary never blends markets. */
describe('RumService market scope', () => {
  let inserted: any[] = [];
  let pipeline: any[] = [];
  const conn: any = {
    collection: jest.fn(() => ({
      insertMany: jest.fn(async (docs: any[]) => { inserted = docs; }),
      aggregate: jest.fn((p: any[]) => {
        pipeline = p;
        return { toArray: async () => [{ _id: { market_id: 'EG', page_type: 'home', metric: 'LCP' }, count: 2, good: 2, p75: [1000] }] };
      }),
      createIndex: jest.fn(async () => 'ok'),
    })),
  };
  const rum = new RumService(conn);
  const report: any = { page_type: 'home', locale: 'ar', samples: [{ name: 'LCP', value: 1000, rating: 'good' }] };

  beforeEach(() => { inserted = []; pipeline = []; });

  it('EG report is stamped EG', async () => {
    await runWithMarketContext({ market_id: 'EG' } as any, () => rum.record(report));
    expect(inserted[0].market_id).toBe('EG');
  });

  it('no-context report stores exactly today\'s document (no stamp key)', async () => {
    await rum.record(report);
    expect('market_id' in inserted[0]).toBe(false);
  });

  it('summary groups by market (unstamped = launch legacy) and rows carry market_id', async () => {
    const out = await rum.summary(1);
    expect(JSON.stringify(pipeline)).toContain('market_id');
    expect(JSON.stringify(pipeline)).toContain('SA');
    expect((out.rows[0] as any).market_id).toBe('EG');
  });
});
