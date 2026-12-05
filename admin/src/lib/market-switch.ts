/**
 * The admin shell's market selection (M-06b): a per-admin VIEW preference kept in this
 * browser only (the calendar preference in utils/dates is the precedent). When a market
 * is selected, adminFetch attaches `x-market: <id>` to every admin API call and the BFF
 * forwards it, so the backend resolves that market for the request — the M-05 report
 * layer (reports / analytics / finance) follows it, because those reads scope by the
 * request's resolved market. When nothing is selected, NO header is sent and the
 * backend keeps resolving the launch market: today's behaviour, byte for byte.
 * The selection is only ever written from the served-markets list (utils/markets
 * servedMarkets): the middleware refuses a hint naming an unserved market with a 400,
 * so offering drafts here would break every admin call, not just one screen.
 */

export const MARKET_HEADER = 'x-market';
const STORAGE_KEY = 'nabd-admin-market';
const MARKET_ID = /^[A-Z]{2}$/;

export function getMarketSelection(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value && MARKET_ID.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function setMarketSelection(id: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (id && MARKET_ID.test(id)) window.localStorage.setItem(STORAGE_KEY, id);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode: the selection simply does not persist */
  }
}

/** The header value adminFetch sends for the current selection, or null to send nothing. */
export function marketSelectionHeader(): string | null {
  return getMarketSelection();
}

/**
 * Drop a stored selection the backend no longer serves (the market was suspended or
 * removed after it was picked): left in place it would make the middleware 400 every
 * admin request. Returns the surviving selection (null when cleared or never set).
 */
export function pruneMarketSelection(servedIds: ReadonlySet<string>): string | null {
  const current = getMarketSelection();
  if (current && !servedIds.has(current)) {
    setMarketSelection(null);
    return null;
  }
  return current;
}
