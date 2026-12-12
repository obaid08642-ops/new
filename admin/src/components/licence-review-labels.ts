/**
 * Arabic labels for the licence-completeness problem codes the backend
 * returns in `licence_review.problems` (common/licence-review.ts, #3034).
 * The admin review screen renders these so the reviewer sees exactly what
 * blocks approval BEFORE pressing approve (which refuses with the same
 * list) — and can tell the provider what to fix. An unknown code is shown
 * verbatim, never hidden: a new backend code must not silently disappear
 * from the review screen.
 */
export interface LicenceReview {
  complete?: boolean;
  problems?: string[];
  required_documents?: string[];
}

const PROBLEM_LABELS: Record<string, string> = {
  licence_number_missing: 'رقم الترخيص غير مسجل',
  licence_expired: 'الترخيص منتهي الصلاحية',
  licence_expiry_missing: 'تاريخ انتهاء الترخيص غير مسجل',
};

const DOCUMENT_PROBLEM_LABELS: Record<string, string> = {
  missing_document: 'مستند مطلوب غير مرفوع',
  document_rejected: 'مستند مرفوض ويحتاج إعادة رفع',
  document_needs_replacement: 'مستند يحتاج استبدالاً',
};

/** One problem code (`missing_document:<type>`) as an admin-readable line. */
export function licenceProblemLabel(code: string): string {
  const raw = String(code || '').trim();
  if (!raw) return raw;
  const sep = raw.indexOf(':');
  if (sep > 0) {
    const head = raw.slice(0, sep);
    const docType = raw.slice(sep + 1).trim();
    const label = DOCUMENT_PROBLEM_LABELS[head];
    if (label) return docType ? `${label}: ${docType}` : label;
    return raw;
  }
  return PROBLEM_LABELS[raw] || raw;
}

/** Normalised view of the API block; null when the API sent none (old payload). */
export function licenceReviewView(review: unknown): { complete: boolean; problems: string[]; requiredDocuments: string[] } | null {
  if (!review || typeof review !== 'object') return null;
  const r = review as LicenceReview;
  const problems = Array.isArray(r.problems) ? r.problems.filter((p): p is string => typeof p === 'string' && !!p.trim()) : [];
  const requiredDocuments = Array.isArray(r.required_documents)
    ? r.required_documents.filter((d): d is string => typeof d === 'string' && !!d.trim())
    : [];
  // Trust the problem list over the flag: a payload claiming complete while
  // listing problems must still show the blockers.
  return { complete: problems.length === 0 && r.complete !== false, problems, requiredDocuments };
}
