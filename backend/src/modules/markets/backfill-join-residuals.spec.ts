import { applyMarketBackfill, MARKET_BACKFILL_COLLECTIONS, RUN_FIELD } from './market-backfill';
import { isMarketScopedCollection } from './market-scope';

/**
 * Stamped-family residuals (2026-12-15): faqs / ratings / reviews /
 * pharmacy_drug_shortage_flags are read market-scoped and (except reviews)
 * writer-stamped, but were absent from MARKET_BACKFILL_COLLECTIONS — so the
 * backfill never made legacy unstamped rows explicit, the runtime plugin
 * never stamped Mongoose writes (Review upsert, DrugShortageFlag), and raw
 * ratings inserts sat outside the SEC-3 stamp ratchet.
 */
const JOINED = ['faqs', 'ratings', 'reviews', 'pharmacy_drug_shortage_flags'] as const;

function fakeDb(data: Record<string, Array<Record<string, unknown>>>) {
  const col = (name: string) => {
    const docs = data[name] ?? (data[name] = []);
    const missing = (d: Record<string, unknown>) => d.market_id === undefined;
    return {
      countDocuments: async () => docs.filter(missing).length,
      find: () => ({ limit: (n: number) => ({ toArray: async () => docs.filter(missing).slice(0, n).map((d) => ({ _id: d._id })) }) }),
      updateMany: async (f: Record<string, unknown>, u: { $set: Record<string, unknown> }) => {
        let modifiedCount = 0;
        for (const d of docs) {
          if ((f._id as { $in: unknown[] }).$in.includes(d._id) && missing(d)) { Object.assign(d, u.$set); modifiedCount++; }
        }
        return { modifiedCount };
      },
    };
  };
  return { collection: col } as never;
}

describe('backfill-join residuals', () => {
  it.each(JOINED)('%s is in the backfill/scoped set', (c) => {
    expect(MARKET_BACKFILL_COLLECTIONS).toContain(c);
    expect(isMarketScopedCollection(c)).toBe(true);
  });

  it('no duplicates were introduced', () => {
    expect(new Set(MARKET_BACKFILL_COLLECTIONS).size).toBe(MARKET_BACKFILL_COLLECTIONS.length);
  });

  it('backfill stamps unstamped legacy rows SA in every joined family, never re-homes stamped rows', async () => {
    const data: Record<string, Array<Record<string, unknown>>> = {};
    for (const c of JOINED) data[c] = [{ _id: 1 }, { _id: 2, market_id: 'EG', operator_id: 'op-eg' }];
    const r = await applyMarketBackfill(fakeDb(data), { collections: [...JOINED], runId: 'ae-run' });
    expect(r.written).toBe(JOINED.length);
    for (const c of JOINED) {
      expect(data[c][0]).toMatchObject({ market_id: 'SA', operator_id: 'op-sa-default', [RUN_FIELD]: 'ae-run' });
      expect(data[c][1]).toEqual({ _id: 2, market_id: 'EG', operator_id: 'op-eg' });
    }
  });

  it('global collections stay out of the set', () => {
    for (const c of ['feature_flags', 'system_configs', 'conditions']) {
      expect(MARKET_BACKFILL_COLLECTIONS).not.toContain(c);
    }
  });
});
