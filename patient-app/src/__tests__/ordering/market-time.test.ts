import { marketDayKey, marketDays, marketNoon, marketWall, riyadhDayKey, riyadhNoon, riyadhWall } from '../../utils/riyadh';

// A-46 (finding F-7, client half): the slot pickers read the market zone the server resolved, not a fixed
// +3. Africa/Cairo is the fixture: UTC+2 in winter, UTC+3 under daylight saving — a fixed-offset helper
// cannot be right in both seasons.
describe('market time of the slot pickers (A-46)', () => {
  it('the launch zone instance is identical to the Riyadh helpers', () => {
    expect(marketDayKey('2026-11-16T20:59:59Z', 'Asia/Riyadh')).toBe(riyadhDayKey('2026-11-16T20:59:59Z'));
    expect(marketDayKey('2026-11-16T21:00:00Z', 'Asia/Riyadh')).toBe('2026-11-17');
    expect(marketWall('2026-11-17T05:00:00Z', 'Asia/Riyadh').getTime()).toBe(riyadhWall('2026-11-17T05:00:00Z').getTime());
    expect(marketNoon('2026-11-17', 'Asia/Riyadh').toISOString()).toBe(riyadhNoon('2026-11-17').toISOString());
    expect(marketNoon('2026-11-17', 'Asia/Riyadh').toISOString()).toBe('2026-11-17T09:00:00.000Z');
  });

  it('a winter day in Cairo (UTC+2) turns at 22:00 UTC, not 21:00', () => {
    expect(marketDayKey('2026-01-15T21:59:59Z', 'Africa/Cairo')).toBe('2026-01-15');
    expect(marketDayKey('2026-01-15T22:00:00Z', 'Africa/Cairo')).toBe('2026-01-16');
    expect(marketWall('2026-01-15T06:30:00Z', 'Africa/Cairo').getUTCHours()).toBe(8);
    expect(marketNoon('2026-01-15', 'Africa/Cairo').toISOString()).toBe('2026-01-15T10:00:00.000Z');
  });

  it('a summer day in Cairo (UTC+3, daylight saving) turns at 21:00 UTC', () => {
    expect(marketDayKey('2026-07-15T20:59:59Z', 'Africa/Cairo')).toBe('2026-07-15');
    expect(marketDayKey('2026-07-15T21:00:00Z', 'Africa/Cairo')).toBe('2026-07-16');
    expect(marketWall('2026-07-15T06:30:00Z', 'Africa/Cairo').getUTCHours()).toBe(9);
    expect(marketNoon('2026-07-15', 'Africa/Cairo').toISOString()).toBe('2026-07-15T09:00:00.000Z');
  });

  it('marketDays starts from the market today, not the device or UTC day', () => {
    // 22:30 UTC is already 00:30 of the next day in winter Cairo, but 01:30 in Riyadh.
    const from = new Date('2026-01-15T22:30:00Z');
    expect(marketDays(from, 2, 'Africa/Cairo')).toEqual(['2026-01-16', '2026-01-17']);
    expect(marketDays(from, 2, 'Asia/Riyadh')).toEqual(['2026-01-16', '2026-01-17']);
    // 20:30 UTC is 22:30 the same day in winter Cairo, 23:30 in Riyadh — but 01:30 the NEXT day in a UTC+5 zone.
    const evening = new Date('2026-01-15T20:30:00Z');
    expect(marketDays(evening, 1, 'Africa/Cairo')).toEqual(['2026-01-15']);
    expect(marketDays(evening, 1, 'Asia/Karachi')).toEqual(['2026-01-16']);
  });
});
