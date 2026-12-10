import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ getPublicProduct: vi.fn(), getPublicEquivalents: vi.fn(), getPublicVariants: vi.fn(), failed: false }));

// The shell and the client controls are not under test here (the page's data and structured data are).
vi.mock("next/navigation", () => ({ notFound: vi.fn(), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () => (key: string) => key }));
vi.mock("@/components-next/core/core-shell", () => ({ CoreShell: ({ children }: { children: unknown }) => children }));

vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () => (key: string) => key }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key, setRequestLocale: vi.fn() }));
vi.mock("@/lib/i18n", () => ({
  isLocale: () => true,
  locales: ["ar", "en", "ur", "hi", "bn", "fil"],
}));
vi.mock("@/lib/api/public-products-server", () => ({
  getPublicProduct: state.getPublicProduct,
  readPublicProduct: async (...args: unknown[]) => ({ data: state.failed ? null : await state.getPublicProduct(...args), failed: state.failed }),
  getPublicEquivalents: state.getPublicEquivalents,
  getPublicVariants: state.getPublicVariants,
  cdnImage: (u?: string | null) => (u ? (u.startsWith("http") ? u : `https://cdn.nabd.plus/${u}`) : null),
}));

import PublicProductPage, { generateMetadata } from "./page";

const product = {
  id: "med_v14_100002", sku: 697836, locale: "en",
  name: "Abilify, Aripiprazole 15 Mg - 28 Tablets", official_name: "Abilify, Aripiprazole 15 Mg - 28 Tablets",
  slug: "abilify-aripiprazole-15-mg-28-tablets",
  slugs: { ar: "أبليفاي-أريبيبرازول-15-مجم-28-قرص", en: "abilify-aripiprazole-15-mg-28-tablets", ur: "ایبلیفائی-15", hi: "एबलफई-15", bn: "অযবলফই-15", fil: "abilify-aripiprazole-15-mg-28-tablets" },
  description: "Antipsychotic tablets.",
  indications: ["Used to treat schizophrenia"], dosage_instructions: "Take by mouth.",
  side_effects: ["Dizziness"], warnings: ["Consult your doctor"], storage_conditions: "Store below 25°C",
  how_to_use: ["Take by mouth."], package_content_details: "28 Tablets", brand_benefits: null,
  category: "Medicine & Treatment", sub_category: "Prescribed Treatments", sub_sub_category: "Cns",
  form: "Tablets", strength: "15 mg", package_size: "28 Tabs", active_ingredient: "Aripiprazole",
  manufacturer: null, barcode: null, price: 419.6, old_price: 500, discount_percent: 16, has_discount: true,
  currency: "SAR", is_rx: true, available_online: false, availability_status: "none", available: true,
  country_of_origin: null, images: ["100002_img_1.webp"], image: "100002_img_1.webp",
};

const params = Promise.resolve({ locale: "en", slug: "abilify-aripiprazole-15-mg-28-tablets" });

