/**
 * Market config — blueprint step 9 (patient-app slice 1).
 *
 * The app used to hard-code the launch market in ConfigManager (country SA, currency SAR,
 * phone code +966). Those values are now the FALLBACK, not the source: at startup the app
 * asks the backend for the server-resolved market (GET /config/market, the same client
 * view patient-web reads) and patches ConfigManager with the answer — country, currency
 * and phone dial code follow the market the server resolved for this device,
 * and (since A-46) so does the market's time zone.
 *
 * Failure rule (same as patient-web's market defaults): any problem — offline, a non-200,
 * a body that does not match the client-view shape — keeps the launch-market defaults
 * below, which are exactly the values the app shipped with. A market fetch can never
 * break startup, and a malformed body can never patch a half-valid market into config.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { applyRemoteConfig, config } from './ConfigManager';

export const MARKET_CHOICE_STORAGE_KEY = '@nabdah_market_choice';

/** A stored choice is an ISO2 market id or nothing; anything else is ignored, never sent. */
export function parseMarketChoice(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(v) ? v : null;
}

/** The market's emergency numbers, as the backend client view carries them. */
export interface EmergencyNumbers {
  ambulance: string;
  police: string;
  fire: string;
  unified?: string;
}

/** The subset of the /config/market client view this app consumes today. */
export interface MarketView {
  market_id: string;
  country: string;
  currency_code: string;
  phone_dial: string;
  timezone: string;
  emergency_numbers: EmergencyNumbers;
  /** EG-4: served markets for the picker (launch market only until the backend answers). */
  available_markets?: string[];
  /** EG-4: locales the resolved market serves (Egypt: ar/en). */
  locales?: string[];
}

/** The launch market, value-for-value what ConfigManager hard-coded before this module. */
export const SA_MARKET_VIEW: MarketView = {
  market_id: 'SA',
  country: 'SA',
  currency_code: 'SAR',
  phone_dial: '+966',
  timezone: 'Asia/Riyadh',
  emergency_numbers: { ambulance: '997', police: '999', fire: '998', unified: '911' },
  available_markets: ['SA'],
  locales: ['ar', 'en', 'ur', 'hi', 'bn', 'fil'],
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

const isEmergencyNumber = (v: unknown): v is string => typeof v === 'string' && /^\d{2,6}$/.test(v);

/**
 * The emergency block of a client-view body. A body from an older backend (or with any
 * malformed field) keeps the launch market's whole block: a half-valid set of emergency
 * numbers is worse than the known launch set, and a bad block never fails the whole view.
 */
export function parseEmergencyNumbers(raw: unknown): EmergencyNumbers {
  if (isRecord(raw) && isEmergencyNumber(raw.ambulance) && isEmergencyNumber(raw.police) && isEmergencyNumber(raw.fire)
    && (raw.unified === undefined || isEmergencyNumber(raw.unified))) {
    return {
      ambulance: raw.ambulance,
      police: raw.police,
      fire: raw.fire,
      ...(raw.unified !== undefined ? { unified: raw.unified } : {}),
    };
  }
  return { ...SA_MARKET_VIEW.emergency_numbers };
}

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
  const timezone = body.timezone;
  if (!isNonEmptyString(market_id) || !isNonEmptyString(country)) return null;
  if (!isNonEmptyString(code) || !/^[A-Z]{3}$/.test(code)) return null;
  if (!isNonEmptyString(dial) || !/^\+\d{1,4}$/.test(dial)) return null;
  if (!isNonEmptyString(timezone)) return null;
  const available = Array.isArray(body.available_markets)
    ? body.available_markets
        .map((m) => (isRecord(m) ? parseMarketChoice(m.market_id) : null))
        .filter((m): m is string => m !== null)
    : [];
  const localesRaw = isRecord(body.locales) && Array.isArray(body.locales.enabled)
    ? body.locales.enabled.filter((l): l is string => isNonEmptyString(l))
    : [];
  return {
    market_id, country, currency_code: code, phone_dial: dial, timezone,
    emergency_numbers: parseEmergencyNumbers(body.emergency_numbers),
    available_markets: available.length ? Array.from(new Set(available)) : [market_id],
    locales: localesRaw.length ? localesRaw : ['ar', 'en', 'ur', 'hi', 'bn', 'fil'],
  };
}

/** The emergency numbers in effect: the launch market's until a fetched view replaces them. */
let activeEmergencyNumbers: EmergencyNumbers = { ...SA_MARKET_VIEW.emergency_numbers };

/** The emergency numbers of the market in effect (a copy; callers cannot mutate the state). */
export function currentEmergencyNumbers(): EmergencyNumbers {
  return { ...activeEmergencyNumbers };
}

/** Patch ConfigManager's market defaults from a validated view. Returns what was applied. */
export function applyMarketView(view: MarketView): MarketView {
  applyRemoteConfig({
    defaultCountry: view.country,
    defaultCurrency: view.currency_code,
    defaultPhoneCode: view.phone_dial,
    defaultTimezone: view.timezone,
    // M-08 (F-2): the supported list names only backend-served markets — the launch
    // market plus the market the server just resolved for this device.
    supportedCountries: Array.from(new Set([SA_MARKET_VIEW.country, view.country])),
    availableMarkets: view.available_markets?.length ? view.available_markets : [view.market_id],
    marketLocales: view.locales?.length ? view.locales : ['ar', 'en', 'ur', 'hi', 'bn', 'fil'],
  });
  activeEmergencyNumbers = { ...view.emergency_numbers };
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
    timezone: config.defaultTimezone,
    emergency_numbers: currentEmergencyNumbers(),
    available_markets: config.availableMarkets,
    locales: config.marketLocales,
  };
  try {
    // EG-4: restore the explicit choice before asking, so it rides as the hint and
    // beats account/IP; with no choice no hint is sent and the server resolves
    // account > trusted IP > Egypt default (Saudi fallback until Egypt is served).
    if (config.marketChoice === null) {
      const stored = parseMarketChoice(await AsyncStorage.getItem(MARKET_CHOICE_STORAGE_KEY).catch(() => null));
      if (stored) applyRemoteConfig({ marketChoice: stored });
    }
    const doFetch: FetchLike = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    if (typeof doFetch !== 'function') return current;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (config.marketChoice) headers['x-market'] = config.marketChoice;
    const res = await doFetch(`${config.apiBaseUrl}/config/market`, { headers });
    if (!res.ok) return current;
    const view = parseMarketView(await res.json());
    if (!view) return current;
    return applyMarketView(view);
  } catch {
    return current;
  }
}

/**
 * EG-4 country picker: persist an explicit choice (or null = automatic), apply it
 * immediately by re-reading the server-resolved market, and return the view in
 * effect. Account stamping is the caller's job (SettingsViews via apiFetch, which
 * carries the session); this module stays session-free. Never throws.
 */
export async function setMarketChoice(choice: string | null, fetchImpl?: FetchLike): Promise<MarketView> {
  const value = parseMarketChoice(choice);
  applyRemoteConfig({ marketChoice: value });
  try {
    if (value) await AsyncStorage.setItem(MARKET_CHOICE_STORAGE_KEY, value);
    else await AsyncStorage.removeItem(MARKET_CHOICE_STORAGE_KEY);
  } catch { /* the in-memory choice still applies for this session */ }
  return loadMarketConfig(fetchImpl);
}
