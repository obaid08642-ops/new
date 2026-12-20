import { RatingsService } from './ratings.module';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Ratings stamp-at-write (named follow-up of the provider-reviews market
 * gate): `ratings` rows carried no market_id, so the public read had to gate
 * on the provider's stamp alone. New ratings now stamp the request market;
 * editing an unstamped legacy rating stamps it once, and a stamped rating is
 * never re-homed by a later edit from another market. No request context
 * keeps today's unstamped write.
 */
const ctx = (market_id: string) => ({ market_id } as any);
const user = { id: 'p1', full_name: 'P' };
const body = { entity_type: 'lab_booking', entity_id: 'b1', provider_id: 'lab-1', score: 5 };

function build(existing: any = null) {
  const inserted: any[] = [];
  const updates: any[] = [];
  const conn: any = {
    collection: (name: string) => ({
      findOne: async (f: any) => {
        if (name === 'ratings') return existing;
        if (name === 'labbookings') return { id: 'b1', patient_id: 'p1', status: 'RESULT_READY', provider_id: 'lab-1' };
        return null;
      },
      insertOne: async (d: any) => { inserted.push(d); },
      updateOne: async (_f: any, u: any) => { updates.push(u); },
      updateMany: async () => ({}),
      aggregate: () => ({ toArray: async () => [] }),
    }),
  };
  return { svc: new RatingsService(conn), inserted, updates };
}

describe('ratings market stamp at write', () => {
  it('a new rating stamps the request market', async () => {
    const { svc, inserted } = build();
    await runWithMarketContext(ctx('EG'), () => svc.submit(user, body));
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ provider_id: 'lab-1', market_id: 'EG' });
  });

  it('editing an unstamped legacy rating stamps it once', async () => {
    const { svc, updates } = build({ _id: 'r1', comment: null, status: 'published', sub_ratings: null });
    await runWithMarketContext(ctx('EG'), () => svc.submit(user, body));
    expect(updates[0].$set).toMatchObject({ market_id: 'EG' });
  });

  it('a stamped rating is never re-homed by an edit from another market', async () => {
    const { svc, updates } = build({ _id: 'r1', comment: null, status: 'published', sub_ratings: null, market_id: 'SA' });
    await runWithMarketContext(ctx('EG'), () => svc.submit(user, body));
    expect(updates[0].$set.market_id).toBeUndefined();
  });

  it('no request context keeps today\'s unstamped write', async () => {
    const { svc, inserted } = build();
    await svc.submit(user, body);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].market_id).toBeUndefined();
  });
});
