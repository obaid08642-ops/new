/**
 * Phase 1 item 17 — Egyptian medicine importer, plan-only core (pre-licence).
 *
 * Why this exists before the source licence (inventory item 36): when the
 * licence lands, the load itself should be mechanical. This core turns
 * source rows into an import PLAN — concept documents plus EG
 * catalogue_registrations — with validation, deduplication and quarantine
 * decided and tested on synthetic rows. It writes nothing, opens no
 * connection and fetches nothing; applying a plan stays with the existing
 * guarded catalogue-apply path and a human review.
 *
 * Safety shape, deliberately different from the generic bulk import:
 * - Identity is registration number / barcode / (name+strength+form), never
 *   name alone — strengths of one brand are different products.
 * - The Egyptian official price lands on the EG registration as
 *   reference_price (EGP) with source + date, never on the concept's `price`,
 *   which is the Saudi catalogue's field and must not be overwritten by EG.
 * - Prescription classification is explicit-only: a row that does not state
 *   it is quarantined, never defaulted to "no prescription".
 * - Every planned concept is governance-closed (pending review, not public,
 *   not indexable, not verified), so a plan applied verbatim cannot leak a
 *   product to patients, guests or search engines before medical review.
 * - Real (non-synthetic) rows are refused without a licence attestation
 *   naming the source and the licence; synthetic rows are stamped as such
 *   in provenance and can never be planned as public.
 * - Re-planning the same rows against the planned state is a no-op
 *   (idempotent), and fields a human has since reviewed are never
 *   overwritten by a re-import.
 */
import { createHash } from 'crypto';
import { resolveEgCategoryPath } from './eg-taxonomy';

export const EG_MARKET_ID = 'EG';
export const EG_REFERENCE_CURRENCY = 'EGP';

/** One source row, as an EG catalogue export would carry it. All fields untrusted. */
export interface EgSourceRow {
  /** Source's own row id, kept for traceability/quarantine reports. */
  sourceRowId?: string;
  nameAr?: string | null;
  nameEn?: string | null;
  activeIngredient?: string | null;
  manufacturer?: string | null;
  /** Explicit source category label or path ("main > sub" / tag list). */
  category?: string | string[] | null;
  form?: string | null;
  strength?: string | null;
  packageSize?: string | null;
  barcode?: string | null;
  /** EDA registration number, when the source carries it. */
  registrationNumber?: string | null;
  /** Official EG price, major units (EGP). Null/absent = not sourced, never 0-filled. */
  referencePriceEgp?: number | string | null;
  referencePriceDate?: string | null;
  /** Explicit prescription classification. Absent/null = unknown = quarantine. */
  requiresPrescription?: boolean | null;
  controlled?: boolean | null;
  coldChain?: boolean | null;
  imageUrl?: string | null;
}

export interface EgImportOptions {
  /** True only for generated test rows. Synthetic plans are stamped and never public. */
  synthetic: boolean;
  /**
   * Required for real rows: who licensed what. Without it the planner refuses
   * the whole batch (throws), so an unlicensed export cannot be planned by
   * accident. Ignored for synthetic rows.
   */
  licence?: { sourceName: string; licenceRef: string } | null;
  /** Clock injection for deterministic plans/tests. */
  now?: Date;
}

export type EgQuarantineReason =
  | 'missing_name'
  | 'unmapped_category'
  | 'rx_unknown'
  | 'invalid_barcode'
  | 'invalid_price'
  | 'invalid_price_date'
  | 'duplicate_in_batch'
  | 'identity_conflict';

export interface EgQuarantinedRow {
  sourceRowId: string | null;
  reasons: EgQuarantineReason[];
  detail: string;
}

export interface EgPlannedConcept {
  /** Deterministic concept id derived from identity, stable across re-imports. */
  id: string;
  identityKey: string;
  name_ar: string;
  name_en: string | null;
  active_ingredient: string | null;
  manufacturer: string | null;
  category: string;
  sub_category: string | null;
  form: string | null;
  strength: string | null;
  package_size: string | null;
  barcode: string | null;
  requires_prescription: boolean;
  controlled: boolean;
  cold_chain: boolean;
  image: string | null;
  source: 'eg_import';
  provenance: string;
  verified: false;
  public_eligibility: false;
  indexing_eligibility: false;
  medical_review_status: 'pending';
}

