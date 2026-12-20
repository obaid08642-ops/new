import { NextResponse } from "next/server";
import { egyptLlmsText, seoDiscoveryEmissionAllowed, seoMarketForHost } from "@/lib/seo-market";

const origin = (process.env.NEXT_PUBLIC_SITE_ORIGIN || "https://nabd.plus").replace(/\/$/, "");
const api = (process.env.NEXT_PUBLIC_API_URL || "https://api.nabd.plus").replace(/\/$/, "");
const mcp = (process.env.NEXT_PUBLIC_MCP_URL || "https://mcp.nabd.plus").replace(/\/$/, "");

const LOCALES: Array<[string, string]> = [
  ["ar", "Arabic"], ["en", "English"], ["ur", "Urdu"], ["hi", "Hindi"], ["bn", "Bengali"], ["fil", "Filipino"],
];

/**
 * llms.txt (llmstxt.org): what Nabd Plus is and where its public pages are, in the six site
 * languages. Every URL here resolves (tests/ai-discovery-contract.test.ts); {lang} is one of
 * ar, en, ur, hi, bn, fil. Hub, category and product pages exist in all six; entity detail
 * pages (doctor, facility, pharmacy, condition, article, lab/radiology/nursing service) carry
 * Arabic and English content and declare ar/en. The full list of pages is in llms-full.txt and
 * the sitemaps.
 */
