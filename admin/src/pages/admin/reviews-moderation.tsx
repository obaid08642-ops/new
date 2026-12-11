import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import { adminFetch, adminMutation, apiErrorMessage } from '@/lib/admin-client';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataTable } from '@/components/DataTable';
import { pendingReviewQueue, type PendingReview } from '@/utils/reviews-moderation';

/**
 * Patient-review moderation (E-1). The backend queue was complete with no screen:
 * GET /admin/ratings/pending, POST /admin/ratings/:id/approve, POST /admin/ratings/:id/reject {reason}
 * — all behind the reviews.moderate permission (the route gate and the sidebar both ask for it).
 */

type Action = 'approve' | 'reject';
const PAGE_SIZE = 20;

const approveBtnStyle: React.CSSProperties = {
  minHeight: 44, padding: '0 16px', borderRadius: 10, border: 'none', cursor: 'pointer',
  background: 'var(--nabd-color-status-success-fill)', color: 'var(--nabd-color-text-onBrand)', fontWeight: 700, fontSize: 14,
};
const rejectBtnStyle: React.CSSProperties = {
  minHeight: 44, padding: '0 16px', borderRadius: 10, cursor: 'pointer',
  background: 'transparent', border: '1px solid var(--nabd-color-status-danger-fg)', color: 'var(--nabd-color-status-danger-fg)', fontWeight: 700, fontSize: 14,
};
const pagerBtnStyle: React.CSSProperties = {
  minHeight: 44, padding: '0 16px', borderRadius: 10, cursor: 'pointer',
  background: 'transparent', border: '1px solid var(--nabd-color-border-subtle)', color: 'var(--nabd-color-text-primary)', fontWeight: 700, fontSize: 14,
};

export default function ReviewsModerationPage() {
  const [rows, setRows] = useState<PendingReview[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [target, setTarget] = useState<PendingReview | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [reason, setReason] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (pg: number) => {
    setLoading(true);
    setError('');
    try {
      const queue = pendingReviewQueue(await adminFetch<unknown>(`/api/admin/admin/ratings/pending?page=${pg}&limit=${PAGE_SIZE}`));
      setRows(queue.rows);
      setTotal(queue.total);
    } catch (cause) {
      setError(apiErrorMessage(cause, 'تعذر تحميل التقييمات.'));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(page); }, [load, page]);

  function ask(row: PendingReview, next: Action) {
    setTarget(row);
    setReason('');
    setDialogError('');
    setNotice('');
    setAction(next);
  }
  const cancel = useCallback(() => { if (!saving) setAction(null); }, [saving]);

  async function confirm() {
    if (!target || !action) return;
    if (action === 'reject' && reason.trim().length === 0) { setDialogError('اكتب سبب الرفض.'); return; }
    setSaving(true);
    setDialogError('');
    try {
      const path = `/api/admin/admin/ratings/${encodeURIComponent(target.id)}/${action}`;
      if (action === 'approve') await adminMutation(path, 'POST');
      else await adminMutation(path, 'POST', { reason: reason.trim() });
      setRows((list) => list.filter((r) => r.id !== target.id));
      setTotal((t) => Math.max(0, t - 1));
      setNotice(action === 'approve' ? 'تم اعتماد التقييم ونشره على صفحة المزود.' : 'تم رفض التقييم وحفظ السبب مع القرار.');
      setAction(null);
      setTarget(null);
    } catch (cause) {
      setDialogError(apiErrorMessage(cause, action === 'approve' ? 'تعذر اعتماد التقييم. لم يتغير شيء.' : 'تعذر رفض التقييم. لم يتغير شيء.'));
    } finally {
      setSaving(false);
    }
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <Head><title>مراجعة تقييمات المرضى | نبض بلس</title></Head>
      <section dir="rtl" className="space-y-6 p-6 md:p-8">
        <header>
          <h1 className="text-3xl font-bold">مراجعة تقييمات المرضى</h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--nabd-color-text-secondary)' }}>
            التقييمات المكتوبة بانتظار قرار النشر ({total.toLocaleString('ar-SA-u-ca-gregory')} بانتظار المراجعة). الاعتماد ينشر التقييم على صفحة المزود، والرفض يتطلب سبباً يُحفظ مع القرار.
          </p>
        </header>
        {error ? <p role="alert" className="rounded-lg p-3" style={{ background: 'var(--nabd-color-status-danger-bg)', color: 'var(--nabd-color-status-danger-fg)' }}>{error}</p> : null}
        {notice ? <p role="status" className="rounded-lg p-3" style={{ background: 'var(--nabd-color-status-success-bg)', color: 'var(--nabd-color-status-success-fg)' }}>{notice}</p> : null}
        <DataTable
          loading={loading}
          rows={rows}
          getRowKey={(row) => row.id}
          emptyText="لا توجد تقييمات بانتظار المراجعة."
          columns={[
            { key: 'reviewer', header: 'المريض', render: (row) => <strong>{row.reviewerName || '—'}</strong> },
            { key: 'provider', header: 'المزود', render: (row) => <span dir="ltr" className="font-mono text-xs">{row.providerId || '—'}</span> },
            { key: 'score', header: 'الدرجة', render: (row) => (row.score === null ? '—' : `${row.score} / 5`) },
            { key: 'comment', header: 'التعليق', render: (row) => row.comment || '—' },
            { key: 'source', header: 'المصدر', render: (row) => (row.source === 'review' ? 'مراجعة من التطبيق' : 'تقييم حجز') },
            { key: 'date', header: 'التاريخ', render: (row) => row.createdAt.slice(0, 10) },
            {
              key: 'decide',
              header: 'القرار',
              actions: true,
              render: (row) => (
                <span className="inline-flex gap-2">
                  <button type="button" onClick={() => ask(row, 'approve')} style={approveBtnStyle}>اعتماد ونشر</button>
                  <button type="button" onClick={() => ask(row, 'reject')} style={rejectBtnStyle}>رفض</button>
                </span>
              ),
            },
          ]}
        />
        {pages > 1 ? (
          <nav className="flex items-center gap-3">
            <button type="button" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))} style={pagerBtnStyle}>السابق</button>
            <span className="text-sm">صفحة {page} من {pages}</span>
            <button type="button" disabled={page >= pages || loading} onClick={() => setPage((p) => Math.min(pages, p + 1))} style={pagerBtnStyle}>التالي</button>
          </nav>
        ) : null}
      </section>
      <ConfirmDialog
        open={action !== null}
        title={action === 'approve' ? 'اعتماد التقييم ونشره؟' : 'رفض التقييم؟'}
        confirmLabel={action === 'approve' ? 'نعم، اعتمد' : 'نعم، ارفض'}
        busy={saving}
        onConfirm={() => void confirm()}
        onCancel={cancel}
      >
        {action === 'approve' ? (
          <p className="font-bold">سيظهر التقييم على صفحة المزود فوراً.</p>
        ) : (
          <label className="block text-sm">
            سبب الرفض (يُحفظ مع قرار المراجعة)
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 min-h-20 w-full rounded border p-2 text-base" />
          </label>
        )}
        {dialogError ? <p role="alert" className="rounded-lg p-2" style={{ background: 'var(--nabd-color-status-danger-bg)', color: 'var(--nabd-color-status-danger-fg)' }}>{dialogError}</p> : null}
      </ConfirmDialog>
    </>
  );
}
