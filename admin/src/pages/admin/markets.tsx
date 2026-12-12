import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import { adminFetch, apiErrorMessage } from '@/lib/admin-client';
import { DataTable } from '@/components/DataTable';
import { marketStatusLabel, parseAdminMarkets, SERVED_MARKET_STATUSES, type AdminMarket } from '@/utils/markets';

/**
 * Markets console (M-06b, audit E-2/F-9): every market in the store with the config in
 * force, read from GET /admin/markets (M-06a) behind the markets.read permission.
 * Read-only on purpose — publishing a config and activating a market stay with the
 * seed/ops path until their own decisions land; this page exists so an admin can SEE
 * the markets, including drafts the client-hint path does not serve yet.
 * The note below states the switcher's real reach (the shell's market picker): the
 * report layer follows it; operational lists do not yet — the page must not imply a
 * market-filtered admin that does not exist.
 */
export default function MarketsPage() {
  const [rows, setRows] = useState<AdminMarket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setRows(parseAdminMarkets(await adminFetch<unknown>('/api/admin/admin/markets')));
    } catch (cause) {
      setError(apiErrorMessage(cause, 'تعذر تحميل الأسواق.'));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <Head><title>الأسواق وإعداداتها | نبض بلس</title></Head>
      <section dir="rtl" className="space-y-6 p-6 md:p-8">
        <header>
          <h1 className="text-3xl font-bold">الأسواق وإعداداتها</h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--nabd-color-text-secondary)' }}>
            كل سوق مسجل في المنصة مع إعداداته السارية. صفحة عرض فقط: نشر إصدار جديد من الإعدادات وتفعيل سوق جديد يبقيان عبر مسار التشغيل حتى يصدر قرار التحرير من لوحة التحكم.
          </p>
        </header>
        <p className="rounded-lg p-3 text-sm" style={{ background: 'var(--nabd-color-status-info-bg)', color: 'var(--nabd-color-status-info-fg)' }}>
          مفتاح السوق في القائمة الجانبية يبدّل سوق العرض لطبقة التقارير: التقارير التشغيلية والتحليلات والمالية تُقرأ بسوق الطلب المحدد. قوائم التشغيل (إدارة المستخدمين والمزودين والطلبات) لا تتبع المفتاح بعد، وتُدار كلٌّ منها في شاشتها كما هي اليوم.
        </p>
        {error ? <p role="alert" className="rounded-lg p-3" style={{ background: 'var(--nabd-color-status-danger-bg)', color: 'var(--nabd-color-status-danger-fg)' }}>{error}</p> : null}
        <DataTable
          loading={loading}
          rows={rows}
          getRowKey={(row) => row.id}
          emptyText="لا توجد أسواق مسجلة."
          columns={[
            { key: 'market', header: 'السوق', render: (row) => <strong>{row.country} <span dir="ltr" className="font-mono text-xs">({row.id})</span></strong> },
            { key: 'status', header: 'الحالة', render: (row) => (SERVED_MARKET_STATUSES.has(row.status) ? marketStatusLabel(row.status) : `${marketStatusLabel(row.status)} — لا يُخدَم بعد`) },
            { key: 'currency', header: 'العملة', render: (row) => (row.currencyCode ? `${row.currencyCode} (${row.currencyExponent ?? '—'} خانات عشرية)` : '—') },
            { key: 'timezone', header: 'المنطقة الزمنية', render: (row) => (row.timezone ? <span dir="ltr" className="font-mono text-xs">{row.timezone}</span> : '—') },
            { key: 'locales', header: 'اللغات', render: (row) => (row.enabledLocales.length ? row.enabledLocales.join('، ') : '—') },
            { key: 'ambulance', header: 'رقم طوارئ الإسعاف', render: (row) => row.ambulance ?? '—' },
            { key: 'operator', header: 'المشغّل', render: (row) => row.operatedBy ?? row.operatorId ?? '—' },
            { key: 'version', header: 'إصدار الإعدادات', render: (row) => (row.configVersion === null ? 'لا إعدادات سارية بعد' : `v${row.configVersion}`) },
          ]}
        />
      </section>
    </>
  );
}