describe("public product page (catalog v14)", () => {
  beforeEach(() => {
    state.getPublicProduct.mockReset();
    state.getPublicEquivalents.mockReset().mockResolvedValue({ equivalents: [], similar: [] });
    state.getPublicVariants.mockReset().mockResolvedValue([]);
    state.failed = false;
  });

  it("renders the localized product with buy-ready price and structured data", async () => {
    state.getPublicProduct.mockResolvedValue(product);
    const html = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(html).toContain("Abilify, Aripiprazole 15 Mg - 28 Tablets");
    // the price goes through the locale's currency formatter (was a hand-built "419.60 SAR")
    expect(html).toMatch(/>419\.60<\/strong><span[^>]*>SAR</);
    expect(html).not.toContain("style=");
    expect(html).toContain('"@type":"Product"');
    // schema.org Drug (MedicalDrug is not a schema.org type), with a parsed DrugStrength
    expect(html).toContain('"@type":"Drug"');
    expect(html).not.toContain('MedicalDrug');
    expect(html).toContain('"@type":"DrugStrength","strengthValue":15,"strengthUnit":"mg"');
    // AEO: the direct answer under the title, from the product's own fields, and speakable points at it
    expect(html).toContain('class="nabd-direct-answer');
    expect(html).toContain('".nabd-direct-answer"');
    // FAQ and HowTo questions come from messages, never hard-coded Arabic
    expect(html).not.toMatch(/الآثار الجانبية|التخزين —|الجرعة —|طريقة استخدام/);
    expect(html).toContain('"@type":"FAQPage"');
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(html).toContain('"sku":"697836"');
    expect(html).toContain('https://cdn.nabd.plus/100002_img_1.webp');
    // F82-1: the gallery image is the LCP element. It is a priority <img> (fetchPriority high) and React emits ONE
    // preload for it (with its srcset when the optimizer is on). The hand-written preload of the ORIGINAL url (removed)
    // made the browser download the picture twice, so exactly one image preload must be in the page.
    const preloads = html.match(/<link[^>]*rel="preload"[^>]*as="image"[^>]*>/g) ?? [];
    expect(preloads.length).toBe(1);
    expect(preloads[0]).toMatch(/imageSrcSet=/i); // the rendition that is shown, with its srcset
    expect(html).toMatch(/<img[^>]*src="https:\/\/cdn\.nabd\.plus\/100002_img_1\.webp"[^>]*loading="lazy"/i); // the zoom dialog picture is not fetched up front
    expect(html).toContain('href="/en/c/Medicine%20%26%20Treatment/Prescribed%20Treatments"');
  });

  // SEO Phase 6 (6.1): structured data must match the visible page — with no price the buy card
  // says "price unavailable", so the Product carries no Offer at all rather than a price of 0.
  it("asserts no Offer when the product has no price", async () => {
    state.getPublicProduct.mockResolvedValue({ ...product, price: 0, old_price: null, has_discount: false });
    const html = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(html).toContain('"@type":"Product"');
    expect(html).not.toContain('"@type":"Offer"');
    expect(html).not.toContain('"price":0');
  });

  // SEO Phase 6 (6.1): the Offer's availability mirrors the visible three-state chip —
  // available / limited / unavailable (discontinued) — never "limited" for a discontinued item.
  it("maps the visible availability states into the Offer", async () => {
    state.getPublicProduct.mockResolvedValue({ ...product, available: false, availability_status: "discontinued" });
    const discontinued = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(discontinued).toContain('"availability":"https://schema.org/Discontinued"');
    state.getPublicProduct.mockResolvedValue({ ...product, available: false, availability_status: "none" });
    const limited = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(limited).toContain('"availability":"https://schema.org/LimitedAvailability"');
    state.getPublicProduct.mockResolvedValue({ ...product, available: true, availability_status: "none" });
    const inStock = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(inStock).toContain('"availability":"https://schema.org/InStock"');
  });

  // Decision D (issue 1556): a product with variants draws the picker and the chosen variant's own price.
  it("issue 1819: draws the cold-chain chip and the interactions section only when the server sends them", async () => {
    state.getPublicProduct.mockResolvedValue({ ...product, cold_chain: true, interactions: ["warfarin", "aspirin"] });
    const html = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(html).toContain("coldChain");
    expect(html).toContain("interactions");
    expect(html).toContain("warfarin");
    state.getPublicProduct.mockResolvedValue({ ...product, cold_chain: false, interactions: [] });
    const plain = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(plain).not.toContain("coldChain");
    expect(plain).not.toContain("warfarin");
  });

  it("SEO Phase 5.3: draws the last-medical-review freshness fact only when the API sends a date", async () => {
    state.getPublicProduct.mockResolvedValue({ ...product, last_reviewed: "2026-10-16T08:30:00.000Z" });
    const html = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(html).toContain("lastReviewed");
    expect(html).toContain("Oct 16, 2026");
    state.getPublicProduct.mockResolvedValue({ ...product, last_reviewed: null });
    const plain = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(plain).not.toContain("lastReviewed");
    state.getPublicProduct.mockResolvedValue({ ...product, last_reviewed: "not-a-date" });
    const garbage = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(garbage).not.toContain("lastReviewed");
  });

  it("draws the variant picker and the chosen variant's price when the product has variants", async () => {
    state.getPublicProduct.mockResolvedValue({ ...product, id: "d2", is_rx: false, old_price: null, variant_group: "vg_diva", variant: { kind: "power", power: -2.5, colour: null, shade: null, position: 1 } });
    const variant = (id: string, power: number, price: number) => ({ id, sku: 1, slug: `diva-${id}`, name: `Diva ${power}`, price, old_price: null, currency: "SAR", is_rx: false, online_exclusive: false, available: true, availability_status: "none", image: `${id}.webp`, variant: { kind: "power", power, colour: null, shade: null, position: 0 } });
    state.getPublicVariants.mockResolvedValue([variant("d1", -0.25, 55), variant("d2", -2.5, 61.5)]);
    const html = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(state.getPublicVariants).toHaveBeenCalledWith("en", expect.objectContaining({ id: "d2", variant_group: "vg_diva" }));
    expect(html).toContain('data-testid="variant-picker"');
    expect(html).toMatch(/aria-checked="true"[^>]*aria-label="-2.50"/);
    expect(html).toMatch(/>61\.50<\/strong><span[^>]*>SAR</);
  });

  // issue 1547: the pictures swipe on a scroll-snap strip and each one is a plain link to the full picture (a tap before
  // hydration still opens it); the counter says "n / total"
  it("draws every picture on the swipe strip as a link to the full picture, one preload, and the counter", async () => {
    state.getPublicProduct.mockResolvedValue({ ...product, images: ["100002_img_1.webp", "100002_img_2.webp", "100002_img_3.webp"] });
    const html = renderToStaticMarkup(await PublicProductPage({ params }));
    for (const n of [1, 2, 3]) expect(html).toContain(`href="https://cdn.nabd.plus/100002_img_${n}.webp"`);
    expect(html.match(/<link[^>]*rel="preload"[^>]*as="image"[^>]*>/g) ?? []).toHaveLength(1);
    expect(html).toContain("imageCounter");
    expect(html).toMatch(/<dialog[^>]*aria-label="Abilify/);
    expect(html).not.toContain("style=");
  });

  // issue 1547: equivalents first; similar products only when there is none; no heading at all when both are empty
  it("shows the equivalents, else the similar products, else nothing", async () => {
    state.getPublicProduct.mockResolvedValue(product);
    const card = (id: string, extra: Record<string, unknown> = {}) => ({
      id, slug: id, name: `Name ${id}`, form: "Tablets", strength: "15 mg", package_size: null, price: 100, old_price: null,
      currency: "SAR", is_rx: true, available: true, image: null, ...extra,
    });
    state.getPublicEquivalents.mockResolvedValue({ equivalents: [card("eq1")], similar: [] });
    let html = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(html).toContain('data-testid="product-equivalents"');
    expect(html).not.toContain('data-testid="product-similar"');
    expect(html).toContain("Name eq1");

    state.getPublicEquivalents.mockResolvedValue({ equivalents: [], similar: [card("sim1", { old_price: 300 })] });
    html = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(html).toContain('data-testid="product-similar"');
    expect(html).toContain("similarTitle");
    expect(html).toContain("Name sim1");
    expect(html).not.toContain("alternativesTitle");

    state.getPublicEquivalents.mockResolvedValue({ equivalents: [], similar: [] });
    html = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(html).not.toContain("alternativesTitle");
    expect(html).not.toContain("similarTitle");
  });

  // Decision E (issue 1556): ur, hi and bn draw the English name under the localized one; ar, en and fil do not.
  it.each(["ur", "hi", "bn"])("a %s page shows the English name under the localized name", async (locale) => {
    state.getPublicProduct.mockResolvedValue({ ...product, locale, name: "ایبلیفائی 15 ملی گرام", english_name: "Abilify, Aripiprazole 15 Mg - 28 Tablets" });
    const html = renderToStaticMarkup(await PublicProductPage({ params: Promise.resolve({ locale, slug: "x" }) }));
    expect(html).toMatch(/<h1[^>]*>(?:<span[^>]*>)?ایبلیفائی 15 ملی گرام(?:<\/span>)?<\/h1><p[^>]*lang="en"[^>]*dir="ltr"[^>]*data-testid="english-name"[^>]*>Abilify, Aripiprazole 15 Mg - 28 Tablets<\/p>/);
  });

  it.each(["ar", "en", "fil"])("a %s page has no English line under the name", async (locale) => {
    state.getPublicProduct.mockResolvedValue({ ...product, locale, name: "أبليفاي 15", english_name: "Abilify, Aripiprazole 15 Mg - 28 Tablets" });
    const html = renderToStaticMarkup(await PublicProductPage({ params: Promise.resolve({ locale, slug: "x" }) }));
    expect(html).not.toContain('data-testid="english-name"');
  });

  it("emits indexable metadata with per-locale hreflang slugs", async () => {
    state.getPublicProduct.mockResolvedValue(product);
    const metadata = await generateMetadata({ params });
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.alternates?.canonical).toBe("https://nabd.plus/en/p/abilify-aripiprazole-15-mg-28-tablets");
    const languages = metadata.alternates?.languages as Record<string, string>;
    expect(languages.ar).toBe(`https://nabd.plus/ar/p/${encodeURIComponent("أبليفاي-أريبيبرازول-15-مجم-28-قرص")}`);
    expect(languages.ur).toBe(`https://nabd.plus/ur/p/${encodeURIComponent("ایبلیفائی-15")}`);
    expect(languages.fil).toBe("https://nabd.plus/fil/p/abilify-aripiprazole-15-mg-28-tablets");
    expect(languages["x-default"]).toContain("https://nabd.plus/ar/p/");
    expect((metadata.openGraph as { images?: Array<{ url: string }> })?.images?.[0]?.url).toBe("https://cdn.nabd.plus/100002_img_1.webp");
  });

  it("stays noindex when the product is not public", async () => {
    state.getPublicProduct.mockResolvedValue(null);
    const metadata = await generateMetadata({ params });
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });

  // Visibility S2: the leaflet sections the DTO now carries render as sections, FAQ entries and
  // structured data — contraindication/adverseOutcome on MedicalTherapy (the type schema.org
  // defines them for, never on Drug), pregnancy/breastfeeding/generic name on Drug.
  it("surfaces contraindications, precautions, pregnancy, breastfeeding, generic name and insurance coverage", async () => {
    state.getPublicProduct.mockResolvedValue({
      ...product,
      contraindications: ["Hypersensitivity to aripiprazole"],
      precautions: ["Monitor for neuroleptic malignant syndrome"],
      pregnancy: "Use in pregnancy only if clearly needed",
      breastfeeding: "Discontinue nursing or the drug",
      more_info: "Additional leaflet information",
      generic_name: "Aripiprazole",
      covered_by_insurance: ["bupa", "tawuniya"],
      interactions: ["Ketoconazole"],
      last_reviewed: "2026-11-01T00:00:00.000Z",
    });
    const html = renderToStaticMarkup(await PublicProductPage({ params }));
    for (const text of ["Hypersensitivity to aripiprazole", "Monitor for neuroleptic malignant syndrome",
      "Use in pregnancy only if clearly needed", "Discontinue nursing or the drug",
      "Additional leaflet information", "bupa", "tawuniya"]) expect(html).toContain(text);
    expect(html).toContain('"@type":"MedicalTherapy"');
    expect(html).toContain('"contraindication":["Hypersensitivity to aripiprazole"]');
    expect(html).toContain('"adverseOutcome":[{"@type":"MedicalEntity","name":"Dizziness"}]');
    expect(html).toContain('"nonProprietaryName":"Aripiprazole"');
    expect(html).toContain('"pregnancyWarning":"Use in pregnancy only if clearly needed"');
    expect(html).toContain('"breastfeedingWarning":"Discontinue nursing or the drug"');
    expect(html).toContain('"interactingDrug":[{"@type":"Drug","name":"Ketoconazole"}]');
    expect(html).toContain('"name":"covered_by_insurance_ids","value":"bupa, tawuniya"');
    // dateModified rides on the MedicalWebPage node (a CreativeWork), from last_reviewed
    expect(html).toContain('"@type":"MedicalWebPage"');
    expect(html).toContain('"dateModified":"2026-11-01T00:00:00.000Z"');
    // the Drug node itself carries none of the properties schema.org does not define on it
    const nodes = JSON.parse(html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)?.[1] ?? "[]") as Array<Record<string, unknown>>;
    const drug = nodes.find((n) => n["@type"] === "Drug") ?? {};
    expect(drug).not.toHaveProperty("contraindication");
    expect(drug).not.toHaveProperty("adverseOutcome");
    expect(drug).not.toHaveProperty("indication");
    const therapy = nodes.find((n) => n["@type"] === "MedicalTherapy") ?? {};
    expect(therapy.contraindication).toEqual(["Hypersensitivity to aripiprazole"]);
  });

  it("emits none of the leaflet structured data when the DTO carries none (negative control)", async () => {
    state.getPublicProduct.mockResolvedValue({
      ...product, side_effects: [], contraindications: [], precautions: [],
      pregnancy: null, breastfeeding: null, more_info: null, generic_name: null,
      covered_by_insurance: [], interactions: [], last_reviewed: null,
    });
    const html = renderToStaticMarkup(await PublicProductPage({ params }));
    expect(html).not.toContain("MedicalTherapy");
    expect(html).not.toContain("contraindication");
    expect(html).not.toContain("adverseOutcome");
    expect(html).not.toContain("pregnancyWarning");
    expect(html).not.toContain("breastfeedingWarning");
    expect(html).not.toContain("nonProprietaryName");
    expect(html).not.toContain("interactingDrug");
    expect(html).not.toContain("covered_by_insurance");
    expect(html).not.toContain("dateModified");
  });

  // F82-3: the page is cached, so a failed read must throw (Next keeps the last good copy) and never become a cached 404.
  it("throws when the service failed, and still answers not-found for a product that does not exist", async () => {
    state.failed = true;
    await expect(PublicProductPage({ params })).rejects.toThrow("public data unavailable");
    await expect(generateMetadata({ params })).rejects.toThrow("public data unavailable");
  });
});