export interface EgPlannedRegistration {
  kind: 'medicine';
  concept_id: string;
  market_id: typeof EG_MARKET_ID;
  local_code: string | null;
  registration_number: string | null;
  requires_prescription: boolean;
  reference_price: number | null;
  reference_price_currency: typeof EG_REFERENCE_CURRENCY | null;
  reference_price_source: string | null;
  reference_price_updated_at: string | null;
  status: 'active';
  effective_from: string;
}

export interface EgImportPlan {
  synthetic: boolean;
  concepts: EgPlannedConcept[];
  registrations: EgPlannedRegistration[];
  quarantined: EgQuarantinedRow[];
  report: {
    rowsIn: number;
    planned: number;
    quarantined: number;
    byReason: Partial<Record<EgQuarantineReason, number>>;
    byCategoryKey: Record<string, number>;
    withBarcode: number;
    withRegistrationNumber: number;
    withReferencePrice: number;
    /** Rows whose category path had unmapped tail labels (mapped parent used). */
    categoryTailUnmapped: number;
  };
}

const clean = (v: string | null | undefined): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t : null;
};

/** Fold a name for identity matching only (never stored): case/diacritic/alef variants of the same name. */
export function normalizeIdentityText(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/[^a-z0-9؀-ۿ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Validate + normalise a GTIN barcode (EAN-8/UPC-A/EAN-13/GTIN-14) including
 * its check digit. UPC-A is widened to EAN-13 so the same product joins
 * across sources that spell it either way. Returns null when invalid.
 */
export function normalizeBarcode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits) || ![8, 12, 13, 14].includes(digits.length)) return null;
  const body = digits.slice(0, -1);
  const check = Number(digits[digits.length - 1]);
  let sum = 0;
  for (let i = 0; i < body.length; i += 1) {
    const fromRight = body.length - i;
    sum += Number(body[i]) * (fromRight % 2 === 1 ? 3 : 1);
  }
  if ((10 - (sum % 10)) % 10 !== check) return null;
  return digits.length === 12 ? `0${digits}` : digits;
}

/** Parse an official price: positive finite number, at most 2 decimals. Null = not sourced. */
export function parseReferencePrice(raw: number | string | null | undefined): { ok: true; value: number | null } | { ok: false } {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: null };
  const value = typeof raw === 'string' ? Number(raw.replace(/,/g, '').trim()) : raw;
  if (!Number.isFinite(value) || value <= 0) return { ok: false };
  if (Math.round(value * 100) !== value * 100 && Math.abs(Math.round(value * 100) - value * 100) > 1e-9) return { ok: false };
  return { ok: true, value: Math.round(value * 100) / 100 };
}

function identityKeyOf(parts: { registrationNumber: string | null; barcode: string | null; name: string; strength: string | null; form: string | null }): string {
  if (parts.registrationNumber) return `reg:${parts.registrationNumber.toUpperCase()}`;
  if (parts.barcode) return `gtin:${parts.barcode}`;
  return `name:${normalizeIdentityText(parts.name)}|${normalizeIdentityText(parts.strength ?? '')}|${normalizeIdentityText(parts.form ?? '')}`;
}

export function conceptIdForIdentity(identityKey: string): string {
  return `egmed_${createHash('sha256').update(identityKey).digest('hex').slice(0, 24)}`;
}

/**
 * Plan an EG import batch. Pure: same rows + same clock = same plan.
 * Throws only for the licence gate (real rows without attestation) — a
 * batch-level refusal, not a per-row quarantine, so it cannot be missed in
 * a report.
 */
