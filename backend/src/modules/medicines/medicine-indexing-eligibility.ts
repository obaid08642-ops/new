/**
 * S4 (visibility scale gates): the governed activation rule for a medicine's
 * `indexing_eligibility`.
 *
 * Before this, no code path set the flag true for medicines: import + medical
 * approval published the item to patients but left it out of every
 * search-engine surface (sitemaps, IndexNow, llms, merchant feed) until a
 * manual data operation flipped the flag. Providers already get
 * `indexing_eligibility: true` on admin approval
 * (provider-admin.service.ts); medicines now follow the same shape, with one
 * extra guard providers do not need: a completeness check, because a
 * catalogue import can approve rows that have no resolvable URL, no title or
 * no price, and indexing those publishes empty/price-0 pages.
 *
 * The completeness rule is derived from the surfaces that consume the flag,
 * not invented:
 *  - slug: the sitemap page builder drops slug-less rows after paging
 *    (seo-search.module.ts publicProductSitemapPage) and the product URL is
 *    /{locale}/p/{translations[db].slug || slug} (seo-public-urls.ts), so an
 *    item needs a base slug or at least one per-locale slug to have a
 *    canonical URL at all.
 *  - name: the merchant feed drops rows without a DTO name
 *    (publicMerchantFeedPage) and the page title derives from
 *    name_ar/name_en (missingPublicMedicineTranslations, med-i18n.ts).
 *  - price > 0: the merchant feed requires price > 0, and a structured-data
 *    Offer with price 0 was a shipped defect class (Phase 6); an indexable
 *    page must be able to state a real price.
 * Image is deliberately NOT required: the image sitemap already filters on
 * image presence separately, and a text-complete product page is indexable
 * without a photo.
 *
 * This function decides ONLY the indexing flag. Publication still requires
 * the existing governance triple (public_eligibility &&
 * medical_review_status = 'approved' && indexing_eligibility) everywhere it
 * is read; nothing here weakens that.
 */

export interface MedicineIndexingCandidate {
  is_deleted?: unknown;
  name_ar?: unknown;
  name_en?: unknown;
  slug?: unknown;
  price?: unknown;
  image?: unknown;
  translations?: Record<string, { slug?: unknown } | undefined> | null;
}

const nonEmpty = (v: unknown): boolean => typeof v === 'string' && v.trim().length > 0;

/** The completeness gaps that keep an approved medicine out of search surfaces. Empty = complete. */
export function medicineIndexingGaps(m: MedicineIndexingCandidate | null | undefined): string[] {
  if (!m || typeof m !== 'object') return ['missing'];
  const gaps: string[] = [];
  if (m.is_deleted === true) gaps.push('deleted');
  if (!nonEmpty(m.name_ar) && !nonEmpty(m.name_en)) gaps.push('name');
  const localeSlug = m.translations
    ? Object.values(m.translations).some((t) => nonEmpty(t?.slug))
    : false;
  if (!nonEmpty(m.slug) && !localeSlug) gaps.push('slug');
  const price = typeof m.price === 'number' ? m.price : Number(m.price);
  if (!Number.isFinite(price) || price <= 0) gaps.push('price');
  return gaps;
}

/**
 * The indexing decision at medical-review time: approval activates indexing
 * only for a complete item; rejection always deactivates it (the same shape
 * as provider rejection). An unapproved item can never become indexable
 * through this path.
 */
export function indexingEligibilityOnReview(
  m: MedicineIndexingCandidate | null | undefined,
  approve: boolean,
): boolean {
  return approve === true && medicineIndexingGaps(m).length === 0;
}
