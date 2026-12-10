export type MarketResolutionSource = 'choice' | 'account' | 'ip' | 'default';

export interface MarketResolutionInput {
  /** Explicit user choice (validated X-Market hint). Invalid/unserved is an error at the caller, never a silent default. */
  choice?: string | null;
  /** Market stamped on the authenticated account, supplied only by server-side auth code — never a client header. */
  account?: string | null;
  /** Country from a trusted edge (Cloudflare cf-ipcountry) only; untrusted client headers must not be passed here. */
  ipCountry?: string | null;
  /** Markets currently served (pilot/live/internal_test). */
  served: ReadonlySet<string>;
  /** Owner decision 2026-12-10: Egypt is the coming-period default. */
  defaultMarket?: string;
  /** Safe fallback while the default market is not served yet (protects existing Saudi users). */
  fallbackMarket?: string;
}

export interface MarketResolution { market_id: string; source: MarketResolutionSource }

const ISO2 = /^[A-Z]{2}$/;
const norm = (v?: string | null): string | null => {
  const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return ISO2.test(s) ? s : null;
};

/**
 * Precedence: explicit choice > account market > IP country > Egypt default.
 * An explicit choice that is malformed or unserved returns null so the caller can 400
 * (existing behaviour: never silently default). Account/IP candidates that are unserved
 * fall through. The Egypt default applies only once Egypt is served; until then the
 * Saudi fallback keeps existing users' lists/currency intact.
 */
export function resolveMarket(input: MarketResolutionInput): MarketResolution | null {
  const choiceRaw = typeof input.choice === 'string' ? input.choice.trim() : '';
  if (choiceRaw !== '') {
    const choice = norm(choiceRaw);
    if (!choice || !input.served.has(choice)) return null;
    return { market_id: choice, source: 'choice' };
  }
  const account = norm(input.account);
  if (account && input.served.has(account)) return { market_id: account, source: 'account' };
  const ip = norm(input.ipCountry);
  if (ip && input.served.has(ip)) return { market_id: ip, source: 'ip' };
  const def = norm(input.defaultMarket ?? 'EG') ?? 'EG';
  if (input.served.has(def)) return { market_id: def, source: 'default' };
  const fallback = norm(input.fallbackMarket ?? 'SA') ?? 'SA';
  return { market_id: fallback, source: 'default' };
}

/** Trusted-edge IP country. Only honoured when ops sets TRUST_CF_IP_COUNTRY=yes (origin not directly reachable). */
export function trustedIpCountry(headers: Record<string, string | string[] | undefined>, env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.TRUST_CF_IP_COUNTRY !== 'yes') return null;
  const raw = headers['cf-ipcountry'];
  const v = (Array.isArray(raw) ? raw[0] : raw)?.trim().toUpperCase() ?? '';
  // Cloudflare uses XX (unknown) and T1 (Tor); neither names a market.
  return ISO2.test(v) && v !== 'XX' && v !== 'T1' ? v : null;
}
