import { readPublicEntity } from "@/lib/api/public-read";
import { PublicDataUnavailableError } from "@/lib/api/public-unavailable";
import { patientApiUrl } from "@/lib/api/patient-api-url";
import { publicReadSignal } from "@/lib/api/public-timeout";
import { parseMarketChoice } from "@/lib/market/market-choice";

/** The policies the patient site shows (D-38): terms, privacy, the cancellation and refund policy, the telehealth consent. */
export type PolicyKey = "patient_terms" | "privacy_policy" | "refund_policy" | "telehealth_consent";
export type LegalPolicy = { content?: string | null; version?: string | number | null; effective_date?: string | null; market_id?: string | null };

/** The launch market: its legal texts are the shared, cached public read every visitor gets by default. */
export const LAUNCH_LEGAL_MARKET = "SA";

/**
 * A policy of the legal service (`GET /legal/policy/:key?lang=`, public) for a page language: the service holds Arabic and
 * English, every other language reads the English text. 4xx (no such policy): `null`; no answer or 5xx: throws (public-read.ts).
 *
 * Market scoping (A-48 web half): legal texts belong to one market, and the backend resolves that market from the
 * `x-market` hint. The shared cached read sends no hint, so it can only ever answer for the launch market. When the
 * visitor explicitly chose another market, the read is personal instead: `x-market` rides along, nothing enters the
 * shared data cache (a cached launch-market text must never answer another market), and an answer stamped for a
 * different market is refused (`null`) rather than shown. A market with no published text of its own - Egypt while it
 * is still draft/unserved - therefore gets an honest not-found, never the Saudi text.
 */
export async function readLegalPolicy(key: PolicyKey | (string & {}), locale: string, market?: string | null) {
  const lang = locale === "ar" ? "ar" : "en";
  // The server-side API base like every other server read (NABD_API_BASE_URL): the live gate reads its own backend.
  const url = patientApiUrl(`/legal/policy/${encodeURIComponent(key)}?lang=${lang}`);
  const choice = parseMarketChoice(market);
  if (!choice || choice === LAUNCH_LEGAL_MARKET) return readPublicEntity<LegalPolicy>(url, 3600);
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/json", "x-market": choice }, cache: "no-store", signal: publicReadSignal() });
  } catch {
    throw new PublicDataUnavailableError(url);
  }
  if (res.status >= 500) throw new PublicDataUnavailableError(url);
  if (!res.ok) return null;
  const policy = (await res.json().catch(() => null)) as LegalPolicy | null;
  if (!policy || policy.market_id !== choice) return null;
  return policy;
}
