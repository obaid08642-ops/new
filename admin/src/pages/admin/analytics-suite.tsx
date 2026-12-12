import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { adminFetch, apiErrorMessage, toQuery } from '@/lib/admin-client';
import { DataTable } from '@/components/DataTable';
import { marketCurrencyLabel } from '../../lib/market-switch';

const today = new Date().toISOString().slice(0, 10);
const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
type Funnel = { channels: Array<{ channel: string; registered: number; verified: number; first_booking: number; repeat: number; conv_verified_pct: number | null; conv_first_pct: number | null; conv_repeat_pct: number | null }> };
type Cohorts = { cohorts: Array<{ cohort: string; size: number; d1: number; d7: number; d30: number; ltv_avg_payers: number; payers: number }> };
type League = Array<{ kind: string; provider_id: string; provider_name: string; total: number; cancelled: number; completed: number; gmv: number; cancel_rate_pct: number; completion_rate_pct: number; avg_rating: number | null; ratings_count: number }>;
type Search = { top_queries: Array<{ _id: string; count: number; domain?: string }>; zero_result_opportunities: Array<{ _id: string; count: number; domain?: string }> };
type Nps = { total: number; promoters: number; passives: number; detractors: number; nps: number | null; distribution: Record<string, number> };
type Anomalies = { window_days: number; cancellation_anomalies: Array<{ date: string; value: number; z: number; direction: string }>; payment_failure_anomalies: Array<{ date: string; value: number; z: number; direction: string }> };

