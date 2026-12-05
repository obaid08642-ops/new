import { marketClock, marketTime, requestTimezone } from './market-time';

/**
 * Slot times of labs, radiology and home care are the provider's opening hours as the PROVIDER writes them:
 * the wall clock of the market the request serves (A-45, findings F-8 + F-7 backend half). Until A-45 the
 * three slot lists went through `common/riyadh-slots.ts` with a fixed +3 h offset — right for the launch
 * market only. These helpers take the time zone explicitly, defaulting to the request market's zone
 * (requestTimezone(): the resolved MarketContext, then the MARKET_TIMEZONE setting, then the launch-market
 * default), and are built on market-time's Intl helpers, so a daylight-saving zone cuts the day at the right
 * instant in both seasons.
 *
 * How clients read a slot is unchanged: `start` / `end` / `id` are real instants in ISO-8601 UTC (`...Z`);
 * `label` is the market wall-clock time "HH:mm" of `start`, so a picker can show `label` as is or format
 * `start` in the market time zone. The day of a request (`date=YYYY-MM-DD`) is the market calendar day.
 */

/** The instant the given market calendar day (YYYY-MM-DD) starts, as a Date; an invalid Date for an invalid day. */
export function slotDayStart(dateStr: string, tz: string = requestTimezone()): Date {
  return marketTime(dateStr, '00:00', tz);
}

/** The market wall-clock "HH:mm" of an instant. */
export function slotClockLabel(instant: Date | string | number, tz: string = requestTimezone()): string {
  return marketClock(instant, tz);
}
