import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DOCTOR_COMPLETENESS_MIN_BIO_CHARS,
  DOCTOR_COMPLETENESS_MIN_REVIEWS,
  DOCTOR_COMPLETENESS_MIN_SCORE,
  DOCTOR_INDEX_GRADING_ENABLED,
  doctorIndexDecision,
  gradeDoctorCompleteness,
  type DoctorCompletenessInput,
} from "@/lib/seo/doctor-completeness";

/**
 * SEO Phase 3, item 3.5 (gap G-6): doctor completeness grading.
 * The grader is pure over the public doctor entity's own fields; the wiring in
 * the doctor page's generateMetadata ships with grading DISABLED, so today's
 * page behaviour (every review-passed doctor indexes) is preserved until the
 * recorded sign-off gate (reviewer thresholds + production distribution) opens.
 * These tests prove the graded behaviour through the decision function, and
 * prove the shipped page behaviour through generateMetadata itself.
 */

const COMPLETE: DoctorCompletenessInput = {
  photo: "https://cdn.example/dr-sara.jpg",
  bio: "Consultant cardiologist with fifteen years of experience in interventional cardiology, echocardiography and preventive heart care.",
  price: 300,
  specialty: "cardiology",
  city: "Riyadh",
  reviews: 12,
};

const THIN: DoctorCompletenessInput = { specialty: "cardiology" };

describe("gradeDoctorCompleteness", () => {
  it("a profile with every dimension present is complete at score 6", () => {
    const grade = gradeDoctorCompleteness(COMPLETE);
    expect(grade.dimensions).toEqual({ photo: true, bio: true, fees: true, specialty: true, location: true, ratingsVolume: true });
    expect(grade.score).toBe(6);
    expect(grade.complete).toBe(true);
  });

  it("a name-and-specialty profile is thin: only the specialty dimension holds", () => {
    const grade = gradeDoctorCompleteness(THIN);
    expect(grade.dimensions).toEqual({ photo: false, bio: false, fees: false, specialty: true, location: false, ratingsVolume: false });
    expect(grade.score).toBe(1);
    expect(grade.complete).toBe(false);
  });

  it("a missing or empty entity grades as fully thin (no verifiable data)", () => {
    expect(gradeDoctorCompleteness(undefined)).toMatchObject({ score: 0, complete: false });
    expect(gradeDoctorCompleteness(null)).toMatchObject({ score: 0, complete: false });
    expect(gradeDoctorCompleteness({})).toMatchObject({ score: 0, complete: false });
  });

  it("fees are a hard requirement: score at threshold without any fee is not complete", () => {
    const grade = gradeDoctorCompleteness({ ...COMPLETE, price: undefined, prices: undefined });
    expect(grade.dimensions.fees).toBe(false);
    expect(grade.score).toBe(DOCTOR_COMPLETENESS_MIN_SCORE);
    expect(grade.complete).toBe(false);
  });

  it("specialty is a hard requirement: score at threshold without a specialty is not complete", () => {
    const grade = gradeDoctorCompleteness({ ...COMPLETE, specialty: undefined });
    expect(grade.dimensions.specialty).toBe(false);
    expect(grade.score).toBe(DOCTOR_COMPLETENESS_MIN_SCORE);
    expect(grade.complete).toBe(false);
  });

  it("one soft dimension may be missing: no photo still completes at the threshold score", () => {
    const grade = gradeDoctorCompleteness({ ...COMPLETE, photo: undefined });
    expect(grade.dimensions.photo).toBe(false);
    expect(grade.score).toBe(DOCTOR_COMPLETENESS_MIN_SCORE);
    expect(grade.complete).toBe(true);
  });

  it("the bio dimension turns exactly at the minimum length", () => {
    const below = gradeDoctorCompleteness({ ...COMPLETE, bio: "x".repeat(DOCTOR_COMPLETENESS_MIN_BIO_CHARS - 1) });
    const at = gradeDoctorCompleteness({ ...COMPLETE, bio: "x".repeat(DOCTOR_COMPLETENESS_MIN_BIO_CHARS) });
    expect(below.dimensions.bio).toBe(false);
    expect(at.dimensions.bio).toBe(true);
    // a whitespace-only bio is not a bio, however long
    expect(gradeDoctorCompleteness({ ...COMPLETE, bio: " ".repeat(400) }).dimensions.bio).toBe(false);
  });

  it("the ratings-volume dimension turns exactly at the minimum review count", () => {
    expect(gradeDoctorCompleteness({ ...COMPLETE, reviews: DOCTOR_COMPLETENESS_MIN_REVIEWS - 1 }).dimensions.ratingsVolume).toBe(false);
    expect(gradeDoctorCompleteness({ ...COMPLETE, reviews: DOCTOR_COMPLETENESS_MIN_REVIEWS }).dimensions.ratingsVolume).toBe(true);
    expect(gradeDoctorCompleteness({ ...COMPLETE, reviews: undefined }).dimensions.ratingsVolume).toBe(false);
  });

  it("a fee for any single visit type satisfies the fees dimension", () => {
    expect(gradeDoctorCompleteness({ ...COMPLETE, price: undefined, prices: { video: 200 } }).dimensions.fees).toBe(true);
    expect(gradeDoctorCompleteness({ ...COMPLETE, price: undefined, prices: { clinic: 0, video: 0, home: 0 } }).dimensions.fees).toBe(false);
    expect(gradeDoctorCompleteness({ ...COMPLETE, price: 0 }).dimensions.fees).toBe(false);
  });

  it("any real location signal satisfies the location dimension", () => {
    const base = { ...COMPLETE, city: undefined };
    expect(gradeDoctorCompleteness(base).dimensions.location).toBe(false);
    expect(gradeDoctorCompleteness({ ...base, district: "Al Olaya" }).dimensions.location).toBe(true);
    expect(gradeDoctorCompleteness({ ...base, facilityEn: "King Fahad Hospital" }).dimensions.location).toBe(true);
    expect(gradeDoctorCompleteness({ ...base, clinicAddress: "King Fahd Road" }).dimensions.location).toBe(true);
    expect(gradeDoctorCompleteness({ ...base, location: { lat: 24.7136, lng: 46.6753 } }).dimensions.location).toBe(true);
  });
});

