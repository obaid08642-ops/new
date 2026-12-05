import { MarketConfig, Weekday } from './market-config.types';

/** The market-calendar half of a market config: its weekend plus its dated holidays. */
export type MarketCalendar = MarketConfig['calendar'];

const WEEKDAYS_BY_UTC: readonly Weekday[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * The weekday of a market-local calendar date (YYYY-MM-DD), or null for a malformed date.
 * A calendar date has its own weekday, whatever the zone — the same rule `marketWeekdayKey`
 * applies to date strings in `common/market-time.ts`.
 */
export function weekdayOfDate(dateStr: string): Weekday | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr).slice(0, 10));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
  return WEEKDAYS_BY_UTC[d.getUTCDay()];
}

/** The name key of the holiday recorded for a market-local date, or null when the date is none. */
export function holidayOn(calendar: MarketCalendar, dateStr: string): string | null {
  const hit = (calendar.holidays ?? []).find((h) => h.date === dateStr);
  return hit ? hit.name : null;
}

/**
 * Is the market closed on this local date? Weekend and holidays together, in one place, so
 * schedule/availability consumers never re-derive the pair (F-17). A market with no recorded
 * holidays is closed on its weekend only.
 */
export function isMarketDayOff(calendar: MarketCalendar, dateStr: string): boolean {
  if (holidayOn(calendar, dateStr)) return true;
  const wd = weekdayOfDate(dateStr);
  return wd !== null && calendar.weekend.includes(wd);
}
