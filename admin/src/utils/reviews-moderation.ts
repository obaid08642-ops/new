/**
 * Parsing for the patient-review moderation queue (E-1).
 * GET /admin/ratings/pending answers { data, total, page }: rows come from two
 * stores — `ratings` (source absent) and app-written `reviews` (source: 'review') —
 * already merged oldest-first by the backend. A row is only usable with a string id.
 */

export interface PendingReview {
  id: string;
  providerId: string;
  reviewerName: string;
  score: number | null;
  comment: string;
  /** 'review' = written in the app (POST /patient-ux/review); anything else = a booking rating. */
  source: string;
  createdAt: string;
}

type Raw = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' ? v : '');

export function pendingReview(raw: unknown): PendingReview | null {
  const r = (raw && typeof raw === 'object' ? raw : null) as Raw | null;
  if (!r || typeof r.id !== 'string') return null;
  return {
    id: r.id,
    providerId: text(r.provider_id),
    reviewerName: text(r.user_name),
    score: typeof r.score === 'number' ? r.score : null,
    comment: text(r.comment),
    source: text(r.source),
    createdAt: text(r.createdAt),
  };
}

export function pendingReviewQueue(raw: unknown): { rows: PendingReview[]; total: number } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Raw;
  const data = Array.isArray(r.data) ? r.data : Array.isArray(raw) ? raw : [];
  const rows = data.map(pendingReview).filter((x): x is PendingReview => x !== null);
  const total = typeof r.total === 'number' ? r.total : rows.length;
  return { rows, total };
}
