import { NewsletterService } from './newsletter.module';
import { runWithMarketContext } from '../markets/market-context';

/** Newsletter subscriptions are market-stamped and locale-clamped per market. */
describe('Newsletter market scope', () => {
  let update: any = null;
  const conn: any = {
    collection: jest.fn(() => ({
      findOne: jest.fn(async () => null),
      updateOne: jest.fn(async (_f: any, u: any) => { update = u; }),
    })),
  };
  const mailer: any = { send: jest.fn(async () => ({})) };
  const svc = new NewsletterService(conn, mailer);

  beforeEach(() => { update = null; });

  it('EG subscribe stamps EG and clamps a non-Egypt locale to ar', async () => {
    await runWithMarketContext({ market_id: 'EG' } as any, () =>
      svc.subscribe({ email: 'a@b.co', locale: 'ur' } as any));
    expect(update.$set.market_id).toBe('EG');
    expect(update.$set.locale).toBe('ar');
  });

  it('EG subscribe keeps an Egypt locale', async () => {
    await runWithMarketContext({ market_id: 'EG' } as any, () =>
      svc.subscribe({ email: 'a@b.co', locale: 'en' } as any));
    expect(update.$set.locale).toBe('en');
  });

  it('no-context subscribe keeps today\'s document and locale set', async () => {
    await svc.subscribe({ email: 'a@b.co', locale: 'ur' } as any);
    expect('market_id' in update.$set).toBe(false);
    expect(update.$set.locale).toBe('ur');
  });
});
