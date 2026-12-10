import type { Locale } from "@/lib/i18n";
import { siteOrigin } from "@/lib/seo";

/** Structured-data builders. These NEVER fabricate price, availability or
 *  clinical facts — callers must pass only real, verified data. */
export function medicalWebPage(input: {
  title: string; description?: string | null; locale: Locale; path: string;
  datePublished?: string | null; dateModified?: string | null;
  /** The page carries a DirectAnswer (AEO): voice assistants read the title and that answer. */
  speakable?: boolean;
  /** What the page is about (a feature or topic name), and the CSS selectors a voice assistant may read aloud. */
  about?: string | null; speakableSelectors?: string[];
}): Record<string, unknown> {
  return {
    "@context": "https://schema.org", "@type": "MedicalWebPage",
    name: input.title,
    ...(input.speakable ? { speakable: { "@type": "SpeakableSpecification", cssSelector: ["h1", ".nabd-direct-answer"] } } : {}),
    ...(input.description ? { description: input.description } : {}),
    url: `${siteOrigin()}/${input.locale}${input.path}`,
    inLanguage: input.locale,
    ...(input.about ? { about: { "@type": "Thing", name: input.about } } : {}),
    ...(input.speakableSelectors?.length ? { speakable: { "@type": "SpeakableSpecification", cssSelector: input.speakableSelectors } } : {}),
    ...(input.datePublished ? { datePublished: input.datePublished } : {}),
    ...(input.dateModified ? { dateModified: input.dateModified } : {}),
  };
}

export function breadcrumbList(items: Array<{ name: string; locale: Locale; path: string }>): Record<string, unknown> {
  return {
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem", position: index + 1,
      name: item.name, item: `${siteOrigin()}/${item.locale}${item.path}`,
    })),
  };
}

/** The AggregateOffer range of real priced offers, or undefined when nobody priced it. */
export function offerRange(
  offers: ReadonlyArray<{ price?: number | null; currency?: string | null }> | undefined | null,
): { low: number; high: number; currency: string; count: number } | undefined {
  const priced = (offers ?? []).filter((o): o is { price: number; currency?: string | null } => typeof o.price === "number" && Number.isFinite(o.price) && o.price > 0);
  if (!priced.length) return undefined;
  const prices = priced.map((o) => o.price);
  return { low: Math.min(...prices), high: Math.max(...prices), currency: priced[0].currency || "SAR", count: priced.length };
}

const aggregateOffer = (offers?: { low: number; high: number; currency: string; count: number } | null) =>
  offers && offers.low > 0 && offers.high >= offers.low && offers.count > 0
    ? { offers: { "@type": "AggregateOffer", lowPrice: offers.low, highPrice: offers.high, priceCurrency: offers.currency, offerCount: offers.count } }
    : {};

export type OpeningHoursRow = { day: string; open?: string | null; close?: string | null; open_evening?: string | null; close_evening?: string | null; closed?: boolean };
const DAY_OF_WEEK: Record<string, string> = {
  sat: "Saturday", sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday",
};
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
/** schema.org openingHoursSpecification from the record's own working-hours rows: a closed day,
 *  an unknown day or a malformed time emits nothing for that span — hours are never invented. */
export function openingHoursSpecification(rows?: OpeningHoursRow[] | null): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const row of rows ?? []) {
    const day = DAY_OF_WEEK[String(row?.day ?? "").trim().toLowerCase().slice(0, 3)];
    if (!day || row.closed) continue;
    for (const [opens, closes] of [[row.open, row.close], [row.open_evening, row.close_evening]] as const) {
      if (opens && closes && CLOCK.test(opens) && CLOCK.test(closes)) {
        out.push({ "@type": "OpeningHoursSpecification", dayOfWeek: `https://schema.org/${day}`, opens, closes });
      }
    }
  }
  return out;
}

const placeFacts = (input: { telephone?: string | null; geo?: { lat: number; lng: number } | null; openingHours?: OpeningHoursRow[] | null }) => {
  const hours = openingHoursSpecification(input.openingHours);
  const geo = input.geo && Number.isFinite(input.geo.lat) && Number.isFinite(input.geo.lng)
    && Math.abs(input.geo.lat) <= 90 && Math.abs(input.geo.lng) <= 180 && !(input.geo.lat === 0 && input.geo.lng === 0)
    ? { geo: { "@type": "GeoCoordinates", latitude: input.geo.lat, longitude: input.geo.lng } } : {};
  return {
    ...(input.telephone?.trim() ? { telephone: input.telephone.trim() } : {}),
    ...geo,
    ...(hours.length ? { openingHoursSpecification: hours } : {}),
  };
};

