import { holidayOn, isMarketDayOff, weekdayOfDate } from './market-calendar';
import { SA_CONFIG_V1 } from './sa-market.seed';
import { BH_CONFIG_V1 } from './test-markets/bh-internal-test';

const SA_CAL = SA_CONFIG_V1.calendar;
const BH_CAL = BH_CONFIG_V1.calendar;

describe('market calendar (SA)', () => {
  it('a holiday on a working weekday closes the day (National Day 2026 falls on a Wednesday)', () => {
    expect(weekdayOfDate('2026-09-23')).toBe('wednesday');
    expect(holidayOn(SA_CAL, '2026-09-23')).toBe('national_day');
    expect(isMarketDayOff(SA_CAL, '2026-09-23')).toBe(true);
  });
  it('a holiday that lands on the weekend is still the holiday (Eid al-Fitr opens on a Friday)', () => {
    expect(weekdayOfDate('2026-03-20')).toBe('friday');
    expect(holidayOn(SA_CAL, '2026-03-20')).toBe('eid_al_fitr');
    expect(isMarketDayOff(SA_CAL, '2026-03-20')).toBe(true);
  });
  it('a feast day on a working weekday closes by the holiday, not the weekend (Sunday of Eid al-Fitr)', () => {
    expect(weekdayOfDate('2026-03-22')).toBe('sunday');
    expect(holidayOn(SA_CAL, '2026-03-22')).toBe('eid_al_fitr');
    expect(isMarketDayOff(SA_CAL, '2026-03-22')).toBe(true);
  });
  it('a plain weekend day is off with no holiday on it', () => {
    expect(holidayOn(SA_CAL, '2026-09-25')).toBeNull();
    expect(isMarketDayOff(SA_CAL, '2026-09-25')).toBe(true);
  });
  it('a plain working day is open', () => {
    expect(holidayOn(SA_CAL, '2026-09-24')).toBeNull();
    expect(isMarketDayOff(SA_CAL, '2026-09-24')).toBe(false);
  });
  it('a malformed date is no holiday and no weekday', () => {
    expect(weekdayOfDate('2026-13-40')).toBeNull();
    expect(weekdayOfDate('not-a-date')).toBeNull();
    expect(holidayOn(SA_CAL, '2026-13-40')).toBeNull();
    expect(isMarketDayOff(SA_CAL, '2026-13-40')).toBe(false);
  });
});

describe('market calendar (BH — no dated holidays recorded)', () => {
  it('the weekend still applies and a Saudi holiday date means nothing', () => {
    expect(holidayOn(BH_CAL, '2026-09-23')).toBeNull();
    expect(isMarketDayOff(BH_CAL, '2026-09-23')).toBe(false);
    expect(isMarketDayOff(BH_CAL, '2026-09-25')).toBe(true);
  });
});
