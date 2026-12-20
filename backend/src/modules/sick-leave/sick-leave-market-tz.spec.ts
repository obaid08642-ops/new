import * as rules from './sick-leave-rules';
const { planLeave, riyadhDay } = rules;
const marketDay = (rules as { marketDay?: (d: Date) => string }).marketDay as (d: Date) => string;
import { runWithMarketContext } from '../markets/market-context';

/**
 * Saudi-identity sweep (audit P1): sick-leave calendar days are the RESOLVED MARKET's days.
 * 2026-01-15T22:30Z is already 2026-01-16 in Riyadh (UTC+3) but still 2026-01-16 00:30 in
 * Cairo winter (UTC+2) — use 21:30Z: Riyadh 00:30 next day, Cairo 23:30 same day.
 */
const ctx = (timezone: string): any => ({
  market_id: timezone === 'Africa/Cairo' ? 'EG' : 'SA', country: timezone === 'Africa/Cairo' ? 'EG' : 'SA',
  operator_id: 'op', currency: timezone === 'Africa/Cairo' ? 'EGP' : 'SAR', timezone,
  config_version: 1, source: 'header', config: {},
});

describe('sick-leave days follow the resolved market time zone', () => {
  const at = new Date('2026-01-15T21:30:00.000Z');
  it('launch market (no context / Riyadh) is unchanged', () => {
    expect(marketDay(at)).toBe('2026-01-16');
    expect(riyadhDay(at)).toBe('2026-01-16');
    runWithMarketContext(ctx('Asia/Riyadh'), () => expect(marketDay(at)).toBe('2026-01-16'));
  });
  it('Egypt cuts the day in Africa/Cairo, not Riyadh', () => {
    runWithMarketContext(ctx('Africa/Cairo'), () => {
      expect(marketDay(at)).toBe('2026-01-15');
      // a leave starting "today" in Cairo is not back-dated against a Riyadh consultation day
      const plan = planLeave({}, at, at);
      expect(plan.start.toISOString()).toBe('2026-01-15T00:00:00.000Z');
    });
  });
});
