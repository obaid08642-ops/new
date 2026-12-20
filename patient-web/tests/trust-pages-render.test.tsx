import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * SEO Phase 4 / G-7 — the trust pages rendered with the REAL message files.
 * The translator below is backed by messages/*.json themselves (loaded via vi.hoisted),
 * so a wrong or missing copy key fails here instead of silently rendering nothing:
 * the section loops in TrustPage are driven by t.has(), and this is what proves the
 * sections, the source list, the contact actions and the trust navigation all appear,
 * with exactly one H1 per page.
 */
const hoisted = await vi.hoisted(async () => {
  const ar = (await import("@/messages/ar.json")).default;
  const en = (await import("@/messages/en.json")).default;
  const ur = (await import("@/messages/ur.json")).default;
  const hi = (await import("@/messages/hi.json")).default;
  const bn = (await import("@/messages/bn.json")).default;
  const fil = (await import("@/messages/fil.json")).default;
  return {
    messages: { ar, en, ur, hi, bn, fil } as Record<string, any>,
    requestedLocale: "en",
  };
});

function makeTranslator(locale: string, namespace: string) {
  const root: any = hoisted.messages[locale]?.[namespace] ?? {};
  const resolve = (key: string) => key.split(".").reduce((o: any, part: string) => (o && typeof o === "object" ? o[part] : undefined), root);
  const fn: any = (key: string) => {
    const value = resolve(key);
    if (typeof value !== "string") throw new Error(`missing message ${namespace}.${key} for ${locale}`);
    return value;
  };
  fn.has = (key: string) => resolve(key) !== undefined;
  fn.rich = fn;
  return fn;
}

vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn(async (arg: any) => {
    if (typeof arg === "string") return makeTranslator(hoisted.requestedLocale, arg);
    return makeTranslator(arg.locale, arg.namespace);
  }),
  setRequestLocale: vi.fn((locale: string) => {
    hoisted.requestedLocale = locale;
  }),
}));
vi.mock("@/components-next/core/core-shell", () => ({ CoreShell: ({ children }: { children: unknown }) => children }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/en/about",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import AboutPage from "@/app/[locale]/about/page";
import ContactPage from "@/app/[locale]/contact/page";
import DataSourcesPage from "@/app/[locale]/data-sources/page";
import MethodologyPage from "@/app/[locale]/methodology/page";
import EditorialPolicyPage from "@/app/[locale]/editorial-policy/page";

async function render(page: (args: { params: Promise<{ locale: string }> }) => Promise<any>, locale: string) {
  const element = (await page({ params: Promise.resolve({ locale }) })) as { type: (p: unknown) => Promise<React.ReactElement>; props: unknown };
  return renderToStaticMarkup(await element.type(element.props));
}

describe("trust pages render their real copy", () => {
  it("about (en): sections, the operator named as the legal texts name it, one H1, trust nav", async () => {
    const html = await render(AboutPage, "en");
    expect(html.match(/<h1/g)?.length).toBe(1);
    expect(html).toContain("An intermediary platform, not a medical provider");
    expect(html).toContain("operated by Nabd Medical Platform");
    expect(html).toContain("call 997 immediately");
    expect(html).toContain('href="/en/methodology"');
    expect(html).toContain('href="/en/terms"');
    expect(html).not.toContain('href="/en/about"');
  });

  it("about (ar): the Arabic operator name and sections render", async () => {
    const html = await render(AboutPage, "ar");
    expect(html).toContain("منصة نبض الطبية");
    expect(html).toContain("منصة وسيطة، لا مقدم خدمة طبية");
    expect(html).toContain('href="/ar/data-sources"');
  });

  it("contact (en): the real contact routes are linked", async () => {
    const html = await render(ContactPage, "en");
    expect(html).toContain('href="/en/support"');
    expect(html).toContain('href="/en/settings/help"');
    expect(html).toContain('href="/en/settings/privacy"');
    expect(html).toContain("answered within five working days");
  });

  it("data sources (en): every named source renders, with the insurer document dates", async () => {
    const html = await render(DataSourcesPage, "en");
    expect(html).toContain("Saudi Food and Drug Authority");
    expect(html).toContain("Insurance Authority");
    expect(html).toContain("14 October 2026");
    expect(html).toContain("Saudi Commission for Health Specialties");
    expect(html).toContain("the field stays empty");
  });

  it("methodology (en): verification, fee and update rules render", async () => {
    const html = await render(MethodologyPage, "en");
    expect(html).toContain("Nothing is published before it is checked");
    expect(html).toContain("licensed by the Saudi Central Bank");
    expect(html).toContain("generated from the live catalogue");
  });

  it("editorial policy (en): authorship, review and corrections render", async () => {
    const html = await render(EditorialPolicyPage, "en");
    expect(html).toContain("Medical articles are written by verified doctors");
    expect(html).toContain("not a substitute for a consultation");
    expect(html).toContain('href="/en/contact"');
  });

  it("a page in every locale renders its own title (no missing copy anywhere)", async () => {
    const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    for (const locale of ["ar", "en", "ur", "hi", "bn", "fil"]) {
      const html = unescape(await render(AboutPage, locale));
      expect(html).toContain(hoisted.messages[locale].PublicLanding.about.title);
      expect(html).toContain(hoisted.messages[locale].PublicLanding.about.s3Body);
    }
  });
});
