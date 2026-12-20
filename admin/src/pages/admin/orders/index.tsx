import { useRouter } from 'next/router';
import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { adminFetch, apiErrorMessage, toQuery } from '@/lib/admin-client';
import { DataTable } from '@/components/DataTable';
import { marketCurrencyLabel, getMarketCurrencyCode } from '../../../lib/market-switch';

type Order = { id: string; kind: string; status: string; patient?: { id?: string; name?: string; phone?: string }; provider?: { id?: string; name?: string }; amount?: number; currency?: string; created_at?: string; sla_due_at?: string; is_delayed?: boolean };
type OrdersResponse = { data: Order[]; total: number; page: number; pages: number };
const kinds = ['', 'pharmacy', 'lab', 'radiology', 'nursing', 'consultation'];
// Issue 1236: the orders the Today screen counts (backend `problem` filter), all of them and paginated.
const problems: Array<[string, string]> = [['', 'كل الطلبات'], ['stuck', 'عالقة'], ['sla_breach', 'تجاوزت مهلة الخدمة'], ['failed_payment', 'دفع فاشل'], ['refund_pending', 'استرداد معلّق']];
const kindLabels: Record<string, string> = { '': 'كل الأنواع', pharmacy: 'صيدلية', lab: 'مختبر', radiology: 'أشعة', nursing: 'تمريض', consultation: 'استشارات (عيادة/فيديو/منزلي)' };

function delayText(order: Order): string {
  if (!order.created_at) return '—';
  const mins = Math.floor((Date.now() - new Date(order.created_at).getTime()) / 60000);
  const terminal = ['completed', 'done', 'delivered', 'cancelled', 'rejected', 'closed'].includes((order.status || '').toLowerCase());
  if (terminal) return 'مغلق';
  if (order.is_delayed || mins > 30) return `متأخر ${mins} د`;
  return `منذ ${mins} د`;
}

