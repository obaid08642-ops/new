import { describe, expect, it, vi } from "vitest";
import ar from "@/messages/ar.json";
import bn from "@/messages/bn.json";
import en from "@/messages/en.json";
import fil from "@/messages/fil.json";
import hi from "@/messages/hi.json";
import ur from "@/messages/ur.json";
import { FEATURE_PAGES } from "@/lib/seo/feature-pages";

/**
 * Public title/description uniqueness guard (seo.md 14.1 "duplicate title" +
 * the 14.6 release-gate leg "metadata is unique and accurate").
 *
 * The per-page metadata suites assert that each page HAS a title, a canonical
 * and hreflang; nothing asserted that two different public pages do not ship
 * the SAME title (or description) in a locale — the classic duplicate-title
 * defect. This suite calls the real `generateMetadata` of every statically
 * enumerable public page with the REAL message files (next-intl is mocked to
 * resolve keys against `messages/*.json`, not to echo keys back), and fails
 * when two pages share a title or a description within one locale, or when a
 * page's title/description comes back empty.
 *
 * Scope: pages whose metadata depends only on the locale (hubs, listings,
 * legal/info pages, the home page, the articles index) plus the feature
 * pages, whose slugs are a fixed in-repo list. Entity pages are out of scope
 * by construction: their titles are built from the entity's own record and
 * are asserted per template by `entity-pages-seo`.
 */

const MESSAGES: Record<string, Record<string, unknown>> = {
  ar: ar as Record<string, unknown>,
  bn: bn as Record<string, unknown>,
  en: en as Record<string, unknown>,
  fil: fil as Record<string, unknown>,
  hi: hi as Record<string, unknown>,
  ur: ur as Record<string, unknown>,
};
const LOCALES = Object.keys(MESSAGES);

let currentLocale = "ar";

function resolveKey(locale: string, namespace: string | undefined, key: string): string {
  let node: unknown = MESSAGES[locale];
  const parts = (namespace ? `${namespace}.${key}` : key).split(".");
  for (const part of parts) {
    if (node && typeof node === "object") node = (node as Record<string, unknown>)[part];
    else return parts.join(".");
  }
  // A missing key resolves to its path: the translation-parity suites own
  // missing keys; this suite owns duplicates, and two pages sharing one
  // missing key still collide here exactly as they would in production.
  return typeof node === "string" ? node : parts.join(".");
}

vi.mock("next-intl/server", () => ({
  getTranslations: async (arg?: unknown) => {
    let namespace: string | undefined;
    let locale = currentLocale;
    if (typeof arg === "string") namespace = arg;
    else if (arg && typeof arg === "object") {
      const a = arg as { namespace?: string; locale?: string };
      namespace = a.namespace;
      if (a.locale) locale = a.locale;
    }
    return (key: string) => resolveKey(locale, namespace, key);
  },
  setRequestLocale: (locale: string) => {
    currentLocale = locale;
  },
  getLocale: async () => currentLocale,
  getMessages: async () => MESSAGES[currentLocale],
}));

type MetaFn = (props: {
  params: Promise<Record<string, string>>;
}) => Promise<{ title?: unknown; description?: unknown }>;

interface PageModule {
  generateMetadata: MetaFn;
}

// Each page module types its own Props (locale, feature, slug, …); the cast
// narrows them all to the one shape this suite calls them with.
const loadPage = (p: Promise<unknown>): Promise<PageModule> =>
  p as Promise<PageModule>;

interface PageCase {
  name: string;
  load: () => Promise<PageModule>;
  params: Record<string, string>;
}

const PAGES: PageCase[] = [
  { name: "home", load: () => loadPage(import("@/app/[locale]/page")), params: {} },
  { name: "articles index", load: () => loadPage(import("@/app/[locale]/articles/page")), params: {} },
  { name: "terms", load: () => loadPage(import("@/app/[locale]/terms/page")), params: {} },
  { name: "privacy", load: () => loadPage(import("@/app/[locale]/privacy/page")), params: {} },
  { name: "refund-policy", load: () => loadPage(import("@/app/[locale]/refund-policy/page")), params: {} },
  { name: "telehealth-consent", load: () => loadPage(import("@/app/[locale]/telehealth-consent/page")), params: {} },
  { name: "provider-info", load: () => loadPage(import("@/app/[locale]/provider-info/page")), params: {} },
  { name: "medicines/compare", load: () => loadPage(import("@/app/[locale]/medicines/compare/page")), params: {} },
  { name: "specialties hub", load: () => loadPage(import("@/app/[locale]/consultations/specialties/page")), params: {} },
  { name: "diagnostics packages", load: () => loadPage(import("@/app/[locale]/diagnostics/packages/page")), params: {} },
  { name: "doctors listing", load: () => loadPage(import("@/app/[locale]/consultations/doctors/page")), params: {} },
  { name: "labs listing", load: () => loadPage(import("@/app/[locale]/diagnostics/labs/page")), params: {} },
  { name: "radiology listing", load: () => loadPage(import("@/app/[locale]/diagnostics/radiology/page")), params: {} },
  { name: "nursing catalog", load: () => loadPage(import("@/app/[locale]/nursing/catalog/page")), params: {} },
  ...FEATURE_PAGES.map((f) => ({
    name: `feature ${f.slug}`,
    load: () => loadPage(import("@/app/[locale]/features/[feature]/page")),
    params: { feature: f.slug },
  })),
];

function titleOf(meta: { title?: unknown }): string {
  const t = meta?.title;
  if (typeof t === "string") return t.trim();
  if (t && typeof t === "object") {
    const o = t as { absolute?: unknown; default?: unknown };
    return String(o.absolute ?? o.default ?? "").trim();
  }
  return "";
}

describe("public metadata uniqueness (seo.md 14.1 / 14.6)", () => {
  for (const locale of LOCALES) {
    it(`${locale}: every enumerable public page has a non-empty, unique title and description`, async () => {
      const titles = new Map<string, string>();
      const descriptions = new Map<string, string>();
      for (const page of PAGES) {
        const mod = await page.load();
        const meta = await mod.generateMetadata({
          params: Promise.resolve({ locale, ...page.params }),
        });
        const title = titleOf(meta);
        expect(title, `${page.name} (${locale}): empty title`).not.toBe("");
        const titleOwner = titles.get(title);
        expect(
          titleOwner,
          `${locale}: duplicate title "${title}" on ${titleOwner} and ${page.name}`,
        ).toBeUndefined();
        titles.set(title, page.name);

        const description = typeof meta?.description === "string" ? meta.description.trim() : "";
        expect(description, `${page.name} (${locale}): empty description`).not.toBe("");
        const descOwner = descriptions.get(description);
        expect(
          descOwner,
          `${locale}: duplicate description on ${descOwner} and ${page.name}`,
        ).toBeUndefined();
        descriptions.set(description, page.name);
      }
      expect(titles.size).toBe(PAGES.length);
    });
  }
});