export default function AnalyticsSuitePage() {
  const [from, setFrom] = useState(monthAgo); const [to, setTo] = useState(today); const [domain, setDomain] = useState('');
  const [funnel, setFunnel] = useState<Funnel | null>(null); const [cohorts, setCohorts] = useState<Cohorts | null>(null); const [league, setLeague] = useState<League>([]); const [search, setSearch] = useState<Search | null>(null); const [nps, setNps] = useState<Nps | null>(null); const [anomalies, setAnomalies] = useState<Anomalies | null>(null); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const load = useCallback(async () => { setLoading(true); setError(''); try { const suffix = toQuery({ from, to }); const [f, c, l, s, n, a] = await Promise.all([adminFetch<Funnel>(`/api/admin/admin/analytics-suite/funnels${suffix}`), adminFetch<Cohorts>(`/api/admin/admin/analytics-suite/cohorts${suffix}`), adminFetch<League>(`/api/admin/admin/analytics-suite/provider-league${toQuery({ from, to, domain })}`), adminFetch<Search>(`/api/admin/admin/analytics-suite/search${suffix}`), adminFetch<Nps>(`/api/admin/admin/analytics-suite/nps${suffix}`), adminFetch<Anomalies>('/api/admin/admin/analytics-suite/anomalies?days=45')]); setFunnel(f); setCohorts(c); setLeague(l); setSearch(s); setNps(n); setAnomalies(a); } catch (cause) { setError(apiErrorMessage(cause, 'تعذر تحميل التحليلات.')); } finally { setLoading(false); } }, [from, to, domain]);
  useEffect(() => { void load(); }, [load]);
  return <><Head><title>التحليلات | نبض بلس</title></Head><section dir="rtl" className="space-y-6 p-6 md:p-8"><header><h1 className="text-3xl font-bold">حزمة التحليلات</h1><p className="mt-1 text-sm text-slate-500">كل مؤشرات التحويل والاحتفاظ والجودة مبنية من تجميعات Mongo في backend.</p></header><div className="grid gap-3 rounded-2xl border bg-white p-4 shadow-sm md:grid-cols-4"><label className="text-xs text-slate-500">من<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="mt-1 w-full rounded-lg border p-2 text-sm"/></label><label className="text-xs text-slate-500">إلى<input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} className="mt-1 w-full rounded-lg border p-2 text-sm"/></label><label className="text-xs text-slate-500">عمودي المزود<select value={domain} onChange={(e) => setDomain(e.target.value)} className="mt-1 w-full rounded-lg border p-2 text-sm"><option value="">الكل</option><option value="pharmacy">الصيدلية</option><option value="lab">المختبر</option><option value="radiology">الأشعة</option><option value="nursing">التمريض</option><option value="consultation">الاستشارات</option></select></label><button onClick={() => void load()} className="nabd-btn-primary self-end px-4 py-2 text-sm font-bold">تحديث</button></div>{error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}{loading ? <p className="rounded-2xl border bg-white p-10 text-center text-slate-500">جارٍ إنشاء التجميعات…</p> : <><article className="rounded-2xl border bg-white p-6 shadow-sm"><h2 className="text-xl font-bold">مسارات التحويل بحسب القناة</h2><div className="mt-4 h-80"><ResponsiveContainer width="100%" height="100%"><BarChart data={funnel?.channels || []}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="channel"/><YAxis/><Tooltip/><Legend/><Bar dataKey="registered" fill="#0f766e"/><Bar dataKey="verified" fill="#0284c7"/><Bar dataKey="first_booking" fill="#7c3aed"/><Bar dataKey="repeat" fill="#d97706"/></BarChart></ResponsiveContainer></div><div className="mt-4 overflow-x-auto"><DataTable
  bare
  dense
  rows={funnel?.channels ?? []}
  getRowKey={(row) => row.channel}
  columns={[
    { key: 'channel', header: 'القناة', render: (row) => row.channel },
    { key: 'registered', header: 'مسجلون', render: (row) => row.registered },
    { key: 'verified', header: 'متحققون', render: (row) => row.verified },
    { key: 'first', header: 'أول طلب', render: (row) => row.first_booking },
    { key: 'repeat', header: 'تكرار', render: (row) => row.repeat },
    { key: 'conv', header: 'تحويل أول طلب', render: (row) => `${row.conv_first_pct ?? '—'}%` },
  ]}
/></div></article><article className="rounded-2xl border bg-white p-6 shadow-sm"><h2 className="text-xl font-bold">احتفاظ cohorts وLTV</h2><div className="mt-4 overflow-x-auto"><DataTable
  bare
  dense
  rows={cohorts?.cohorts ?? []}
  getRowKey={(row) => row.cohort}
  columns={[
    { key: 'cohort', header: 'cohort', render: (row) => row.cohort },
    { key: 'size', header: 'الحجم', render: (row) => row.size },
    { key: 'd1', header: 'D1', render: (row) => `${row.d1}%` },
    { key: 'd7', header: 'D7', render: (row) => `${row.d7}%` },
    { key: 'd30', header: 'D30', render: (row) => `${row.d30}%` },
    { key: 'ltv', header: 'LTV للدافعين', render: (row) => `${row.ltv_avg_payers} ${marketCurrencyLabel()}` },
  ]}
/></div></article><article className="rounded-2xl border bg-white p-6 shadow-sm"><h2 className="text-xl font-bold">دوري المزودين</h2><div className="mt-4 overflow-x-auto"><DataTable
  bare
  dense
  rows={league}
  getRowKey={(row) => `${row.kind}:${row.provider_id}`}
  columns={[
    { key: 'provider', header: 'المزوّد', render: (row) => row.provider_name },
    { key: 'kind', header: 'العمودي', render: (row) => row.kind },
    { key: 'gmv', header: 'GMV', render: (row) => `${row.gmv} ${marketCurrencyLabel()}` },
    { key: 'done', header: 'الإكمال', render: (row) => `${row.completion_rate_pct}%` },
    { key: 'cancel', header: 'الإلغاء', render: (row) => `${row.cancel_rate_pct}%` },
    { key: 'rating', header: 'التقييم', render: (row) => `${row.avg_rating ?? '—'} (${row.ratings_count})` },
  ]}
/></div></article><div className="grid gap-6 lg:grid-cols-2"><article className="rounded-2xl border bg-white p-6 shadow-sm"><h2 className="text-xl font-bold">فرص الكتالوج من البحث</h2><div className="mt-4 grid gap-4 md:grid-cols-2"><div><h3 className="font-medium">أكثر عمليات البحث</h3><ul className="mt-2 space-y-2 text-sm">{search?.top_queries.map((item, index) => <li key={`${item._id}:${index}`} className="flex justify-between border-b pb-1"><span>{item._id || '—'}</span><strong>{item.count}</strong></li>)}</ul></div><div><h3 className="font-medium">نتائج صفرية</h3><ul className="mt-2 space-y-2 text-sm">{search?.zero_result_opportunities.map((item, index) => <li key={`${item._id}:${index}`} className="flex justify-between border-b pb-1"><span>{item._id || '—'}</span><strong>{item.count}</strong></li>)}</ul></div></div></article><article className="rounded-2xl border bg-white p-6 shadow-sm"><h2 className="text-xl font-bold">NPS والتنبيهات</h2><p className="mt-3 text-3xl font-bold text-teal-700">{nps?.nps ?? '—'}</p><p className="text-sm text-slate-500">NPS من {nps?.total ?? 0} تقييم</p><div className="mt-4 grid grid-cols-3 gap-2 text-center text-sm"><div className="rounded bg-teal-50 p-2">مروجون<strong className="block">{nps?.promoters ?? 0}</strong></div><div className="rounded bg-slate-50 p-2">محايدون<strong className="block">{nps?.passives ?? 0}</strong></div><div className="rounded bg-rose-50 p-2">منتقدون<strong className="block">{nps?.detractors ?? 0}</strong></div></div><h3 className="mt-5 font-medium">تنبيهات z-score ({anomalies?.window_days} يوماً)</h3><ul className="mt-2 space-y-2 text-sm">{[...(anomalies?.cancellation_anomalies || []).map((r) => ({ ...r, type: 'إلغاء' })), ...(anomalies?.payment_failure_anomalies || []).map((r) => ({ ...r, type: 'فشل دفع' }))].map((item, index) => <li key={`${item.type}:${item.date}:${index}`} className="rounded bg-amber-50 p-2">{item.type} · {item.date} · {item.value} · z={item.z}</li>)}</ul></article></div></>}</section></>;
}
