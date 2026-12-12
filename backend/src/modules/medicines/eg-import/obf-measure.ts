/**
 * Phase 1 item 17 — Open Beauty Facts (OBF) join measurement, measure-only.
 *
 * Question this answers before any licence/decision: if the EG cosmetics
 * catalogue joins OBF by barcode, how much of it would actually match, and
 * how complete are the matched records (category, image, ingredients)?
 * The answer decides whether OBF is worth its ODbL share-alike obligations
 * (inventory EG-CAT-DECIDE-ODBL) — so this module MEASURES and copies
 * nothing: no OBF field is written into a planned concept, and the report
 * carries counts/rates only, never product data.
 *
 * Join key is the normalised GTIN (UPC-A widened to EAN-13), the same
 * normalisation the importer applies, so the measured rate is the rate the
 * real join would see.
 */
import { normalizeBarcode } from './eg-medicine-import';
import { resolveEgCategoryPath } from './eg-taxonomy';

/** The OBF fields the measurement looks at. Values are read for presence only. */
export interface ObfRecord {
  code?: string | null;
  categories_tags?: string[] | null;
  image_url?: string | null;
  ingredients_text?: string | null;
  product_name?: string | null;
  brands?: string | null;
}

export interface ObfJoinReport {
  catalogueRows: number;
  catalogueWithValidBarcode: number;
  obfRecords: number;
  obfWithValidBarcode: number;
  /** Catalogue rows whose barcode exists in OBF. */
  matched: number;
  /** matched / catalogueWithValidBarcode, 0 when denominator is 0. */
  matchRateOfBarcoded: number;
  /** matched / catalogueRows, 0 when denominator is 0. */
  matchRateOfAll: number;
  /** Among matched: how many OBF records carry each field (presence only). */
  matchedFieldPresence: {
    category: number;
    categoryResolvesToEgTaxonomy: number;
    image: number;
    ingredients: number;
    productName: number;
    brands: number;
  };
  /** Duplicate barcodes inside the OBF input (join would be ambiguous). */
  obfDuplicateBarcodes: number;
  licenceNote: string;
}

const present = (v: string | null | undefined): boolean => typeof v === 'string' && v.trim().length > 0;

export function measureObfJoin(
  catalogueBarcodes: readonly (string | null | undefined)[],
  obfRecords: readonly ObfRecord[],
): ObfJoinReport {
  const obfByBarcode = new Map<string, ObfRecord>();
  let obfWithValidBarcode = 0;
  let obfDuplicateBarcodes = 0;
  for (const record of obfRecords) {
    const barcode = normalizeBarcode(record.code);
    if (!barcode) continue;
    obfWithValidBarcode += 1;
    if (obfByBarcode.has(barcode)) obfDuplicateBarcodes += 1;
    else obfByBarcode.set(barcode, record);
  }

  let catalogueWithValidBarcode = 0;
  let matched = 0;
  const presence = { category: 0, categoryResolvesToEgTaxonomy: 0, image: 0, ingredients: 0, productName: 0, brands: 0 };
  for (const raw of catalogueBarcodes) {
    const barcode = normalizeBarcode(raw);
    if (!barcode) continue;
    catalogueWithValidBarcode += 1;
    const hit = obfByBarcode.get(barcode);
    if (!hit) continue;
    matched += 1;
    if (hit.categories_tags && hit.categories_tags.length > 0) {
      presence.category += 1;
      if (resolveEgCategoryPath(hit.categories_tags)) presence.categoryResolvesToEgTaxonomy += 1;
    }
    if (present(hit.image_url)) presence.image += 1;
    if (present(hit.ingredients_text)) presence.ingredients += 1;
    if (present(hit.product_name)) presence.productName += 1;
    if (present(hit.brands)) presence.brands += 1;
  }

  return {
    catalogueRows: catalogueBarcodes.length,
    catalogueWithValidBarcode,
    obfRecords: obfRecords.length,
    obfWithValidBarcode,
    matched,
    matchRateOfBarcoded: catalogueWithValidBarcode ? matched / catalogueWithValidBarcode : 0,
    matchRateOfAll: catalogueBarcodes.length ? matched / catalogueBarcodes.length : 0,
    matchedFieldPresence: presence,
    obfDuplicateBarcodes,
    licenceNote:
      'Measure-only: no OBF data copied. OBF database is ODbL (share-alike + attribution); ' +
      'using its contents needs the owner decision EG-CAT-DECIDE-ODBL before any join writes data.',
  };
}