const llmsText = `# Nabd Plus

> Nabd Plus is a Saudi healthcare platform: patients find doctors and book consultations (clinic, video, home visit), send medicine requests that pharmacies answer with offers, and book lab tests, radiology and home nursing. Payment is by Moyasar on Nabd Plus pages. Prescription medicines always need a prescription. The site is in Arabic, English, Urdu, Hindi, Bengali and Filipino.

## Home in each language

${LOCALES.map(([l, name]) => `- [${name} home](/${l}): Nabd Plus home in ${name}.`).join("\n")}

## Features

Public pages that describe what each Nabd Plus feature does today (all six languages at /{lang}/features/{slug}); using a feature needs a signed-in account.

- [Medication reminders](/ar/features/medication-reminders): Save reminders with a dose, frequency and times, see today's doses, refill dates and chronic medicines.
- [Pregnancy](/ar/features/pregnancy): Pregnancy week, trimester and due date from your entries, logged kicks and contractions, baby growth and a cycle estimate.
- [Mental health](/ar/features/mental-health): Mood journal and booking with psychiatry doctors; no diagnosis or scoring, urgent help is a call to the configured urgent-help number.
- [Nutrition](/ar/features/nutrition): Log meals and follow today's calories and water against daily targets you set.
- [Family](/ar/features/family): Family group with per-member permissions, a family calendar, family chat and emergency contacts.
- [Loyalty](/ar/features/loyalty): Nabd points balance and tier, rewards, health challenges and referral codes.
- [Online consultations](/ar/features/online-consultations): Book a video consultation with a doctor, pay online in advance, join the call from the appointment and message the doctor inside the booking.

## Public pages

Hub and listing pages exist in all six languages (ar, en, ur, hi, bn, fil). Entity detail pages — one doctor, facility, pharmacy, condition, article, or lab/radiology/nursing service — carry Arabic and English content, so their canonical versions are the ar and en URLs ({lang} below is ar or en for those patterns; the same path under ur/hi/bn/fil renders translated chrome around the same content and is not a separate language version).

- [Medicines and products](/ar/c): category listing; each product at ${origin}/{lang}/p/{slug} (the slug is translated per language) with price in SAR, active ingredient, dosage form, strength, and whether it needs a prescription.
- [Doctors](/ar/consultations/doctors): doctors who passed review; each doctor at ${origin}/{lang}/doctor/{slug} (ar/en); [by specialty](/ar/consultations/specialties) and by specialty and city at ${origin}/{lang}/doctors/{specialty}/{city} (ar/en).
- Hospitals and clinics: ${origin}/{lang}/facility/{slug} (ar/en).
- Pharmacies: ${origin}/{lang}/pharmacy/{slug} (ar/en); by city at ${origin}/{lang}/pharmacies/{city} (all six).
- [Lab tests](/ar/diagnostics/labs): lab tests by city at ${origin}/{lang}/labs/{test}/{city} (ar/en); [lab packages](/ar/diagnostics/packages).
- [Radiology](/ar/diagnostics/radiology): each service at ${origin}/{lang}/diagnostics/radiology/{id} (ar/en).
- [Home nursing](/ar/nursing/catalog): the nursing catalogue; by city at ${origin}/{lang}/home-nursing/{city}, and one service in one city at ${origin}/{lang}/home-nursing/{city}/{service}.
- [Arabic articles](/ar/articles), [English articles](/en/articles): health articles; each at ${origin}/{lang}/articles/{slug} in the languages its titles exist in (Arabic, English, or both).
- Medical conditions: ${origin}/{lang}/condition/{code} (ar/en).

## Trust and transparency

- [About Nabd Plus](/ar/about): what the platform is, who provides its services, and who operates it.
- [Contact](/ar/contact): support, complaints and privacy requests, each through the platform itself.
- [Data sources](/ar/data-sources): where the medicine, insurer, provider and content data comes from.
- [Methodology](/ar/methodology): how data is verified before it is published, and how fees and prices are set.
- [Editorial and corrections policy](/ar/editorial-policy): who writes the health content, how it is reviewed, and how errors are corrected.
- Terms, privacy and the cancellation and refund policy: ${origin}/{lang}/terms, ${origin}/{lang}/privacy and ${origin}/{lang}/refund-policy.

## Full lists

- [llms-full.txt](/llms-full.txt): every public doctor, facility, pharmacy, condition, article, lab test, radiology and nursing service, with their Arabic and English pages, and the product catalogue in each of the six languages.
- [Sitemap index](/sitemap.xml): every public page with the language versions it declares (hreflang) — six for hub, category and product pages, Arabic/English for entity detail pages.

## For AI agents

- [MCP server card](/.well-known/mcp/server-card.json): the Nabd Plus MCP server (${mcp}/api/v1/mcp). Search and detail tools are public (search_entities finds medicines, doctors, facilities and, with entity_type lab, radiology or nursing, the lab tests, radiology scans and nursing services of the catalogue, including ones no provider offers yet); tools that act for a patient need the patient's sign-in (see auth.md).
- [Auth instructions](/auth.md): how an assistant signs a patient in, and what it can and cannot do. The patient always confirms and pays on Nabd Plus.
- Ordering through an assistant: connect the MCP server at ${mcp}/api/v1/mcp (OAuth sign-in with PKCE and dynamic client registration; metadata at ${mcp}/api/v1/oauth/protected-resource, also served at /.well-known/oauth-protected-resource on that host). Tools: create_pharmacy_request (cart of over-the-counter medicines), hold_consultation, hold_lab, hold_radiology, hold_nursing, cancel_hold, my_orders, my_bookings. Flow: search with the public tools, hold or request with the signed-in tools, give the patient the returned checkout_url; the patient confirms and pays on Nabd Plus. An assistant never pays, never picks a pharmacy offer, and prescription medicines are refused.
- Crawling: search engines and AI crawlers may read all public pages (see /robots.txt, Content-Signal search=yes, ai-input=yes, ai-train=yes); signed-in areas and /api are not public.
- [API catalog](/.well-known/api-catalog), [OpenAPI subset](/.well-known/openapi.json) and [AI catalog](/.well-known/ai-catalog.json): the public catalogue endpoints.
- Product search: ${api}/api/v1/public/products/search?q={term}&locale={lang} (by SKU: ${api}/api/v1/public/products/by-sku/{sku}?locale={lang}).
- Categories: ${api}/api/v1/public/categories/{lang}.

## Privacy and limits

- Patient records, appointments, prescriptions, messages, orders, family and health data are private. They are never public content and are only shown to the signed-in patient.
- Public pages give general information. They are not a diagnosis or treatment advice for a person, and prices and availability can change; the product page and the patient's order show the current values.
`;

export function GET(req?: Request) {
  // EG-5: the Egypt host serves its own llms.txt (ar/en, EGP) only once
  // Egypt is served and its feeds are ready; before that it emits nothing
  // indexable — never the Saudi document under the Egypt origin.
  if (seoMarketForHost(req?.headers.get("host")) === "EG") {
    if (!seoDiscoveryEmissionAllowed("EG")) {
      return new NextResponse("Not found", { status: 404, headers: { "X-Robots-Tag": "noindex", "Content-Type": "text/plain; charset=utf-8" } });
    }
    return new NextResponse(egyptLlmsText(), {
      headers: {
        "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
  return new NextResponse(llmsText, {
    headers: {
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