export function physician(input: {
  name: string; path: string; locale: Locale; specialty?: string | null; image?: string | null; city?: string | null;
  ratingValue?: number | null; reviewCount?: number | null;
  /** The real fee of each visit type the profile prices (clinic/online/home); absent or
   *  non-positive entries are not fees. Emitted as priceRange, the LocalBusiness property
   *  Physician inherits — omitted entirely when the profile prices nothing. */
  fees?: Array<number | null | undefined>; currency?: string;
}): Record<string, unknown> {
  const rating = Number(input.ratingValue);
  const count = Number(input.reviewCount);
  const fees = (input.fees ?? []).filter((f): f is number => typeof f === "number" && Number.isFinite(f) && f > 0);
  const currency = input.currency || "SAR";
  const priceRange = fees.length
    ? (Math.min(...fees) === Math.max(...fees) ? `${currency} ${Math.min(...fees)}` : `${currency} ${Math.min(...fees)}-${Math.max(...fees)}`)
    : null;
  return {
    "@context": "https://schema.org", "@type": "Physician",
    name: input.name,
    url: `${siteOrigin()}/${input.locale}${input.path}`,
    ...(input.specialty ? { medicalSpecialty: input.specialty } : {}),
    ...(input.image ? { image: input.image } : {}),
    ...(input.city ? { address: { "@type": "PostalAddress", addressLocality: input.city, addressCountry: "SA" } } : {}),
    ...(priceRange ? { priceRange } : {}),
    // AggregateRating ONLY from live approved-review aggregates; omitted when count is 0.
    ...(rating > 0 && count > 0 ? { aggregateRating: { "@type": "AggregateRating", ratingValue: Math.min(5, Math.max(1, Math.round(rating * 10) / 10)), reviewCount: Math.floor(count) } } : {}),
  };
}

export function service(input: {
  name: string; path: string; locale: Locale; provider?: string | null; description?: string | null; serviceType?: string; areaServed?: string | null;
  /** A city the service is offered in (areaServed City); `areaServed` names a country. */
  city?: string | null;
  /** What providers charge, when someone priced it: the range and how many providers priced it (AggregateOffer). Nothing is emitted without a price. */
  offers?: { low: number; high: number; currency: string; count: number } | null;
}): Record<string, unknown> {
  return {
    "@context": "https://schema.org", "@type": "Service",
    name: input.name,
    url: `${siteOrigin()}/${input.locale}${input.path}`,
    ...(input.provider ? { provider: { "@type": "Organization", name: input.provider } } : {}),
    ...(input.description ? { description: input.description } : {}),
    serviceType: input.serviceType ?? "HealthCareService",
    ...(input.areaServed ? { areaServed: { "@type": "Country", name: input.areaServed } } : {}),
    ...(input.city ? { areaServed: { "@type": "City", name: input.city } } : {}),
    ...aggregateOffer(input.offers),
  };
}

type PlaceInput = {
  name: string; path: string; locale: Locale; city?: string | null; district?: string | null;
  /** The record's own address line, phone, map pin and working hours — each emitted only when present. */
  streetAddress?: string | null; telephone?: string | null;
  geo?: { lat: number; lng: number } | null; openingHours?: OpeningHoursRow[] | null;
};

export function medicalClinic(input: PlaceInput): Record<string, unknown> {
  const street = input.streetAddress?.trim() || input.district?.trim();
  return {
    "@context": "https://schema.org", "@type": "MedicalClinic",
    name: input.name,
    url: `${siteOrigin()}/${input.locale}${input.path}`,
    ...(input.city || street ? { address: { "@type": "PostalAddress", ...(input.city ? { addressLocality: input.city } : {}), ...(street ? { streetAddress: street } : {}), addressCountry: "SA" } } : {}),
    ...placeFacts(input),
  };
}

export function hospital(input: PlaceInput): Record<string, unknown> {
  const street = input.streetAddress?.trim() || input.district?.trim();
  return {
    "@context": "https://schema.org", "@type": "Hospital",
    name: input.name,
    url: `${siteOrigin()}/${input.locale}${input.path}`,
    address: {
      "@type": "PostalAddress",
      ...(input.city ? { addressLocality: input.city } : {}),
      ...(street ? { streetAddress: street } : {}),
      addressCountry: "SA",
    },
    ...placeFacts(input),
  };
}

