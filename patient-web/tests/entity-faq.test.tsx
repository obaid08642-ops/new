import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * SEO Phase 8.3 (AEO): every indexable entity family that lacked FAQ coverage now carries a
 * visible FAQ section and a matching FAQPage JSON-LD, composed ONLY from the fields the page
 * itself renders. A fact the record lacks produces no question (conditional emission), and
 * noindex variants (a doctor's city page, an empty lab-test city page) carry no FAQPage at all.
 * The translator mock echoes `Namespace.key(values)`, so a question key appearing at least twice
 * proves it is present both in the JSON-LD and in the visible markup.
 */
vi.mock("next-intl/server", () => ({
  getTranslations: async (arg?: string | { locale: string; namespace: string }) => {
    const ns = typeof arg === "string" ? arg : arg?.namespace ?? "";
    return (key: string, values?: Record<string, unknown>) => `${ns}.${key}${values ? `(${Object.values(values).join("|")})` : ""}`;
  },
  setRequestLocale: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
  redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); },
}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key, useLocale: () => "en" }));
vi.mock("@/components-next/core/core-shell", () => ({ CoreShell: ({ children }: { children: unknown }) => children }));
vi.mock("@/lib/auth/session", () => ({ getOptionalPatientAccessToken: async () => undefined, requirePatientAccess: async () => "t" }));

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

const ROUTES: Array<[RegExp, unknown]> = [
  [/\/entity-graph\/related\/doctor\/dr-sara$/, { entity: { id: "d1", slug: "dr-sara", name_ar: "د. سارة", name_en: "Dr Sara", specialty: "cardiology", city: "Riyadh", rating: null, consultation_modes: ["clinic", "video"] }, relationships: { facility: { name_ar: "مستشفى", name_en: "KFSH" }, accepted_insurance: ["Bupa", "Tawuniya"] } }],
  [/\/entity-graph\/related\/doctor\/dr-noman$/, { entity: { id: "d2", slug: "dr-noman", name_ar: "د. نعمان", name_en: "Dr Noman", specialty: "dermatology", city: "Jeddah", rating: null, consultation_modes: [] }, relationships: { accepted_insurance: [] } }],
  [/\/entity-graph\/related\/facility\/kfsh$/, { entity: { name_ar: "مستشفى الملك", name_en: "King Hospital", type: "hospital", city: "Riyadh", district: "Olaya", address: "King Fahd Road", accepted_insurance: ["Bupa"], working_hours: [{ day: "sunday", open: "09:00", close: "17:00" }] }, relationships: { departments: ["Cardiology", "Surgery"], doctors: [] } }],
  [/\/entity-graph\/related\/pharmacy\/al-dawaa$/, { entity: { id: "ph1", name_ar: "صيدلية الدواء", name_en: "Al Dawaa", city: "Jeddah", district: "Obhur", estimated_delivery_time: "30 minutes", sfda_license_number: "LIC-1" }, relationships: {} }],
  [/\/entity-graph\/related\/pharmacy\/ph-nodel$/, { entity: { id: "ph2", name_ar: "صيدلية الشفاء", name_en: "Al Shifa", city: "Dammam" }, relationships: {} }],
  [/\/entity-graph\/related\/condition\/headache$/, { entity: { code: "headache", name_ar: "الصداع", name_en: "Headache", overview_ar: "الصداع ألم في الرأس.", overview_en: "A headache is pain in the head.", symptoms: ["Pain", "Nausea"] }, relationships: { doctors: [{ id: "d1", slug: "dr-sara", name_ar: "د. سارة", name_en: "Dr Sara" }], relevant_medicines: [{ id: "m1", slug: "panadol", name_ar: "بنادول", name_en: "Panadol" }] } }],
  [/\/radiology\/services\/r1$/, { id: "r1", name_ar: "رنين مغناطيسي", name_en: "MRI brain", modality: "mri", description_en: "Magnetic resonance of the brain.", preparation_en: ["Remove metal objects.", "Fast for 4 hours."], estimated_duration_minutes: 30, turnaround_hours: 24, price: 800 }],
  [/\/home-care\/services\/h1$/, { id: "h1", name_ar: "العناية بالجروح", name_en: "Wound care", description_en: "Wound dressing at home.", price: 150, duration_value: 60, duration: "minutes", insurance_availability: true, preparation_en: ["Keep the wound clean."], providers_count: 2, from_price: 150, offers: [{ provider: { id: "n1", name_en: "Nurse One" }, price: 150 }, { provider: { id: "n2", name_en: "Nurse Two" }, price: 200 }] }],
  [/\/home-care\/services$/, { items: [{ id: "h1", name_ar: "العناية بالجروح", name_en: "Wound care", price: 150 }] }],
  [/\/nursing\/catalog$/, { items: [{ id: "h1", name_ar: "العناية بالجروح", name_en: "Wound care", price: 150 }] }],
  [/\/locations\/cities$/, { items: [{ code: "sa-riyadh", name_ar: "الرياض", name_en: "Riyadh" }] }],
  [/\/labs\/services\?limit=100$/, { items: [{ id: "l1", short_code: "CBC", name_ar: "صورة دم كاملة", name_en: "Complete blood count" }] }],
  [/\/entity-graph\/explore\?city=riyadh$/, { facilities: [{ id: "f1", name_ar: "مختبر", name_en: "Lab one", city: "Riyadh" }], doctors: [] }],
  [/\/entity-graph\/explore\?city=jeddah$/, { facilities: [], doctors: [] }],
];

