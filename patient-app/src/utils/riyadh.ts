/**
 * Slot times of labs, radiology and home care are Riyadh clock time (UTC+3 all year, no daylight saving), backend common/riyadh-slots.ts:
 * `start` / `end` / `id` are real instants (ISO UTC), `label` is the Riyadh "HH:mm" of `start`, and the `date=YYYY-MM-DD` of a request is the Riyadh calendar day.
 * So a picker must show the instant in Riyadh and ask for the Riyadh day, whatever the time zone of the browser or the server render is.
 *
 * Riyadh is a fixed UTC+3, so a Riyadh wall clock is the instant moved by three hours and read as UTC: format the result with `timeZone: "UTC"`.
 *
 * Since A-46 (finding F-7, client half) the general helpers below take the market time zone explicitly:
 * the backend cuts windows and slots by the REQUEST market's zone (backend common/market-slots.ts), so a
 * picker serving another market must show and ask for that market's day. The market* helpers compute the
 * wall clock through Intl (a daylight-saving zone works); the riyadh* helpers are the launch-market
 * instance of them — same signatures, same results. Callers pass the zone the server resolved for the
 * market (patient-app: ConfigManager.defaultTimezone, patched by core/config/market.ts at startup;
 * patient-web: getMarketConfig() on the server, or a zone handed down from it).
 */
export const RIYADH_OFFSET_MS = 3 * 3600_000;

/** The launch market's IANA time zone — the zone the riyadh* helpers pin. */
export const SA_TIME_ZONE = "Asia/Riyadh";

/** The instant moved so that its UTC fields read as the wall clock in `timeZone`. Format it with `timeZone: "UTC"`. */
export function marketWall(instant: Date | string | number, timeZone: string): Date {
  const d = new Date(instant);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(d);
  const get = (t: string) => Number(parts.find((x) => x.type === t)?.value ?? 0);
  const ms = ((d.getTime() % 1000) + 1000) % 1000;
  return new Date(Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second")) + ms);
}

/** The calendar day (YYYY-MM-DD) of an instant in `timeZone`. */
export function marketDayKey(instant: Date | string | number, timeZone: string): string {
  return marketWall(instant, timeZone).toISOString().slice(0, 10);
}

/** The next `n` calendar days in `timeZone` (today first) as YYYY-MM-DD. */
export function marketDays(now: Date, n: number, timeZone: string): string[] {
  const t = marketWall(now, timeZone);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + i)).toISOString().slice(0, 10));
}

/** An instant inside the given market day (12:00 there), for a day label: format with `marketWall` and `timeZone: "UTC"`. */
export function marketNoon(day: string, timeZone: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d, 12, 0, 0);
  const offsetAt = (at: number) => marketWall(at, timeZone).getTime() - Math.floor(at / 1000) * 1000;
  let guess = wall - offsetAt(wall);
  guess = wall - offsetAt(guess); // once more: the offset at the real instant (daylight-saving edges)
  return new Date(guess);
}

/** The instant moved so that its UTC fields read as the Riyadh wall clock. Format it with `timeZone: "UTC"`. */
export function riyadhWall(instant: Date | string | number): Date {
  return marketWall(instant, SA_TIME_ZONE);
}

/** The Riyadh calendar day (YYYY-MM-DD) of an instant. */
export function riyadhDayKey(instant: Date | string | number): string {
  return marketDayKey(instant, SA_TIME_ZONE);
}

/** The next `n` Riyadh calendar days (today first) as YYYY-MM-DD. */
export function riyadhDays(now: Date, n: number): string[] {
  return marketDays(now, n, SA_TIME_ZONE);
}

/** An instant inside the given Riyadh day (12:00 there), for a day label: format with `riyadhWall` and `timeZone: "UTC"`. */
export function riyadhNoon(day: string): Date {
  return marketNoon(day, SA_TIME_ZONE);
}
