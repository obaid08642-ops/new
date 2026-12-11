import { backendOrigin, listItems } from "@/lib/sitemap";
import { publicReadSignal } from "@/lib/api/public-timeout";

export const LLMS_LOCALES = ["ar", "en", "ur", "hi", "bn", "fil"] as const;
export type LlmsLocale = (typeof LLMS_LOCALES)[number];

export function siteOriginForLlms() {
  return (process.env.NEXT_PUBLIC_SITE_ORIGIN || "https://nabd.plus").replace(/\/$/, "");
}

/** GET a backend list; throws on failure so the route keeps its last good copy. */
export async function backendList<T>(path: string, revalidate = 21600, market: "SA" | "EG" = "SA"): Promise<T[]> {
  const scoped = market === "SA" ? path : `${path}${path.includes("?") ? "&" : "?"}market=${market}`;
  const res = await fetch(`${backendOrigin()}/api/v1${scoped}`, { signal: publicReadSignal(), next: { revalidate }, headers: { Accept: "application/json" } } as RequestInit);
  if (!res.ok) throw new Error(`llms_feed_${res.status}:${scoped}`);
  return listItems<T>(await res.json());
}

/** "[label](ar url) · [en](…) · … · [fil](…)" for a locale-less path. */
export function sixLocaleLinks(label: string, path: string) {
  return localeLinks(label, path, LLMS_LOCALES);
}

/**
 * "- [label]({first} url) · [en](…)" for exactly the locales the page declares. Entity detail
 * content exists in Arabic and English only, so entity lines list ar/en — the same set the page
 * and the sitemap declare — never all six.
 */
export function localeLinks(label: string, path: string, langs: readonly string[], origin?: string) {
  const o = origin ?? siteOriginForLlms();
  const clean = label.replace(/[[\]\n|]/g, " ").trim() || path;
  const [first, ...rest] = langs.length ? langs : ["ar"];
  return `- [${clean}](${o}/${first}${path})${rest.map((l) => ` · [${l}](${o}/${l}${path})`).join("")}`;
}

export const cell = (v: unknown) => String(v ?? "").replace(/[|\n\r]+/g, " ").trim();
