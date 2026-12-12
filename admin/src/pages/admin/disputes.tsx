import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import { adminFetch, adminMutation, apiErrorMessage, toQuery } from '@/lib/admin-client';
import { DataTable } from '@/components/DataTable';
import { useCan } from '@/components/AdminGuard';
import { marketCurrencyLabel } from '../../lib/market-switch';

type Dispute = { id: string; tracking_id?: string | null; patient: { id: string; name?: string | null; phone?: string | null }; category: string; booking_kind?: string | null; booking_id?: string | null; subject?: string; message?: string; status: string; priority?: string; refunded_so_far: number; created_at?: string; sla_due_at?: string; sla_breached?: boolean; sla_hours_left?: number | null };
type DisputeResponse = { data: Dispute[]; total: number; page: number; pages: number };
type Decision = 'refund_full' | 'refund_partial' | 'reject' | 'close_no_action';

export default function DisputesPage() {
  const [result, setResult] = useState<DisputeResponse>({ data: [], total: 0, page: 1, pages: 1 });
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [active, setActive] = useState<Dispute | null>(null);
  const [decision, setDecision] = useState<Decision>('reject');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [bookingKind, setBookingKind] = useState('');
  const [bookingId, setBookingId] = useState('');
  const canResolve = useCan('disputes.resolve');   // POST resolve needs DISPUTES_RESOLVE

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setResult(await adminFetch<DisputeResponse>(`/api/admin/admin/disputes${toQuery({ status: 'open', q: query, page, limit: 25 })}`)); }
    catch (cause) { setError(apiErrorMessage(cause, 'تعذر تحميل قائمة النزاعات.')); }
    finally { setLoading(false); }
  }, [page, query]);
  useEffect(() => { void load(); }, [load]);

  const financial = decision === 'refund_full' || decision === 'refund_partial';
  async function resolve() {
    if (!active) return;
    if (reason.trim().length < (financial ? 10 : 5)) { setError(financial ? 'سبب القرار المالي يجب أن يتكون من 10 أحرف على الأقل.' : 'سبب القرار يجب أن يتكون من 5 أحرف على الأقل.'); return; }
    if (financial && decision === 'refund_partial' && !(Number(amount) > 0)) { setError('أدخل مبلغ الاسترداد الجزئي.'); return; }
    // a refund is executed against one booking: the ticket's own, or the one the admin names here
    const kind = (active.booking_kind || bookingKind).trim();
    const bid = (active.booking_id || bookingId).trim();
    if (financial && (!kind || !bid)) { setError('حدّد الحجز المراد استرداده: نوع الحجز ومعرّفه.'); return; }
    if (!window.confirm(financial ? 'سيُسجّل القرار في سجل التدقيق وسيُنفَّذ استرداد حقيقي إلى وسيلة الدفع الأصلية للحجز. هل تريد المتابعة؟' : 'سيُسجّل القرار في سجل التدقيق. هل تريد المتابعة؟')) return;
    setSubmitting(true); setError('');
    try {
      await adminMutation(`/api/admin/admin/disputes/${active.id}/resolve`, 'POST', { decision, reason: reason.trim(), ...(financial ? { booking_kind: kind, booking_id: bid } : {}), ...(financial && Number(amount) > 0 ? { amount: Number(amount) } : {}) });
      setActive(null); setReason(''); setAmount(''); setBookingKind(''); setBookingId('');
      await load();
    } catch (cause) { setError(apiErrorMessage(cause, 'تعذر تنفيذ قرار النزاع.')); }
    finally { setSubmitting(false); }
  }

  return <><Head><title>النزاعات | نبض بلس</title></Head><section dir="rtl" className="p-6 md:p-8">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><h1 className="text-3xl font-bold">مركز حل النزاعات</h1><p className="mt-1 text-sm text-slate-500">قرارات محمية بالصلاحيات ومُدققة؛ لا تُنفذ أي عملية مالية دون سبب موثق.</p></div><div className="flex gap-2"><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} className="rounded-lg border px-3 py-2 text-sm" placeholder="بحث في العميل أو الموضوع"/><button onClick={() => void load()} className="nabd-btn-primary px-4 py-2 text-sm font-bold">تحديث</button></div></header>
    {error ? <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
    <div className="overflow-x-auto rounded-2xl border bg-white shadow-sm"><DataTable
  bare
  rows={result.data}
  getRowKey={(item) => item.id}
  loading={loading}
  loadingText="جارٍ تحميل النزاعات…"
  emptyText="لا توجد نزاعات مفتوحة مطابقة."
  columns={[
    { key: 'id', header: 'المعرّف', className: 'font-mono text-xs', render: (item) => item.tracking_id || item.id },
    { key: 'patient', header: 'المريض', render: (item) => <>{item.patient.name || item.patient.id}<p className="text-xs text-slate-500">{item.patient.phone || ''}</p></> },
    { key: 'subject', header: 'الموضوع', className: 'max-w-sm', render: (item) => <><p className="font-medium">{item.subject || '—'}</p><p className="truncate text-xs text-slate-500">{item.message || ''}</p></> },
    { key: 'category', header: 'التصنيف', render: (item) => item.category },
    { key: 'refunded', header: 'استرداد سابق', render: (item) => `${item.refunded_so_far.toLocaleString('ar-SA-u-ca-gregory')} ${marketCurrencyLabel()}` },
    { key: 'sla', header: 'مهلة SLA', render: (item) => (item.sla_breached ? <span className="rounded bg-red-100 px-2 py-1 text-xs font-bold text-red-700">متجاوز للمهلة</span> : <span className="text-xs text-slate-500">{item.sla_hours_left ?? '—'} س متبقية</span>) },
    { key: 'actions', header: 'الإجراء', actions: true, render: (item) => canResolve ? <button onClick={() => { setActive(item); setDecision('reject'); setReason(''); setAmount(''); setBookingKind(''); setBookingId(''); setError(''); }} className="nabd-btn-ink px-3 py-1.5 text-xs font-bold">مراجعة</button> : <span className="text-xs text-slate-400">—</span> },
  ]}
/></div>
    <div className="mt-4 flex justify-between text-sm"><span>الإجمالي: {result.total}</span><div className="flex gap-2"><button className="nabd-btn-secondary px-3 py-1 disabled:opacity-40" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>السابق</button><span>{result.page} / {result.pages || 1}</span><button className="nabd-btn-secondary px-3 py-1 disabled:opacity-40" disabled={page >= (result.pages || 1) || loading} onClick={() => setPage((value) => value + 1)}>التالي</button></div></div>
    {active ? <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"><div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"><h2 className="text-xl font-bold">قرار النزاع</h2><p className="mt-1 text-sm text-slate-500">{active.subject || active.id}</p><div className="mt-5 space-y-4"><label className="block text-sm font-medium">القرار<select value={decision} onChange={(event) => setDecision(event.target.value as Decision)} className="mt-1 w-full rounded-lg border p-2"><option value="reject">رفض الاعتراض</option><option value="close_no_action">إغلاق بلا إجراء مالي</option><option value="refund_full">استرداد حتى سقف النزاع إلى وسيلة الدفع الأصلية</option><option value="refund_partial">استرداد جزئي إلى وسيلة الدفع الأصلية</option></select></label>{financial ? <label className="block text-sm font-medium">{decision === 'refund_full' ? `المبلغ (${marketCurrencyLabel()}) — اختياري، الافتراضي سقف النزاع` : `المبلغ (${marketCurrencyLabel()})`}<input value={amount} onChange={(event) => setAmount(event.target.value)} type="number" min="0.01" step="0.01" className="mt-1 w-full rounded-lg border p-2" /></label> : null}{financial ? (active.booking_kind && active.booking_id ? <p className="rounded-lg bg-slate-50 p-2 text-xs text-slate-600">الحجز المرتبط بالتذكرة: <span dir="ltr" className="font-mono">{active.booking_kind} / {active.booking_id}</span></p> : <div className="grid grid-cols-2 gap-2"><label className="block text-sm font-medium">نوع الحجز<input value={bookingKind} onChange={(event) => setBookingKind(event.target.value)} dir="ltr" placeholder="consultation / lab / …" className="mt-1 w-full rounded-lg border p-2" /></label><label className="block text-sm font-medium">معرّف الحجز<input value={bookingId} onChange={(event) => setBookingId(event.target.value)} dir="ltr" className="mt-1 w-full rounded-lg border p-2" /></label></div>) : null}<label className="block text-sm font-medium">سبب القرار<textarea value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 min-h-24 w-full rounded-lg border p-2" required /></label><div className="flex justify-end gap-2"><button onClick={() => setActive(null)} className="nabd-btn-secondary px-4 py-2">إلغاء</button><button disabled={submitting} onClick={() => void resolve()} className="nabd-btn-primary px-4 py-2 font-bold disabled:opacity-50">{submitting ? 'جارٍ الحفظ…' : 'تأكيد القرار'}</button></div>{error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}</div></div></div> : null}
  </section></>;
}