describe("doctorIndexDecision", () => {
  it("with grading enabled: complete indexes, thin does not", () => {
    expect(doctorIndexDecision(COMPLETE, true)).toMatchObject({ index: true, graded: true });
    expect(doctorIndexDecision(THIN, true)).toMatchObject({ index: false, graded: true });
  });

  it("the shipped state is grading DISABLED, and a disabled decision indexes every existing doctor", () => {
    expect(DOCTOR_INDEX_GRADING_ENABLED).toBe(false);
    expect(doctorIndexDecision(THIN)).toMatchObject({ index: true, graded: false });
    expect(doctorIndexDecision(COMPLETE)).toMatchObject({ index: true, graded: false });
  });
});

/* ------------------------------------------------------------------ */
/* Page wiring: generateMetadata of /doctor/[slug]                     */
/* ------------------------------------------------------------------ */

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
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key, useLocale: () => "ar" }));
vi.mock("@/components-next/core/core-shell", () => ({ CoreShell: ({ children }: { children: unknown }) => children }));
vi.mock("@/lib/auth/session", () => ({ getOptionalPatientAccessToken: async () => undefined, requirePatientAccess: async () => "t" }));

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

const COMPLETE_ENTITY = {
  entity: {
    id: "d2",
    slug: "dr-full",
    name_ar: "د. سارة",
    name_en: "Dr Sara",
    specialty: "cardiology",
    city: "Riyadh",
    photo_url: "https://cdn.example/dr-sara.jpg",
    bio: "Consultant cardiologist with fifteen years of experience in interventional cardiology, echocardiography and preventive heart care.",
    price_clinic: 300,
    reviews_count: 12,
    consultation_modes: ["clinic", "video"],
  },
  relationships: { facility: { name_ar: "مستشفى", name_en: "KFSH" }, accepted_insurance: [] },
};

const THIN_ENTITY = {
  entity: { id: "d1", slug: "dr-thin", name_ar: "د. سارة", name_en: "Dr Sara", specialty: "cardiology", city: "Riyadh", rating: null, consultation_modes: ["clinic", "video"] },
  relationships: { facility: { name_ar: "مستشفى", name_en: "KFSH" }, accepted_insurance: [] },
};

function stubBackend() {
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    const url = String(input);
    if (/\/entity-graph\/related\/doctor\/dr-full$/.test(url)) return ok(COMPLETE_ENTITY);
    if (/\/entity-graph\/related\/doctor\/dr-thin$/.test(url)) return ok(THIN_ENTITY);
    return new Response("{}", { status: 404 });
  }));
}
afterEach(() => { vi.unstubAllGlobals(); });

type MetadataModule = { generateMetadata: (p: { params: Promise<Record<string, string>> }) => Promise<Record<string, any>> };

async function metadataFor(params: Record<string, string>) {
  stubBackend();
  const mod = (await import("@/app/[locale]/doctor/[slug]/page")) as unknown as MetadataModule;
  return mod.generateMetadata({ params: Promise.resolve(params) });
}

describe("doctor page generateMetadata wiring (grading ships disabled)", () => {
  it("a thin doctor still indexes today: the disabled decision preserves pre-grading behaviour", async () => {
    const meta = await metadataFor({ locale: "en", slug: "dr-thin" });
    expect(meta.robots).toEqual({ index: true, follow: true });
    expect(meta.alternates.canonical).toBe("https://nabd.plus/en/doctor/dr-thin");
  });

  it("a complete doctor indexes", async () => {
    const meta = await metadataFor({ locale: "en", slug: "dr-full" });
    expect(meta.robots).toEqual({ index: true, follow: true });
  });

  it("the city variant stays noindex for thin and complete doctors alike, canonical on the doctor's own page", async () => {
    const thinCity = await metadataFor({ locale: "en", slug: "dr-thin", city: "riyadh" });
    expect(thinCity.robots).toEqual({ index: false, follow: true });
    expect(thinCity.alternates.canonical).toBe("https://nabd.plus/en/doctor/dr-thin");
    const fullCity = await metadataFor({ locale: "en", slug: "dr-full", city: "riyadh" });
    expect(fullCity.robots).toEqual({ index: false, follow: true });
    expect(fullCity.alternates.canonical).toBe("https://nabd.plus/en/doctor/dr-full");
  });

  it("a missing doctor stays fully noindex (existing discipline, untouched by grading)", async () => {
    const meta = await metadataFor({ locale: "en", slug: "dr-gone" });
    expect(meta.robots).toEqual({ index: false, follow: false });
  });
});