export function planEgMedicineImport(rows: readonly EgSourceRow[], options: EgImportOptions): EgImportPlan {
  if (!options.synthetic && !(options.licence?.sourceName?.trim() && options.licence?.licenceRef?.trim())) {
    throw new Error(
      'eg-import: refusing to plan real rows without a licence attestation (sourceName + licenceRef). ' +
        'The EG source licence is inventory item 36; until it lands, only synthetic rows may be planned.',
    );
  }
  const now = options.now ?? new Date();
  const provenance = options.synthetic
    ? 'eg_import_synthetic_pending_review'
    : `eg_import_pending_review:${options.licence!.sourceName.trim()}`;
  const priceSource = options.synthetic ? 'synthetic' : options.licence!.sourceName.trim();

  const concepts: EgPlannedConcept[] = [];
  const registrations: EgPlannedRegistration[] = [];
  const quarantined: EgQuarantinedRow[] = [];
  const seenIdentity = new Map<string, string | null>();
  const seenBarcodeOwner = new Map<string, string>();
  const seenRegOwner = new Map<string, string>();
  const byReason: Partial<Record<EgQuarantineReason, number>> = {};
  const byCategoryKey: Record<string, number> = {};
  let withBarcode = 0;
  let withRegistrationNumber = 0;
  let withReferencePrice = 0;
  let categoryTailUnmapped = 0;

  const quarantine = (row: EgSourceRow, reasons: EgQuarantineReason[], detail: string) => {
    quarantined.push({ sourceRowId: clean(row.sourceRowId), reasons, detail });
    for (const r of reasons) byReason[r] = (byReason[r] ?? 0) + 1;
  };

  for (const row of rows) {
    const reasons: EgQuarantineReason[] = [];
    const details: string[] = [];

    const nameAr = clean(row.nameAr);
    const nameEn = clean(row.nameEn);
    // Medicine.name_ar is required; an English-only row is kept visible in
    // quarantine for translation, never silently promoted into name_ar.
    if (!nameAr) { reasons.push('missing_name'); details.push(nameEn ? 'name_ar missing (name_en present)' : 'name_ar and name_en missing'); }

    const resolved = resolveEgCategoryPath(row.category ?? null);
    if (!resolved) { reasons.push('unmapped_category'); details.push(`category not in EG taxonomy: ${JSON.stringify(row.category ?? null)}`); }

    if (typeof row.requiresPrescription !== 'boolean') {
      reasons.push('rx_unknown');
      details.push('requiresPrescription not stated; never defaulted');
    }

    let barcode: string | null = null;
    if (clean(row.barcode)) {
      barcode = normalizeBarcode(row.barcode);
      if (!barcode) { reasons.push('invalid_barcode'); details.push(`barcode failed GTIN check: ${clean(row.barcode)}`); }
    }

    const price = parseReferencePrice(row.referencePriceEgp);
    if (!price.ok) { reasons.push('invalid_price'); details.push(`reference price not a positive 2dp amount: ${JSON.stringify(row.referencePriceEgp)}`); }

    let priceDate: string | null = null;
    if (clean(row.referencePriceDate)) {
      const parsed = new Date(row.referencePriceDate as string);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() > now.getTime()) {
        reasons.push('invalid_price_date');
        details.push(`reference price date invalid or future: ${clean(row.referencePriceDate)}`);
      } else {
        priceDate = parsed.toISOString();
      }
    }

    if (reasons.length > 0 || !nameAr || !resolved || !price.ok) {
      quarantine(row, reasons, details.join('; '));
      continue;
    }

    const registrationNumber = clean(row.registrationNumber);
    const identityKey = identityKeyOf({
      registrationNumber,
      barcode,
      name: nameAr,
      strength: clean(row.strength),
      form: clean(row.form),
    });

    if (seenIdentity.has(identityKey)) {
      quarantine(row, ['duplicate_in_batch'], `identity ${identityKey} already planned from row ${seenIdentity.get(identityKey) ?? '(no id)'}`);
      continue;
    }
    // Cross-identity conflicts: same barcode under a different registration
    // (or vice versa) means the source disagrees with itself — human call.
    const barcodeOwner = barcode ? seenBarcodeOwner.get(barcode) : undefined;
    const regOwner = registrationNumber ? seenRegOwner.get(registrationNumber.toUpperCase()) : undefined;
    if ((barcodeOwner && barcodeOwner !== identityKey) || (regOwner && regOwner !== identityKey)) {
      quarantine(row, ['identity_conflict'], `barcode/registration already bound to ${barcodeOwner ?? regOwner}, this row is ${identityKey}`);
      continue;
    }
    seenIdentity.set(identityKey, clean(row.sourceRowId));
    if (barcode) seenBarcodeOwner.set(barcode, identityKey);
    if (registrationNumber) seenRegOwner.set(registrationNumber.toUpperCase(), identityKey);

    const conceptId = conceptIdForIdentity(identityKey);
    concepts.push({
      id: conceptId,
      identityKey,
      name_ar: nameAr,
      name_en: nameEn,
      active_ingredient: clean(row.activeIngredient),
      manufacturer: clean(row.manufacturer),
      category: resolved.node.category,
      sub_category: resolved.node.subCategory,
      form: clean(row.form),
      strength: clean(row.strength),
      package_size: clean(row.packageSize),
      barcode,
      requires_prescription: row.requiresPrescription as boolean,
      controlled: row.controlled === true,
      cold_chain: row.coldChain === true,
      // Images are a separate rights question (zero legal image path today);
      // the plan carries the URL for review but nothing publishes it.
      image: clean(row.imageUrl),
      source: 'eg_import',
      provenance,
      verified: false,
      public_eligibility: false,
      indexing_eligibility: false,
      medical_review_status: 'pending',
    });
    registrations.push({
      kind: 'medicine',
      concept_id: conceptId,
      market_id: EG_MARKET_ID,
      local_code: registrationNumber,
      registration_number: registrationNumber,
      requires_prescription: row.requiresPrescription as boolean,
      reference_price: price.value,
      reference_price_currency: price.value === null ? null : EG_REFERENCE_CURRENCY,
      reference_price_source: price.value === null ? null : priceSource,
      reference_price_updated_at: price.value === null ? null : priceDate,
      status: 'active',
      effective_from: now.toISOString(),
    });

    byCategoryKey[resolved.node.key] = (byCategoryKey[resolved.node.key] ?? 0) + 1;
    if (resolved.unmappedLabels.length > 0) categoryTailUnmapped += 1;
    if (barcode) withBarcode += 1;
    if (registrationNumber) withRegistrationNumber += 1;
    if (price.value !== null) withReferencePrice += 1;
  }

  return {
    synthetic: options.synthetic,
    concepts,
    registrations,
    quarantined,
    report: {
      rowsIn: rows.length,
      planned: concepts.length,
      quarantined: quarantined.length,
      byReason,
      byCategoryKey,
      withBarcode,
      withRegistrationNumber,
      withReferencePrice,
      categoryTailUnmapped,
    },
  };
}

