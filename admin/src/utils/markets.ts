/**
 * Parsing for the admin markets console (M-06b).
 * GET /admin/markets answers { data: AdminMarketView[] } — every market in the store,
 * drafts included, each with the config version in force; `config` is null until a
 * market's first config version exists. A row is only usable with a string id.
 */

export interface AdminMarket {
  id: string;
  country: string;
  operatorId: string;
  status: string;
  configVersion: number | null;
  currencyCode: string | null;
  currencyExponent: number | null;
  timezone: string | null;
  defaultLocale: string | null;
  enabledLocales: string[];
  ambulance: string | null;
  operatedBy: string | null;
}

export const MARKET_STATUS_LABELS_AR: Record<string, string> = {
  live: 'مباشر',
  pilot: 'تجريبي (بايلوت)',
  internal_test: 'اختبار داخلي',
  draft: 'مسودة',
  suspended: 'موقوف',
};

export function marketStatusLabel(status: string): string {
  return MARKET_STATUS_LABELS_AR[status] ?? status;
}

/**
 * The statuses the backend SERVES: MarketContextMiddleware honours an x-market hint
 * only for these (anything else answers 400 market_not_available), so the shell
 * switcher may offer exactly these — never a draft or a suspended market.
 */
export const SERVED_MARKET_STATUSES: ReadonlySet<string> = new Set(['live', 'pilot', 'internal_test']);

export function servedMarkets(rows: AdminMarket[]): AdminMarket[] {
  return rows.filter((row) => SERVED_MARKET_STATUSES.has(row.status) && /^[A-Z]{2}$/.test(row.id));
}

type Raw = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const textOrNull = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
const numOrNull = (v: unknown) => (typeof v === 'number' ? v : null);

export function parseAdminMarket(raw: unknown): AdminMarket | null {
  const r = (raw && typeof raw === 'object' ? raw : null) as Raw | null;
  if (!r || typeof r.id !== 'string') return null;
  const config = (r.config && typeof r.config === 'object' ? r.config : null) as Raw | null;
  const currency = (config?.currency && typeof config.currency === 'object' ? config.currency : null) as Raw | null;
  const locales = (config?.locales && typeof config.locales === 'object' ? config.locales : null) as Raw | null;
  const emergency = (config?.emergency_numbers && typeof config.emergency_numbers === 'object' ? config.emergency_numbers : null) as Raw | null;
  const branding = (config?.branding && typeof config.branding === 'object' ? config.branding : null) as Raw | null;
  return {
    id: r.id,
    country: text(r.country),
    operatorId: text(r.operator_id),
    status: text(r.status),
    configVersion: numOrNull(r.config_version),
    currencyCode: textOrNull(currency?.code),
    currencyExponent: numOrNull(currency?.exponent),
    timezone: textOrNull(config?.timezone),
    defaultLocale: textOrNull(locales?.default),
    enabledLocales: Array.isArray(locales?.enabled) ? locales.enabled.filter((x): x is string => typeof x === 'string') : [],
    ambulance: textOrNull(emergency?.ambulance),
    operatedBy: textOrNull(branding?.operated_by),
  };
}

export function parseAdminMarkets(raw: unknown): AdminMarket[] {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Raw;
  const data = Array.isArray(r.data) ? r.data : Array.isArray(raw) ? raw : [];
  return data.map(parseAdminMarket).filter((x): x is AdminMarket => x !== null);
}