export function pharmacy(input: PlaceInput): Record<string, unknown> {
  const street = input.streetAddress?.trim() || input.district?.trim();
  return {
    "@context": "https://schema.org", "@type": "Pharmacy",
    name: input.name,
    url: `${siteOrigin()}/${input.locale}${input.path}`,
    ...(input.city || street ? { address: { "@type": "PostalAddress", ...(input.city ? { addressLocality: input.city } : {}), ...(street ? { streetAddress: street } : {}), addressCountry: "SA" } } : {}),
    ...placeFacts(input),
  };
}

export function medicalCondition(input: { name: string; path: string; locale: Locale; symptoms?: string[]; overview?: string | null }): Record<string, unknown> {
  return {
    "@context": "https://schema.org", "@type": "MedicalCondition",
    name: input.name,
    url: `${siteOrigin()}/${input.locale}${input.path}`,
    inLanguage: input.locale,
    ...(input.overview ? { description: input.overview } : {}),
    ...(input.symptoms?.length ? { signOrSymptom: input.symptoms.map(s => ({ "@type": "MedicalSymptom", name: s })) } : {}),
  };
}

export function labTest(input: {
  name: string; path: string; locale: Locale; description?: string | null; sampleType?: string | null; fastHours?: number | null;
  /** What providers charge for this test, when priced (AggregateOffer); nothing without a price. */
  offers?: { low: number; high: number; currency: string; count: number } | null;
}): Record<string, unknown> {
  return {
    "@context": "https://schema.org", "@type": "MedicalTest",
    name: input.name,
    url: `${siteOrigin()}/${input.locale}${input.path}`,
    inLanguage: input.locale,
    ...(input.description ? { description: input.description } : {}),
    // MedicalSpecialty enumeration value for laboratory medicine (schema.org/MedicalSpecialty;
    // "MedicalPathology" is not a member of that enumeration).
    ...(input.sampleType ? { relevantSpecialty: "LaboratoryScience" } : {}),
  };
}

export function radiologyService(input: {
  name: string; path: string; locale: Locale; description?: string | null;
}): Record<string, unknown> {
  return {
    // schema.org DiagnosticProcedure ("Diagnostic" is not a MedicalProcedureType value)
    "@context": "https://schema.org", "@type": "DiagnosticProcedure",
    name: input.name,
    url: `${siteOrigin()}/${input.locale}${input.path}`,
    inLanguage: input.locale,
    ...(input.description ? { description: input.description } : {}),
  };
}

export function nursingService(input: {
  name: string; path: string; locale: Locale; description?: string | null;
}): Record<string, unknown> {
  return {
    // a home nursing service; "Nursing" is not a MedicalProcedureType value, so no procedureType
    "@context": "https://schema.org", "@type": "MedicalProcedure",
    name: input.name,
    url: `${siteOrigin()}/${input.locale}${input.path}`,
    inLanguage: input.locale,
    ...(input.description ? { description: input.description } : {}),
  };
}

/** The public medicines/products catalogue as a schema.org Dataset (seo.md 6.3).
 *  Only properties the platform's real feeds support are emitted: the catalogue
 *  is genuinely distributed (merchant feed + public AI-catalog API), so
 *  `distribution` names those real endpoints. No datePublished/dateModified
 *  (the catalogue is live and event-driven — no single honest date exists),
 *  no license (none is published), no temporalCoverage. */
export function catalogueDataset(input: {
  name: string; description: string; locale: Locale; path: string;
  distributions: Array<{ format: string; url: string }>;
}): Record<string, unknown> {
  const publisher = { "@type": "Organization", name: "Nabd Plus", url: siteOrigin() };
  return {
    "@context": "https://schema.org", "@type": "Dataset",
    name: input.name,
    description: input.description,
    url: `${siteOrigin()}/${input.locale}${input.path}`,
    inLanguage: input.locale,
    creator: publisher,
    provider: publisher,
    spatialCoverage: { "@type": "Country", name: "Saudi Arabia" },
    variableMeasured: ["Medicine name", "Official price", "Availability", "Active ingredient", "GTIN"],
    distribution: input.distributions.map((d) => ({ "@type": "DataDownload", encodingFormat: d.format, contentUrl: d.url })),
  };
}


