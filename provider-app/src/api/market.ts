/**
 * Market config — blueprint step 9 / M-07 (provider-app).
 *
 * The provider app never asked the backend which market it operates in: every call went
 * out with no market hint, so the server always resolved the launch market (SA) for it.
 * At startup the app now fetches the server-resolved market (GET /config/market, the
 * same public client view the patient clients read) and the API client (./client) sends
 * it as the `x-market` hint on every call. The server validates the hint (an unserved
 * market answers 400) and still resolves the request's market itself.
 *
 * Failure rule (identical to patient-app's market module): any problem — offline, a
 * non-200, a body that does not match the client-view shape — keeps the launch-market
 * view below, which is exactly the behaviour the app shipped with. A market fetch can
 * never break startup, and a malformed body can never install a half-valid market.
 */
import { API_BASE } from '../constants';

/** The subset of the /config/market client view this app consumes today. */
export interface EmergencyNumbers { ambulance: string; police: string; fire: string; unified?: string }

export interface MarketView {
  market_id: string;
  country: string;
  currency_code: string;
  phone_dial: string;
  timezone: string;
  emergency_numbers: EmergencyNumbers;
  /** National-number validation from the market config (pattern without the dial code/trunk). */
  phone_pattern?: string;
  trunk_prefix?: string;
}

/** The launch market, value-for-value the defaults this app shipped with. */
export const SA_MARKET_VIEW: MarketView = {
  market_id: 'SA',
  country: 'SA',
  currency_code: 'SAR',
  phone_dial: '+966',
  timezone: 'Asia/Riyadh',
  emergency_numbers: { ambulance: '997', police: '999', fire: '998', unified: '911' },
  phone_pattern: '^5\\d{8}$',
  trunk_prefix: '0',
};

/** Display label for a currency in this app's two languages; unknown codes show as the code itself. */
export function currencyLabel(ar: boolean, code: string = currentMarketView().currency_code): string {
  if (code === 'SAR') return ar ? 'ر.س' : 'SAR';
  if (code === 'EGP') return ar ? 'ج.م' : 'EGP';
  return code;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * Validate an unknown body against the client-view shape (mirrors patient-app's
 * parseMarketView for the fields consumed here). Returns null on any mismatch.
 */
export function parseMarketView(body: unknown): MarketView | null {
  if (!isRecord(body)) return null;
  const currency = body.currency;
  const phone = body.phone;
  if (!isRecord(currency) || !isRecord(phone)) return null;
  const { market_id, country } = body;
  const code = currency.code;
  const dial = phone.default_dial;
  if (!isNonEmptyString(market_id) || !isNonEmptyString(country)) return null;
  if (!isNonEmptyString(code) || !/^[A-Z]{3}$/.test(code)) return null;
  if (!isNonEmptyString(dial) || !/^\+\d{1,4}$/.test(dial)) return null;
  const timezone = isNonEmptyString(body.timezone) ? body.timezone : SA_MARKET_VIEW.timezone;
  const em = isRecord(body.emergency_numbers) ? body.emergency_numbers : {};
  const num = (v: unknown, fallback: string) => (typeof v === 'string' && /^\d{2,6}$/.test(v) ? v : fallback);
  const emergency_numbers: EmergencyNumbers = {
    ambulance: num(em.ambulance, SA_MARKET_VIEW.emergency_numbers.ambulance),
    police: num(em.police, SA_MARKET_VIEW.emergency_numbers.police),
    fire: num(em.fire, SA_MARKET_VIEW.emergency_numbers.fire),
    ...(typeof em.unified === 'string' && /^\d{2,6}$/.test(em.unified) ? { unified: em.unified } : {}),
  };
  return {
    market_id, country, currency_code: code, phone_dial: dial, timezone, emergency_numbers,
    phone_pattern: isNonEmptyString(phone.national_number_pattern) ? phone.national_number_pattern : undefined,
    trunk_prefix: typeof phone.trunk_prefix === 'string' ? phone.trunk_prefix : undefined,
  };
}

/**
 * The market view in effect in this process: the launch view until a fetch applies the
 * server-resolved one. The API client reads it for the `x-market` hint — the header
 * always names the market in effect, never a stale or guessed value.
 */
let activeView: MarketView = SA_MARKET_VIEW;

/** The market view in effect now (the launch view until a fetch applies another). */
export function currentMarketView(): MarketView {
  return activeView;
}

/** The `x-market` hint for the next API call: the market in effect now. */
export function currentMarketId(): string {
  return activeView.market_id;
}

/** Install a validated view as the market in effect. Returns what was applied. */
export function applyMarketView(view: MarketView): MarketView {
  activeView = view;
  return view;
}

type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  json: () => Promise<unknown>;
}>;

/**
 * Fetch + validate + apply the server-resolved market. Never throws: on any failure the
 * current view stays (the SA launch view until a fetch succeeds). Returns the view in
 * effect after the attempt.
 */
export async function loadMarketConfig(fetchImpl?: FetchLike): Promise<MarketView> {
  try {
    const doFetch: FetchLike = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    if (typeof doFetch !== 'function') return activeView;
    const res = await doFetch(`${API_BASE}/config/market`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return activeView;
    const view = parseMarketView(await res.json());
    if (!view) return activeView;
    return applyMarketView(view);
  } catch {
    return activeView;
  }
}
