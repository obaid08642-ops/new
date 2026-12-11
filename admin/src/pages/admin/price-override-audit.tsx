import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import { DataTable } from '@/components/DataTable';
import { adminFetch, apiErrorMessage, toQuery } from '@/lib/admin-client';

import { toAuditPage, type OverridesResponse, type PriceAuditResponse } from '@/lib/price-override';
import { marketCurrencyLabel } from '../../lib/market-switch';

export default function PriceOverrideAuditPage() {
  const [data, setData] = useState<PriceAuditResponse | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // The real override log: every price a pharmacy set on an offer line against the catalogue price (search = exact SKU).
      const res = await adminFetch<OverridesResponse>(
        `/api/admin/admin/pharmacy/price-overrides${toQuery({ page, limit: 25, sku: search.trim() || undefined })}`,
      );
      setData(toAuditPage(res));
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تحميل سجل تدقيق أسعار الصيدليات.'));
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <>
      <Head>
        <title>تدقيق أسعار الصيدليات | نبض بلس</title>
      </Head>
      <section dir="rtl" className="p-6 md:p-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-slate-900">سجل تدقيق أسعار الأدوية (Price Override Audit)</h1>
            <p className="mt-1 text-sm text-slate-500">
              مراقبة التزام الصيدليات بالسعر الرسمي المحدد من الهيئة العامة للغذاء والدواء (SFDA) ورصد أي تعديلات سعرية.
            </p>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              className="rounded-lg border px-3 py-2 text-sm"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="بحث برمز الدواء (SKU)…"
            />
            <button
              onClick={() => void loadData()}
              className="nabd-btn-primary px-4 py-2 text-sm font-bold"
            >
              تحديث
            </button>
          </div>
        </div>

        {error ? <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}

        {/* Stats Header */}
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">إجمالي التعديلات السعرية</p>
            <h2 className="mt-2 text-3xl font-bold text-slate-900">
              {data?.summary?.total_overrides ?? (loading ? '…' : 0)}
            </h2>
            <p className="mt-1 text-xs text-slate-500">سجل مشفّر وموثق رقابياً</p>
          </div>
          <div className="rounded-2xl border bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">معدل الفارق السعري</p>
            <h2 className="mt-2 text-3xl font-bold text-teal-600">
              {data?.summary?.avg_variance_pct ? `${data.summary.avg_variance_pct.toFixed(1)}%` : '0.0%'}
            </h2>
            <p className="mt-1 text-xs text-slate-500">متوسط الصفحة الحالية</p>
          </div>
          <div className="rounded-2xl border bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">التنبيهات السعرية المرتفعة</p>
            <h2 className="mt-2 text-3xl font-bold text-amber-600">
              {data?.summary?.flagged_overpriced ?? 0}
            </h2>
            <p className="mt-1 text-xs text-amber-600">في الصفحة الحالية: أعلى من سعر الكتالوج</p>
          </div>
        </div>

        {/* Audit Table */}
        <DataTable
          rows={data?.data ?? []}
          getRowKey={(row) => row.id}
          loading={loading}
          loadingText="جارٍ تحميل سجل التدقيق السعري…"
          emptyText="لا توجد سجلات تعديل أسعار مطابقة."
          columns={[
            { key: 'time', header: 'الوقت', className: 'text-xs text-slate-500', render: (row) => (row.created_at ? new Date(row.created_at).toLocaleString('ar-SA-u-ca-gregory') : '—') },
            { key: 'pharmacy', header: 'الصيدلية', className: 'font-medium text-slate-900', render: (row) => row.pharmacy_id },
            { key: 'medicine', header: 'الدواء (SKU)', render: (row) => (
              <>
                <div>{row.medicine_name || row.medicine_sku}</div>
                <div className="text-xs text-slate-400">{row.medicine_sku}</div>
              </>
            ) },
            { key: 'official', header: 'سعر الكتالوج', className: 'font-semibold text-slate-700', render: (row) => `${row.official_sfda_price.toFixed(2)} ${marketCurrencyLabel()}` },
            { key: 'override', header: 'السعر المعدل', className: 'font-semibold text-slate-900', render: (row) => `${row.override_price.toFixed(2)} ${marketCurrencyLabel()}` },
            { key: 'diff', header: 'نسبة الفرق', render: (row) => (
              <span
                className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                  row.difference_pct > 0
                    ? 'bg-rose-50 text-rose-700 border border-rose-200'
                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                }`}
              >
                {row.difference_pct > 0 ? `+${row.difference_pct}%` : `${row.difference_pct}%`}
              </span>
            ) },
            { key: 'reason', header: 'المبرر / المنفّذ', className: 'text-xs text-slate-600', render: (row) => (
              <>
                <div>{row.reason || '—'}</div>
                <div className="text-slate-400 mt-0.5">{row.updated_by || '—'}</div>
              </>
            ) },
          ]}
        />

        {/* Pagination */}
        <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
          <span>إجمالي التعديلات المسجلة: {data?.total || 0}</span>
          <div className="flex gap-2">
            <button
              disabled={page <= 1 || loading}
              onClick={() => setPage((v) => v - 1)}
              className="nabd-btn-secondary px-3 py-1 disabled:opacity-40"
            >
              السابق
            </button>
            <span className="px-2 py-1">
              {data?.page || 1} / {data?.pages || 1}
            </span>
            <button
              disabled={page >= (data?.pages || 1) || loading}
              onClick={() => setPage((v) => v + 1)}
              className="nabd-btn-secondary px-3 py-1 disabled:opacity-40"
            >
              التالي
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
