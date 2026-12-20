import { routing } from "@/i18n/routing";

/** A locale home (/ar, /en/…). */
function isPublicLocaleHome(pathname: string) {
  return routing.locales.some((locale) => pathname === `/${locale}` || pathname === `/${locale}/`);
}

// Indexable public surfaces: locale homes, articles, the v14 product pages
// /{lang}/p/{slug}, category clusters /{lang}/c…, catalogue landing, plus the
// public SEO detail surfaces that already emit index:true metadata
// (doctor/facility/pharmacy/condition/pharmacies/labs/radiology/services/doctors-specialty,
// diagnostics packages, consultation specialties, home-care service pages, the feature pages /{lang}/features/{slug}). /pharmacy/{slug} excludes
// the signed-in pharmacy screens that share its prefix (cart flow, chat, payment...).
// The trust & legal pages (terms, privacy, refund-policy, telehealth-consent, provider-info,
// medicines/compare and the Phase 4 / G-7 pages about, contact, data-sources, methodology,
// editorial-policy) emit index:true hub metadata too; until they were named here the proxy
// stamped them X-Robots-Tag noindex anyway — an accidental noindex on valuable pages
// (seo.md 4.1), closed by naming them.
const LOCALE = "(?:ar|en|ur|hi|bn|fil)";
const PUBLIC_INDEXABLE = new RegExp(`^\\/${LOCALE}(?:\\/(?:articles(?:\\/[^/]+)?|p\\/[^/]+|c(?:\\/.*)?|medicine-catalog|medicines\\/compare|consultations\\/doctors(?:\\/[^/]+)?|consultations\\/specialties|diagnostics\\/labs(?:\\/[^/]+)?|diagnostics\\/radiology(?:\\/[^/]+)?|diagnostics\\/packages(?:\\/[^/]+)?|nursing\\/catalog|home-care\\/services\\/[^/]+|map|terms|privacy|refund-policy|telehealth-consent|provider-info|about|contact|data-sources|methodology|editorial-policy|doctor\\/[^/]+(?:\\/[^/]+)?|facility\\/[^/]+|pharmacy\\/(?!(?:barcode|broadcast-status|chat|custom-item|drug-not-found|filters|final-quote|insurance-decision|interactions|manual-order|order-confirm|payment|reorder|request|rx-order|scan-prescription|waiting-for-pharmacy)(?:\\/|$))[^/]+|condition\\/[^/]+|pharmacies(?:\\/[^/]+)?|labs(?:\\/[^/]+(?:\\/[^/]+)?)?|radiology(?:\\/[^/]+(?:\\/[^/]+)?)?|services(?:\\/[^/]+(?:\\/[^/]+)?)?|doctors\\/[^/]+(?:\\/[^/]+(?:\\/[^/]+)?)?|home-nursing(?:\\/[^/]+(?:\\/[^/]+)?)?|features\\/[^/]+))?\\/?$`);

export function isPublicIndexable(pathname: string) {
  return isPublicLocaleHome(pathname) || PUBLIC_INDEXABLE.test(pathname);
}

