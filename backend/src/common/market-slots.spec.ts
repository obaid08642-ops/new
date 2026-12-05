import { runWithMarketContext, MarketContext } from '../modules/markets/market-context';
import { SA_CONFIG_V1 } from '../modules/markets/sa-market.seed';
import { requestTimezone } from './market-time';
import { slotClockLabel, slotDayStart } from './market-slots';
import { riyadhClockLabel, riyadhDayStart } from './riyadh-slots';

/**
 * A-45 (findings F-8 + F-7 backend half): slot cutting/labelling takes the request market's time zone.
 * The launch market's results must stay byte-identical to the Riyadh golden values; a daylight-saving
 * market (Africa/Cairo) must cut the day at the right instant in both seasons.
 */
describe('market slot helpers (A-45)', () => {
  const OLD = process.env.MARKET_TIMEZONE;
  afterEach(() => { if (OLD === undefined) delete process.env.MARKET_TIMEZONE; else process.env.MARKET_TIMEZONE = OLD; });

  const ctx = (timezone: string): MarketContext => ({
    market_id: 'EG', country: 'EG', operator_id: 'op-eg-test', currency: 'EGP',
    timezone, config_version: 1, source: 'header', config: SA_CONFIG_V1,
  });

  it('the launch market instance is byte-identical to the Riyadh golden values', () => {
    delete process.env.MARKET_TIMEZONE;
    expect(slotDayStart('2030-01-06', 'Asia/Riyadh').toISOString()).toBe('2030-01-05T21:00:00.000Z');
    expect(slotDayStart('2030-01-06', 'Asia/Riyadh').getTime()).toBe(riyadhDayStart('2030-01-06').getTime());
    expect(slotClockLabel('2030-01-06T06:30:00.000Z', 'Asia/Riyadh')).toBe('09:30');
    expect(slotClockLabel('2030-01-06T06:30:00.000Z', 'Asia/Riyadh')).toBe(riyadhClockLabel('2030-01-06T06:30:00.000Z'));
    const evening = new Date(slotDayStart('2030-01-06', 'Asia/Riyadh').getTime() + 22 * 3600_000);
    expect(evening.toISOString()).toBe('2030-01-06T19:00:00.000Z');
    expect(slotClockLabel(evening, 'Asia/Riyadh')).toBe('22:00');
  });

  it('an invalid day stays invalid in any zone', () => {
    expect(Number.isNaN(slotDayStart('not-a-day', 'Africa/Cairo').getTime())).toBe(true);
    expect(Number.isNaN(slotDayStart('not-a-day').getTime())).toBe(true);
  });

  it('a daylight-saving market (Africa/Cairo) cuts the day at the right instant in both seasons', () => {
    // winter: EET = UTC+2, so the Cairo day starts at 22:00Z of the day before
    expect(slotDayStart('2026-01-15', 'Africa/Cairo').toISOString()).toBe('2026-01-14T22:00:00.000Z');
    expect(slotClockLabel('2026-01-15T06:30:00.000Z', 'Africa/Cairo')).toBe('08:30');
    // summer: EEST = UTC+3, so the Cairo day starts at 21:00Z of the day before
    expect(slotDayStart('2026-07-15', 'Africa/Cairo').toISOString()).toBe('2026-07-14T21:00:00.000Z');
    expect(slotClockLabel('2026-07-15T06:30:00.000Z', 'Africa/Cairo')).toBe('09:30');
  });

  it('requestTimezone: the request market wins, then the setting, then the launch default', () => {
    delete process.env.MARKET_TIMEZONE;
    expect(requestTimezone()).toBe('Asia/Riyadh');
    process.env.MARKET_TIMEZONE = 'Europe/London';
    expect(requestTimezone()).toBe('Europe/London');
    runWithMarketContext(ctx('Africa/Cairo'), () => {
      expect(requestTimezone()).toBe('Africa/Cairo');
    });
    runWithMarketContext(ctx('Not/AZone'), () => {
      expect(requestTimezone()).toBe('Europe/London');
    });
  });

  it('with no explicit zone the helpers follow the request market; with no context they keep launch behaviour', () => {
    delete process.env.MARKET_TIMEZONE;
    expect(slotDayStart('2026-01-15').toISOString()).toBe('2026-01-14T21:00:00.000Z');
    runWithMarketContext(ctx('Africa/Cairo'), () => {
      expect(slotDayStart('2026-01-15').toISOString()).toBe('2026-01-14T22:00:00.000Z');
      expect(slotClockLabel('2026-01-15T06:30:00.000Z')).toBe('08:30');
    });
    runWithMarketContext(ctx('Asia/Riyadh'), () => {
      expect(slotDayStart('2026-01-15').toISOString()).toBe('2026-01-14T21:00:00.000Z');
    });
  });
});
