/**
 * EG-4 country choice (patient-web): the explicit market the user picked.
 *
 * Precedence is choice > account > trusted IP > Egypt default (Saudi fallback until
 * Egypt is served), resolved by the BACKEND. The client's whole job is to carry the
 * explicit choice - and only the explicit choice - as the `x-market` hint: with no
 * choice stored, no hint is sent and the server resolves account/IP/default itself.
 * Sending the resolved/default market as a hint (the old app behaviour) would pin
 * every visitor to the first market they ever resolved and defeat account/IP.
 *
 * The choice lives in a cookie (like the theme choice, app/theme.ts) so server
 * components and the BFF proxy can forward it, mirrored to localStorage for the
 * settings UI. Clearing it ("Automatic") removes both.
 */
import { readSessionHintFromDocument } from "@/lib/auth/session-hint";

export const MARKET_CHOICE_COOKIE = "nabd.market";
export const MARKET_CHOICE_STORAGE_KEY = MARKET_CHOICE_COOKIE;
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** A stored choice is an ISO2 market id or nothing; anything else is ignored, never sent. */
export function parseMarketChoice(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(v) ? v : null;
}

export function marketChoiceFromCookieHeader(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = header.match(new RegExp(`(?:^|; )${MARKET_CHOICE_COOKIE.replace(".", "\\.")}=([A-Za-z]{2})(?:;|$)`));
  return parseMarketChoice(m?.[1]);
}

/** Client-side read (settings UI). Cookie first - it is what the server forwards. */
export function readMarketChoice(): string | null {
  try {
    return marketChoiceFromCookieHeader(document.cookie)
      ?? parseMarketChoice(window.localStorage.getItem(MARKET_CHOICE_STORAGE_KEY));
  } catch {
    return null;
  }
}

/** Persist an explicit choice, or clear it with null ("Automatic"). */
export function saveMarketChoice(choice: string | null): void {
  const value = parseMarketChoice(choice);
  try {
    if (value) window.localStorage.setItem(MARKET_CHOICE_STORAGE_KEY, value);
    else window.localStorage.removeItem(MARKET_CHOICE_STORAGE_KEY);
  } catch {
    /* no storage (private mode): the cookie below still carries the choice */
  }
  document.cookie = value
    ? `${MARKET_CHOICE_COOKIE}=${value}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`
    : `${MARKET_CHOICE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Stamp the choice on the signed-in account (PUT/PATCH /config/market/choice) so it
 * follows the user to a new device, where it resolves as the `account` candidate.
 * Fire-and-forget like syncProfileLocale: only with a signed-in session, never
 * blocking or failing the picker - the device choice already applies here.
 */
export function syncAccountMarket(choice: string | null): void {
  try {
    if (readSessionHintFromDocument()?.kind !== "user") return;
    void fetch("/api/patient/config/market/choice", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        "idempotency-key": globalThis.crypto?.randomUUID?.() ?? `market-${Date.now()}`,
      },
      body: JSON.stringify({ market_id: parseMarketChoice(choice) }),
      credentials: "same-origin",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* the sync never breaks the country switch itself */
  }
}