export default function OrdersConsolePage() {
  const [result, setResult] = useState<OrdersResponse>({ data: [], total: 0, page: 1, pages: 1 });
  const router = useRouter();
  const [filters, setFilters] = useState({ kind: '', status: '', q: '', from: '', to: '', sort: 'newest', problem: '' });
  useEffect(() => {
    const p = router.isReady ? String(router.query.problem || '') : '';
    if (p && problems.some(([value]) => value === p)) setFilters((current) => ({ ...current, problem: p }));
  }, [router.isReady, router.query.problem]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setResult(await adminFetch<OrdersResponse>(`/api/admin/admin/orders${toQuery({ ...filters, page, limit: 25 })}`)); }
    catch (cause) { setError(apiErrorMessage(cause, 'تعذر تحميل الطلبات.')); }
    finally { setLoading(false); }
  }, [filters, page]);
  useEffect(() => { void load(); }, [load]);

  function update(name: keyof typeof filters, value: string) { setFilters((current) => ({ ...current, [name]: value })); setPage(1); }
  // Same filters as the table, the problem filter included; the export route lives under the admin BFF prefix like the list.
  function exportUrl() { return `/api/admin/admin/orders/export${toQuery(filters)}`; }

  return <><Head><title>دورة الطلبات | نبض بلس</title></Head><section dir="rtl" className="p-6 md:p-8">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><h1 className="text-3xl font-bold">دورة الطلبات الموحدة</h1><p className="mt-1 text-sm text-slate-500">بحث وفرز وتصفية من الخادم لجميع أنواع الطلبات دون كشف حالات مصطنعة.</p></div><a href={exportUrl()} className="nabd-btn-outline px-4 py-2 text-sm font-bold">تصدير CSV</a></header>
    <div className="mb-5 grid gap-3 rounded-2xl border bg-white p-4 shadow-sm md:grid-cols-3 lg:grid-cols-7"><input value={filters.q} onChange={(e) => update('q', e.target.value)} className="rounded-lg border px-3 py-2 text-sm" placeholder="بحث بالمعرّف أو العميل"/><select value={filters.kind} onChange={(e) => update('kind', e.target.value)} className="rounded-lg border px-3 py-2 text-sm">{kinds.map((kind) => <option key={kind} value={kind}>{kindLabels[kind]}</option>)}</select><input value={filters.status} onChange={(e) => update('status', e.target.value)} className="rounded-lg border px-3 py-2 text-sm" placeholder="الحالة"/><label className="text-xs text-slate-500">من<input type="date" value={filters.from} onChange={(e) => update('from', e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"/></label><label className="text-xs text-slate-500">إلى<input type="date" value={filters.to} onChange={(e) => update('to', e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"/></label><select aria-label="مشكلة" value={filters.problem} onChange={(e) => update('problem', e.target.value)} className="rounded-lg border px-3 py-2 text-sm">{problems.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><select value={filters.sort} onChange={(e) => update('sort', e.target.value)} className="rounded-lg border px-3 py-2 text-sm"><option value="newest">الأحدث أولاً</option><option value="oldest">الأقدم أولاً</option><option value="amount_asc">القيمة تصاعدياً</option><option value="amount_desc">القيمة تنازلياً</option></select></div>
    {error ? <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
    <div className="overflow-x-auto rounded-2xl border bg-white shadow-sm"><DataTable
  bare
  rows={result.data}
  getRowKey={(order) => `${order.kind}:${order.id}`}
  loading={loading}
  loadingText="جارٍ تحميل الطلبات…"
  emptyText="لا توجد طلبات مطابقة للفلاتر الحالية."
  columns={[
    { key: 'id', header: 'الطلب', className: 'font-mono text-xs', render: (order) => (
      <>{order.id}<p className="mt-1 text-slate-500">{order.created_at ? new Date(order.created_at).toLocaleString('ar-SA-u-ca-gregory') : '—'}</p></>
    ) },
    { key: 'kind', header: 'النوع والحالة', render: (order) => (
      <>
        <p className="font-bold">{kindLabels[order.kind] || order.kind}</p>
        <p className="text-xs text-slate-500">{order.status}</p>
        <p className={`mt-1 text-xs font-bold ${delayText(order).startsWith('متأخر') ? 'text-rose-600' : 'text-slate-400'}`}>{delayText(order)}</p>
      </>
    ) },
    { key: 'patient', header: 'المريض', render: (order) => <>{order.patient?.name || order.patient?.id || '—'}<p className="text-xs text-slate-500">{order.patient?.phone || ''}</p></> },
    { key: 'provider', header: 'المزوّد', render: (order) => order.provider?.name || order.provider?.id || '—' },
    { key: 'amount', header: 'المبلغ', className: 'font-bold', render: (order) => (typeof order.amount === 'number' ? `${order.amount.toLocaleString('ar-SA-u-ca-gregory')} ${marketCurrencyLabel(order.currency || getMarketCurrencyCode())}` : '—') },
    { key: 'sla', header: 'SLA', className: 'text-xs', render: (order) => (order.sla_due_at ? new Date(order.sla_due_at).toLocaleString('ar-SA-u-ca-gregory') : '—') },
    { key: 'actions', header: 'إجراء', actions: true, render: (order) => (
      <Link href={`/admin/orders/${encodeURIComponent(order.kind)}/${encodeURIComponent(order.id)}`} className="nabd-btn-ink px-3 py-1.5 text-xs font-bold">فتح التفاصيل</Link>
    ) },
  ]}
/></div>
    <footer className="mt-4 flex justify-between text-sm"><span>الإجمالي: {result.total}</span><div className="flex gap-2"><button className="nabd-btn-secondary px-3 py-1 disabled:opacity-40" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>السابق</button><span>{result.page} / {result.pages || 1}</span><button className="nabd-btn-secondary px-3 py-1 disabled:opacity-40" disabled={page >= (result.pages || 1) || loading} onClick={() => setPage((value) => value + 1)}>التالي</button></div></footer>
  </section></>;
}
