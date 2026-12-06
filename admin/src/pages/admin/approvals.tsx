import { useCallback, useEffect, useMemo, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { adminFetch, adminMutation } from '@/lib/admin-client';
import { useCan } from '@/components/AdminGuard';

/**
 * One list of everything that waits for an admin decision. There is no backend endpoint that returns "all pending
 * with counts" (see needs-review admin-mobile-essentials), so each row reads the same list endpoint its own page
 * uses and shows the count; a row that fails shows an error and a retry instead of a fake zero.
 */

type Count = number | null;
/** `permission`: what the row's list endpoint requires on the backend; a role without it does not see the row (no 403 inside the page). */
type Row = { key: string; label: string; hint: string; href: string; permission?: string; count: () => Promise<Count> };

const asList = (r: unknown): unknown[] => (Array.isArray(r) ? r : Array.isArray((r as { data?: unknown[] } | null)?.data) ? (r as { data: unknown[] }).data : []);

/**
 * FP-A-42 (E-15): B2B pharmacy supply requests were orphaned — the backend
 * endpoints exist (governance/b2b.controller.ts: GET b2b/requests,
 * POST b2b/requests/:id/approve|reject, both decisions facility.edit) and are
 * registered in AdminModule, but no admin page called them. The decision card
 * at the bottom of this page is their first UI. Status values come from the
 * B2BRequest schema: 'pending' | 'approved' | 'rejected' (default 'pending').
 */
type B2bRequest = { id: string; pharmacy: string; total_items: number; input_method?: string; status: string; submitted?: string; items?: Array<{ name: string; qty: number; unit: string }> };
const B2B_INPUT_AR: Record<string, string> = { voice: 'صوتي', ocr: 'مسح ضوئي', manual: 'يدوي' };
const pendingReview = (list: unknown[]) => list.filter((i) => ((i as { medical_review_status?: string }).medical_review_status || 'pending') === 'pending').length;

const ROWS: Row[] = [
  { key: 'providers', label: 'مزودون جدد', hint: 'اعتماد أو رفض أو طلب تعديل', href: '/admin/provider-moderation', permission: 'facility.edit',
    count: async () => { const r = await adminFetch<{ items?: unknown[]; total?: number }>('/api/admin/admin/providers?status=pending&limit=100'); return r.total ?? (r.items || []).length; } },
  { key: 'deltas', label: 'تعديلات ملفات المزودين', hint: 'تعديلات بانتظار الاعتماد', href: '/admin/provider-moderation', permission: 'facility.edit',
    count: async () => asList(await adminFetch('/api/admin/admin/providers/provider-deltas')).length },
  { key: 'withdrawals', label: 'طلبات سحب المزودين', hint: 'اعتماد أو تحويل أو رفض', href: '/admin/payouts', permission: 'finance.read',
    count: async () => (await adminFetch<{ by_state?: Array<{ state: string; count: number }> }>('/api/admin/admin/finance/payouts?page=1&limit=1')).by_state?.filter((x) => ['PENDING_ADMIN_APPROVAL', 'AWAITING_SECOND_APPROVAL', 'APPROVED_FOR_PAYOUT'].includes(x.state)).reduce((sum, x) => sum + x.count, 0) ?? 0 },
  { key: 'returns', label: 'طلبات الإرجاع', hint: 'قيد المراجعة', href: '/admin/returns',
    count: async () => asList(await adminFetch('/api/admin/admin/returns?status=processing')).length },
  { key: 'changes', label: 'اقتراحات تعديل الأدوية', hint: 'تعديل حقول أو صنف جديد أو صورة', href: '/admin/medicines-catalog',
    count: async () => (await adminFetch<{ total?: number }>('/medicines/admin/change-requests?status=pending&page=1&limit=1')).total ?? 0 },
  { key: 'shortage', label: 'بلاغات نقص الأدوية', hint: 'اعتماد شارة النقص', href: '/admin/shortage-reports', permission: 'catalog.read',
    count: async () => (await adminFetch<{ total?: number }>('/medicines/admin/shortage-reports?status=pending&page=1&limit=1')).total ?? 0 },
  { key: 'images', label: 'اقتراحات صور الأدوية', hint: 'اعتماد أو رفض الصورة', href: '/admin/image-suggestions',
    count: async () => (await adminFetch<{ total?: number }>('/medicines/admin/image-suggestions?status=pending&page=1&limit=1')).total ?? 0 },
  { key: 'proposals', label: 'اقتراحات المزودين', hint: 'تحاليل وأشعة وحزم جديدة وتعديل الأسعار', href: '/admin/service-proposals', permission: 'catalog.read',
    count: async () => asList(await adminFetch('/approval-workflow/requests/pending')).length },
  { key: 'reviews', label: 'تقييمات المرضى', hint: 'اعتماد أو رفض مع السبب', href: '/admin/reviews-moderation', permission: 'reviews.moderate',
    count: async () => (await adminFetch<{ total?: number }>('/api/admin/admin/ratings/pending?page=1&limit=1')).total ?? 0 },
  { key: 'catalog', label: 'مراجعة طبية للكتالوج', hint: 'تحاليل وأشعة وتمريض', href: '/admin/catalog-manager',
    count: async () => {
      const lists = await Promise.all([adminFetch<unknown>('/labs/admin/catalog'), adminFetch<unknown>('/radiology/admin/catalog'), adminFetch<unknown>('/nursing/admin/catalog')]);
      return lists.reduce<number>((sum, l) => sum + pendingReview(asList(l)), 0);
    } },
];

export default function ApprovalsPage() {
  const canFacility = useCan('facility.edit');
  const canCatalog = useCan('catalog.read');
  // the withdrawals row (GET /finance/payouts) asks for finance.read; it was never in the granted map, so it was hidden for every role
  const canFinance = useCan('finance.read');
  const canReviews = useCan('reviews.moderate');
  const allowed = useMemo(() => {
    const granted: Record<string, boolean> = { 'facility.edit': canFacility, 'catalog.read': canCatalog, 'finance.read': canFinance, 'reviews.moderate': canReviews };
    return ROWS.filter((row) => !row.permission || granted[row.permission]);
  }, [canFacility, canCatalog, canFinance, canReviews]);
  const [counts, setCounts] = useState<Record<string, Count | undefined>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);

  const settle = useCallback((row: Row, value: Count | undefined) => {
    setCounts((prev) => ({ ...prev, [row.key]: value ?? null }));
    setFailed((prev) => ({ ...prev, [row.key]: value === undefined }));
  }, []);
  const loadRow = useCallback((row: Row) => row.count().then((v) => settle(row, v), () => settle(row, undefined)), [settle]);

  const loadAll = useCallback(() => {
    setLoading(true);
    return Promise.all(allowed.map((row) => loadRow(row))).then(() => setLoading(false));
  }, [loadRow, allowed]);

  useEffect(() => {
    let live = true;
    Promise.all(allowed.map((row) => loadRow(row))).then(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [loadRow, allowed]);

  // B2B card state (FP-A-42): only roles with facility.edit see it — the same
  // permission the approve/reject endpoints require; without it nothing is called.
  const [b2b, setB2b] = useState<B2bRequest[] | null>(null);
  const [b2bFailed, setB2bFailed] = useState(false);
  const [b2bBusy, setB2bBusy] = useState<string | null>(null);
  const [b2bError, setB2bError] = useState('');
  const loadB2b = useCallback(() => {
    if (!canFacility) { setB2b([]); return Promise.resolve(); }
    return adminFetch<B2bRequest[]>('/api/admin/b2b/requests').then(
      (list) => { setB2b(Array.isArray(list) ? list : []); setB2bFailed(false); },
      () => { setB2b(null); setB2bFailed(true); },
    );
  }, [canFacility]);
  useEffect(() => { void loadB2b(); }, [loadB2b]);
  const decideB2b = useCallback(async (req: B2bRequest, action: 'approve' | 'reject') => {
    setB2bBusy(req.id); setB2bError('');
    try {
      await adminMutation(`/api/admin/b2b/requests/${encodeURIComponent(req.id)}/${action}`, 'POST', {});
      await loadB2b();
    } catch {
      setB2bError('تعذر تنفيذ القرار على طلب التوريد. حاول مرة أخرى.');
    } finally { setB2bBusy(null); }
  }, [loadB2b]);
  const b2bPending = (b2b || []).filter((r) => r.status === 'pending');

  const total = allowed.reduce((sum, row) => sum + (counts[row.key] || 0), 0);
  const sorted = [...allowed].sort((a, b) => (counts[b.key] || 0) - (counts[a.key] || 0));

  return (
    <>
      <Head><title>بانتظار موافقتي | نبض</title></Head>
      <section dir="rtl" className="space-y-5 p-4 md:p-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold md:text-3xl">بانتظار موافقتي</h1>
            <p className="mt-1 text-sm text-slate-500">{loading ? 'جارٍ العدّ…' : `${total.toLocaleString('ar-SA-u-ca-gregory')} عنصراً بانتظار قرار`}</p>
          </div>
          <button onClick={() => void loadAll()} disabled={loading} className="rounded-lg border bg-white px-4 py-2 text-sm font-bold disabled:opacity-50">تحديث</button>
        </header>

        <ul className="space-y-3">
          {sorted.map((row) => {
            const value = counts[row.key];
            return (
              <li key={row.key}>
                <div className="flex items-center justify-between gap-3 rounded-2xl border bg-white p-4 shadow-sm">
                  <Link href={row.href} className="block min-h-11 min-w-0 flex-1">
                    <p className="font-bold">{row.label}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{row.hint}</p>
                  </Link>
                  {failed[row.key] ? (
                    <button onClick={() => void loadRow(row)} className="shrink-0 rounded border border-rose-300 px-3 py-1 text-xs font-bold text-rose-700">تعذر التحميل — إعادة</button>
                  ) : (
                    <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold ${value ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'}`}>
                      {value === undefined ? '…' : (value ?? 0).toLocaleString('ar-SA-u-ca-gregory')}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        {canFacility ? (
          <section aria-label="طلبات توريد الصيدليات" className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold">طلبات توريد الصيدليات (B2B)</h2>
              <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold ${b2bPending.length ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'}`}>
                {b2b === null && !b2bFailed ? '…' : b2bPending.length.toLocaleString('ar-SA-u-ca-gregory')}
              </span>
            </div>
            {b2bError ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{b2bError}</p> : null}
            {b2bFailed ? (
              <div className="rounded-2xl border bg-white p-4 shadow-sm">
                <button onClick={() => void loadB2b()} className="rounded border border-rose-300 px-3 py-1 text-xs font-bold text-rose-700">تعذر التحميل — إعادة</button>
              </div>
            ) : b2b === null ? (
              <p className="rounded-2xl border bg-white p-4 text-sm text-slate-500 shadow-sm">جارٍ تحميل طلبات التوريد…</p>
            ) : b2bPending.length === 0 ? (
              <p className="rounded-2xl border bg-white p-4 text-sm text-slate-500 shadow-sm">لا توجد طلبات توريد بانتظار القرار.</p>
            ) : (
              <ul className="space-y-3">
                {b2bPending.map((req) => (
                  <li key={req.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-white p-4 shadow-sm">
                    <div className="min-w-0">
                      <p className="font-bold">{req.pharmacy}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {req.total_items} صنفاً · الإدخال: {B2B_INPUT_AR[req.input_method || 'manual'] || req.input_method || 'يدوي'}
                        {req.submitted ? ` · ${new Date(req.submitted).toLocaleString('ar-SA-u-ca-gregory')}` : ''}
                      </p>
                      {req.items?.length ? <p className="mt-0.5 text-xs text-slate-500">{req.items.slice(0, 3).map((i) => `${i.name} × ${i.qty} ${i.unit}`).join('، ')}{req.items.length > 3 ? '…' : ''}</p> : null}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <button disabled={b2bBusy === req.id} onClick={() => void decideB2b(req, 'approve')} className="rounded-lg bg-teal-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">اعتماد</button>
                      <button disabled={b2bBusy === req.id} onClick={() => void decideB2b(req, 'reject')} className="rounded-lg border border-rose-300 px-3 py-2 text-sm font-bold text-rose-700 disabled:opacity-50">رفض</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </section>
    </>
  );
}
