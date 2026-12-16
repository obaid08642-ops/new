import { EngagementController, processNudge } from './engagement.controller';
import { runWithMarketContext } from '../markets/market-context';

/** Interest events are market-stamped; the nudge cooldown is per market. */
describe('Engagement market scope', () => {
  let inserted: any = null;
  let cooldownFilter: any = null;
  const conn: any = {
    collection: jest.fn((col: string) => ({
      insertOne: jest.fn(async (doc: any) => { inserted = doc; }),
      findOne: jest.fn(async (filter: any) => {
        if (col === 'user_interest_events' && filter.id) {
          return { id: filter.id, user_id: 'u1', kind: 'medicine', ref_id: 'm1', locale: 'ar', market_id: 'EG', created_at: new Date() };
        }
        if (col === 'user_interest_events') { cooldownFilter = filter; return { _id: 'other' }; }
        return null;
      }),
    })),
  };
  const queue: any = { add: jest.fn(async () => ({})) };
  const notifications: any = { create: jest.fn(async () => ({})) };
  const controller = new EngagementController(conn, queue, notifications);

  beforeEach(() => { inserted = null; cooldownFilter = null; notifications.create.mockClear(); });

  it('EG interest event is stamped EG', async () => {
    await runWithMarketContext({ market_id: 'EG' } as any, () =>
      controller.trackEvent({ id: 'u1' }, { kind: 'medicine', ref_id: 'm1', locale: 'ar' } as any));
    expect(inserted.market_id).toBe('EG');
  });

  it('no-context event stores exactly today\'s document (no stamp key)', async () => {
    await controller.trackEvent({ id: 'u1' }, { kind: 'medicine', ref_id: 'm1', locale: 'ar' } as any);
    expect('market_id' in inserted).toBe(false);
  });

  it('nudge cooldown query is scoped to the event market', async () => {
    await processNudge(conn, notifications, 'evt_1');
    expect(cooldownFilter.market_id).toBe('EG');
    expect(notifications.create).not.toHaveBeenCalled();
  });
});
