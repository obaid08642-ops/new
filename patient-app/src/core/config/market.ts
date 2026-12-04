/**
 * Market config — blueprint step 9 (patient-app slice 1).
 *
 * The app used to hard-code the launch market in ConfigManager (country SA, currency SAR,
 * phone code +966). Those values are now the FALLBACK, not the source: at startup the app
 * asks the backend for the server-resolved market (GET /config/market, the same client
 * view patient-web reads) and patches ConfigManager with the answer — country, currency
 * and phone dial code follow the market the server resolved for this device.
 *
 * Failure rule (same as patient-web's market defaults): any problem — offline, a non-200,
 * a body that does not match the client-view shape — keeps the launch-market defaults
 * below, which are exactly the values the app shipped with. A market fetch can never
 * break startup, and a malformed body can never patch a half-valid market into config.
 *
 * M-07: this module also holds the market view IN EFFECT in this process, and the API
 * clients (utils/api.ts, services/HttpClient.ts) read it for the `x-market` hint on
 * every call. The header always names the market in effect — the launch market until a
 * fetch applies the server-resolved one — never a stale or guessed value. The server
 * validates the hint (an unserved market answers 400) and still resolves the request's
 * market itself; the applied view only ever comes from the server's own answer, so the
 * hint is always a served market.
 */
import { applyRemoteConfig, config } from './ConfigManager';

/** The subset of the /config/market client view this app consumes today. */
export interface MarketView {
  market_id: string;
  country: string;
  currency_code: string;
  phone_dial: string;
}

/** The launch market, value-for-value what ConfigManager hard-coded before this module. */
export const SA_MARKET_VIEW: MarketView = {
  market_id: 'SA',
  country: 'SA',
  currency_code: 'SAR',
  phone_dial: '+966',
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * Validate an unknown body against the client-view shape (mirrors patient-web's
 * market-defaults schema for the fields consumed here). Returns null on any mismatch.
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
  return { market_id, country, currency_code: code, phone_dial: dial };
}

/**
 * The market view in effect in this process: the launch view until a fetch applies the
 * server-resolved one (M-07). Kept in step with ConfigManager's defaults by
 * applyMarketView / loadMarketConfig — the two never disagree.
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

/** Patch ConfigManager's market defaults from a validated view. Returns what was applied. */
export function applyMarketView(view: MarketView): MarketView {
  activeView = view;
  applyRemoteConfig({
    defaultCountry: view.country,
    defaultCurrency: view.currency_code,
    defaultPhoneCode: view.phone_dial,
    // M-08 (F-2): the supported list names only backend-served markets — the launch
    // market plus the market the server just resolved for this device.
    supportedCountries: Array.from(new Set([SA_MARKET_VIEW.country, view.country])),
  });
  return view;
}

type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  json: () => Promise<unknown>;
}>;

/**
 * Fetch + validate + apply the server-resolved market. Never throws: on any failure the
 * current defaults stay (the SA launch values until a fetch succeeds). Returns the view
 * in effect after the attempt.
 */
export async function loadMarketConfig(fetchImpl?: FetchLike): Promise<MarketView> {
  const current: MarketView = {
    market_id: config.defaultCountry === SA_MARKET_VIEW.country ? SA_MARKET_VIEW.market_id : config.defaultCountry,
    country: config.defaultCountry,
    currency_code: config.defaultCurrency,
    phone_dial: config.defaultPhoneCode,
  };
  // The market in effect is whatever the config defaults say (a remote-config patch can
  // move them without this module); the hint state follows before the fetch is attempted.
  activeView = current;
  try {
    const doFetch: FetchLike = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    if (typeof doFetch !== 'function') return current;
    const res = await doFetch(`${config.apiBaseUrl}/config/market`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return current;
    const view = parseMarketView(await res.json());
    if (!view) return current;
    return applyMarketView(view);
  } catch {
    return current;
  }
}