/**
 * Diff a fresh plan against already-imported concepts (by deterministic id):
 * inserts, field updates, and no-ops. Governance/review fields and any field
 * a human has reviewed (`reviewedFields`) are never overwritten, so a
 * re-import cannot un-approve, re-hide or silently revert a reviewed edit.
 * Identical re-plan = zero inserts and zero updates (idempotent).
 */
export interface EgExistingConcept {
  id: string;
  reviewedFields?: readonly string[];
  [field: string]: unknown;
}

const NEVER_OVERWRITE = new Set(['id', 'identityKey', 'source', 'provenance', 'verified', 'public_eligibility', 'indexing_eligibility', 'medical_review_status']);

export function diffEgImportPlan(
  plan: EgImportPlan,
  existing: readonly EgExistingConcept[],
): { inserts: EgPlannedConcept[]; updates: { id: string; changes: Record<string, unknown> }[]; unchanged: number } {
  const byId = new Map(existing.map((e) => [e.id, e]));
  const inserts: EgPlannedConcept[] = [];
  const updates: { id: string; changes: Record<string, unknown> }[] = [];
  let unchanged = 0;
  for (const concept of plan.concepts) {
    const current = byId.get(concept.id);
    if (!current) { inserts.push(concept); continue; }
    const reviewed = new Set(current.reviewedFields ?? []);
    const changes: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(concept)) {
      if (NEVER_OVERWRITE.has(field) || reviewed.has(field)) continue;
      if (JSON.stringify(current[field] ?? null) !== JSON.stringify(value ?? null)) changes[field] = value;
    }
    if (Object.keys(changes).length === 0) unchanged += 1;
    else updates.push({ id: concept.id, changes });
  }
  return { inserts, updates, unchanged };
}