function stubBackend() {
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    const url = String(input);
    const hit = ROUTES.find(([re]) => re.test(url));
    return hit ? ok(hit[1]) : new Response("{}", { status: 404 });
  }));
}
afterEach(() => { vi.unstubAllGlobals(); });

const occurrences = (html: string, needle: string) => html.split(needle).length - 1;

async function renderPage(load: () => Promise<{ default: unknown }>, params: Record<string, string>) {
  stubBackend();
  const mod = await load();
  const Page = mod.default as (p: { params: Promise<Record<string, string>> }) => Promise<unknown>;
  return renderToStaticMarkup((await Page({ params: Promise.resolve(params) })) as React.ReactElement);
}

describe("Phase 8.3 FAQ coverage (visible FAQ + FAQPage from the page's own data)", () => {
  it("doctor: where / modes / insurance / how-to-book, each in JSON-LD and visible markup", async () => {
    const html = await renderPage(() => import("@/app/[locale]/doctor/[slug]/page"), { locale: "en", slug: "dr-sara" });
    expect(html).toContain('"@type":"FAQPage"');
    for (const key of ["SeoFaq.doctorWhereQ", "SeoFaq.doctorModesQ", "SeoFaq.doctorInsuranceQ", "SeoFaq.doctorBookQ"]) {
      expect(occurrences(html, key)).toBeGreaterThanOrEqual(2);
    }
    expect(html).toContain("SeoFaq.title");
  });

  it("doctor city variant (noindex duplicate) carries no FAQPage", async () => {
    const html = await renderPage(() => import("@/app/[locale]/doctor/[slug]/page"), { locale: "en", slug: "dr-sara", city: "jeddah" });
    expect(html).not.toContain("FAQPage");
  });

  it("doctor without insurers or modes: no insurance/modes question, booking question remains", async () => {
    const html = await renderPage(() => import("@/app/[locale]/doctor/[slug]/page"), { locale: "en", slug: "dr-noman" });
    expect(html).toContain('"@type":"FAQPage"');
    expect(html).not.toContain("SeoFaq.doctorInsuranceQ");
    expect(html).not.toContain("SeoFaq.doctorModesQ");
    expect(occurrences(html, "SeoFaq.doctorWhereQ")).toBeGreaterThanOrEqual(2);
    expect(occurrences(html, "SeoFaq.doctorBookQ")).toBeGreaterThanOrEqual(2);
  });

  it("facility: where / hours / departments / insurance", async () => {
    const html = await renderPage(() => import("@/app/[locale]/facility/[slug]/page"), { locale: "en", slug: "kfsh" });
    expect(html).toContain('"@type":"FAQPage"');
    for (const key of ["SeoFaq.facilityWhereQ", "SeoFaq.facilityHoursQ", "SeoFaq.facilityDepartmentsQ", "SeoFaq.facilityInsuranceQ"]) {
      expect(occurrences(html, key)).toBeGreaterThanOrEqual(2);
    }
  });

  it("pharmacy: where / delivery / how-to-order", async () => {
    const html = await renderPage(() => import("@/app/[locale]/pharmacy/[slug]/page"), { locale: "en", slug: "al-dawaa" });
    expect(html).toContain('"@type":"FAQPage"');
    for (const key of ["SeoFaq.pharmacyWhereQ", "SeoFaq.pharmacyDeliveryQ", "SeoFaq.pharmacyOrderQ"]) {
      expect(occurrences(html, key)).toBeGreaterThanOrEqual(2);
    }
  });

  it("pharmacy with no delivery time in its record: no delivery question", async () => {
    const html = await renderPage(() => import("@/app/[locale]/pharmacy/[slug]/page"), { locale: "en", slug: "ph-nodel" });
    expect(html).toContain('"@type":"FAQPage"');
    expect(html).not.toContain("SeoFaq.pharmacyDeliveryQ");
    expect(occurrences(html, "SeoFaq.pharmacyOrderQ")).toBeGreaterThanOrEqual(2);
  });

  it("condition: what / symptoms / doctors / medicines", async () => {
    const html = await renderPage(() => import("@/app/[locale]/condition/[slug]/page"), { locale: "en", slug: "headache" });
    expect(html).toContain('"@type":"FAQPage"');
    for (const key of ["SeoFaq.conditionWhatQ", "SeoFaq.conditionSymptomsQ", "SeoFaq.conditionDoctorsQ", "SeoFaq.conditionMedicinesQ"]) {
      expect(occurrences(html, key)).toBeGreaterThanOrEqual(2);
    }
  });

  it("lab test in a city with facilities: where question; in an empty city: no FAQPage", async () => {
    const withFac = await renderPage(() => import("@/app/[locale]/labs/[testSlug]/[citySlug]/page"), { locale: "en", testSlug: "CBC", citySlug: "riyadh" });
    expect(withFac).toContain('"@type":"FAQPage"');
    expect(occurrences(withFac, "SeoFaq.labWhereQ")).toBeGreaterThanOrEqual(2);
    const empty = await renderPage(() => import("@/app/[locale]/labs/[testSlug]/[citySlug]/page"), { locale: "en", testSlug: "CBC", citySlug: "jeddah" });
    expect(empty).not.toContain("FAQPage");
  });

  it("radiology service: what / preparation / duration / results / price", async () => {
    const html = await renderPage(() => import("@/app/[locale]/diagnostics/radiology/[serviceId]/page"), { locale: "en", serviceId: "r1" });
    expect(html).toContain('"@type":"FAQPage"');
    for (const key of ["SeoFaq.radiologyWhatQ", "SeoFaq.radiologyPrepQ", "SeoFaq.radiologyDurationQ", "SeoFaq.radiologyResultQ", "SeoFaq.radiologyPriceQ"]) {
      expect(occurrences(html, key)).toBeGreaterThanOrEqual(2);
    }
  });

  it("nursing service: what / preparation / price / duration / insurance", async () => {
    const html = await renderPage(() => import("@/app/[locale]/home-care/services/[serviceId]/page"), { locale: "en", serviceId: "h1" });
    expect(html).toContain('"@type":"FAQPage"');
    for (const key of ["SeoFaq.nursingWhatQ", "SeoFaq.nursingPrepQ", "SeoFaq.nursingPriceQ", "SeoFaq.nursingDurationQ", "SeoFaq.nursingInsuranceQ"]) {
      expect(occurrences(html, key)).toBeGreaterThanOrEqual(2);
    }
  });

  it("nursing service in a city: price range and provider count questions", async () => {
    const html = await renderPage(() => import("@/app/[locale]/home-nursing/[citySlug]/[serviceSlug]/page"), { locale: "en", citySlug: "riyadh", serviceSlug: "wound-care" });
    expect(html).toContain('"@type":"FAQPage"');
    for (const key of ["SeoFaq.nursingCityPriceQ", "SeoFaq.nursingCityProvidersQ"]) {
      expect(occurrences(html, key)).toBeGreaterThanOrEqual(2);
    }
  });
});
