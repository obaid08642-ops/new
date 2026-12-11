import { isLicenceLapsed } from './provider-licence';

/**
 * Owner model (2026-12-11): the platform employs no providers. Doctors,
 * hospitals, labs, nursing providers and pharmacies are licensed themselves
 * (Ministry of Health / syndicate / SCFHS), upload their licence documents,
 * and an admin accepts them only when the file is complete and legal —
 * otherwise reject / request changes / suspend. The platform takes
 * commission only; it holds no provider licence of its own.
 *
 * This is the completeness half of that review, as a pure function so every
 * approval path (provider moderation, approval-workflow publication, the
 * legacy admin approve) applies the SAME rule. The SCFHS registry/manual
 * check for practitioners stays in `common/scfhs-license.ts`; this covers
 * what that gate never looked at: facility licence numbers, lapsed expiry
 * dates, and the required document set per provider type
 * (`REQUIRED_DOCS_BY_PROVIDER_TYPE`, passed in by the caller).
 */

export interface LicenceDocumentRow {
  doc_type?: unknown;
  review_status?: unknown;
}

export interface LicenceReviewInput {
  /** Provider type as stored (`lab` is the legacy spelling of `laboratory`). */
  type?: unknown;
  /** The provider profile / facility row under review (may be null). */
  profile?: Record<string, unknown> | null;
  /** provider_documents rows for the account. */
  documents?: LicenceDocumentRow[] | null;
  /** Required document types for this provider type. */
  requiredDocuments?: readonly string[];
  now?: number;
  /**
   * A missing expiry date blocks only when the deployment requires one
   * (PROVIDER_LICENSE_EXPIRY_REQUIRED=yes — the facility registration
   * screens did not always send it; see facility-license.ts). A LAPSED
   * date always blocks.
   */
  expiryRequired?: boolean;
}

const ACCEPTABLE = new Set(['pending', 'under_review', 'approved']);
const BLOCKING: Record<string, string> = {
  rejected: 'document_rejected',
  needs_replacement: 'document_needs_replacement',
};

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Legacy `lab` rows resolve to the laboratory document set, never to none. */
export function normalizeLicenceType(raw: unknown): string {
  const t = str(raw).toLowerCase();
  return t === 'lab' ? 'laboratory' : t;
}

/** Any licence number the provider themselves holds, by authority field. */
export function licenceNumberOf(profile: Record<string, unknown> | null | undefined): string {
  if (!profile) return '';
  return (
    str(profile.moh_license_number) ||
    str(profile.license_number) ||
    str(profile.scfhs_license_number) ||
    str(profile.sfda_license_number)
  );
}

/**
 * What stops this provider being accepted / shown to patients, as stable
 * problem codes the admin UI can render and the provider can act on.
 * Empty = complete enough for the admin's legal judgement on the documents
 * themselves (this checks presence and review state, never authenticity —
 * that is the admin reading the file, per owner decision 2026-11-17).
 */
export function licenceReviewProblems(input: LicenceReviewInput): string[] {
  const problems: string[] = [];
  const profile = input.profile ?? null;
  const required = input.requiredDocuments ?? [];
  const docs = Array.isArray(input.documents) ? input.documents : [];

  if (!licenceNumberOf(profile)) problems.push('licence_number_missing');

  const expiry = profile?.license_expiry_date;
  if (expiry !== null && expiry !== undefined && expiry !== '') {
    if (isLicenceLapsed(expiry, input.now ?? Date.now())) problems.push('licence_expired');
  } else if (input.expiryRequired) {
    problems.push('licence_expiry_missing');
  }

  // Best review state per required type: a re-uploaded pending copy clears
  // an older rejected one; a type whose only copies were rejected (or sent
  // back for replacement) blocks until a fresh copy arrives.
  const byType = new Map<string, string[]>();
  for (const d of docs) {
    const t = str(d?.doc_type);
    if (!t) continue;
    const list = byType.get(t) ?? [];
    list.push(str(d?.review_status) || 'pending');
    byType.set(t, list);
  }
  const missing: string[] = [];
  for (const t of required) {
    const states = byType.get(t);
    if (!states?.length) { missing.push(t); continue; }
    if (states.some((s) => ACCEPTABLE.has(s))) continue;
    const blocking = states.map((s) => BLOCKING[s]).find(Boolean);
    problems.push(`${blocking ?? 'document_rejected'}:${t}`);
  }
  // Legacy wizard uploads: older app versions stored only the untyped
  // license_documents array (typed KYC rows are created at submit from typed
  // uploads). When NO typed rows exist at all, enough untyped files for the
  // admin to read count as present — the admin still sees every file in the
  // review screen. Once typed rows exist, they are the record.
  const untyped = Array.isArray(profile?.license_documents)
    ? (profile.license_documents as unknown[]).filter((v) => str(v)).length
    : 0;
  if (!(docs.length === 0 && untyped >= missing.length)) {
    for (const t of missing) problems.push(`missing_document:${t}`);
  }
  return problems;
}

export function licenceReviewComplete(input: LicenceReviewInput): boolean {
  return licenceReviewProblems(input).length === 0;
}
