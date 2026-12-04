import { useState, useEffect } from 'react';
import { apiFetch } from '../../utils/api';
import { dateLocale } from '../../utils/dates';
import { DataTable, type LooseRow } from '@/components/DataTable';
import { useCan } from '@/components/AdminGuard';
import { ConfirmDialog } from '@/components/ConfirmDialog';

const TABS = [
  { key: 'pending', label: 'قيد الانتظار' },
  { key: 'approved', label: 'معتمدة' },
  { key: 'rejected', label: 'مرفوضة' },
  { key: 'all', label: 'الكل' },
];

export default function ShortageReportsPage() {
  // Approve/reject and clearing the badge need catalog.shortage.decide; catalog.read alone only reads the queue.
  const canDecide = useCan('catalog.shortage.decide');
  const [tab, setTab] = useState('pending');
  const [reports, setReports] = useState<any[]>([]);
  const [counts, setCounts] = useState<any>({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);
  // §6.1: the rejection reason is asked in the shared confirm dialog, not window.prompt.
  const [pendingReject, setPendingReject] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const r = await apiFetch(`/medicines/admin/shortage-reports?status=${tab}&page=${page}&limit=20`);
      setReports(r?.data || []);
      setTotal(r?.total || 0);
      setCounts(r?.counts || {});
    } catch {
      setReports([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [tab, page]);

  const act = async (reportId: string, action: 'approve' | 'reject') => {
    if (action === 'reject') { setReason(''); setPendingReject(reportId); return; }
    setActing(reportId);
    try {
      await apiFetch(`/medicines/admin/shortage-reports/${reportId}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ reason: '' }),
      });
      load();
    } catch (e: any) {
      alert('فشل الإجراء: ' + (e?.message || ''));
    } finally {
      setActing(null);
    }
  };

  const submitReject = async () => {
    if (!pendingReject) return;
    const reportId = pendingReject;
    setActing(reportId);
    try {
      await apiFetch(`/medicines/admin/shortage-reports/${reportId}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      setPendingReject(null);
      load();
    } catch (e: any) {
      alert('فشل الإجراء: ' + (e?.message || ''));
    } finally {
      setActing(null);
    }
  };

  const clearBadge = async (medicineId: string) => {
    if (!confirm('إزالة شارة "قد يكون غير متوفر" عن هذا الصنف؟')) return;
    await apiFetch(`/medicines/admin/catalog/${medicineId}/clear-shortage-badge`, { method: 'POST' }).catch(() => alert('فشل'));
    load();
  };

  const badge = (s: string) => {
    const map: any = { pending: 'bg-yellow-100 text-yellow-800', approved: 'bg-green-100 text-green-800', rejected: 'bg-red-100 text-red-800', superseded: 'bg-gray-100 text-gray-600' };
    const labels: any = { pending: 'قيد الانتظار', approved: 'معتمد', rejected: 'مرفوض', superseded: 'تم تجاوزه' };
    return <span className={`px-2 py-1 text-xs font-bold rounded-full ${map[s] || 'bg-gray-100'}`}>{labels[s] || s}</span>;
  };

  return (
    <div className="p-8" dir="rtl">
      <h1 className="text-2xl font-bold mb-2">بلاغات نقص الأدوية</h1>
      <p className="text-sm text-gray-500 mb-6">
        سير العمل: بلاغ المزود ← اعتمادك ← تظهر شارة "قد يكون غير متوفر" على المنتج (يبقى قابلاً للشراء مع تحذير).
      </p>

      {/* Tabs with counts */}
      <div className="flex gap-2 mb-6">
        {TABS.map(t => (
          <button
            key={t.key}
            onClick={() => { setTab(t.key); setPage(1); }}
            className={`px-4 py-2 rounded-lg font-bold text-sm ${tab === t.key ? 'bg-blue-600 text-white' : 'bg-white border text-gray-700'}`}
          >
            {t.label} {t.key !== 'all' && counts[t.key] != null ? `(${counts[t.key]})` : ''}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-lg shadow border">
        {loading ? (
          <div className="p-8 text-center text-gray-500">جاري التحميل...</div>
        ) : reports.length === 0 ? (
          <div className="p-8 text-center text-gray-400">لا توجد بلاغات {tab === 'pending' ? 'قيد الانتظار' : ''}</div>
        ) : (
          <DataTable
            bare
            dense
            rows={reports}
            getRowKey={(r: LooseRow) => String(r.id)}
            rowClassName={() => 'hover:bg-gray-50'}
            columns={[
              { key: 'item', header: 'الصنف', render: (r: LooseRow) => (
                <>
                  <div className="font-bold">{r.medicine_name || r.product_name || '—'}</div>
                  <div className="text-xs text-gray-400" dir="ltr">{r.medicine_id || ''}</div>
                </>
              ) },
              { key: 'reporter', header: 'المبلِّغ', className: 'text-xs', render: (r: LooseRow) => (
                <>
                  <div>{r.reporter_role || 'pharmacy'}</div>
                  <div className="text-gray-400" dir="ltr">{r.reporter_id || r.pharmacy_id || ''}</div>
                </>
              ) },
              { key: 'note', header: 'ملاحظة', className: 'text-xs max-w-[200px] truncate', render: (r: LooseRow) => r.note || '—' },
              { key: 'date', header: 'التاريخ', className: 'text-xs', render: (r: LooseRow) => (r.createdAt ? new Date(r.createdAt).toLocaleString(dateLocale()) : '—') },
              { key: 'status', header: 'الحالة', render: (r: LooseRow) => badge(r.status) },
              { key: 'actions', header: 'إجراءات', actions: true, render: (r: LooseRow) => (
                <div className="flex gap-2 flex-wrap">
                  {canDecide && r.status === 'pending' && (
                    <>
                      <button
                        onClick={() => act(r.id, 'approve')}
                        disabled={acting === r.id}
                        className="bg-green-600 text-white px-3 py-1 rounded text-xs hover:bg-green-700 disabled:opacity-50"
                      >
                        اعتماد (إظهار الشارة)
                      </button>
                      <button
                        onClick={() => act(r.id, 'reject')}
                        disabled={acting === r.id}
                        className="bg-red-100 text-red-700 px-3 py-1 rounded text-xs hover:bg-red-200 disabled:opacity-50"
                      >
                        رفض
                      </button>
                    </>
                  )}
                  {canDecide && r.status === 'approved' && r.medicine_id && (
                    <button
                      onClick={() => clearBadge(r.medicine_id)}
                      className="bg-amber-100 text-amber-800 px-3 py-1 rounded text-xs hover:bg-amber-200"
                    >
                      إزالة الشارة (توفر المخزون)
                    </button>
                  )}
                </div>
              ) },
            ]}
          />
        )}
        {total > 20 && (
          <div className="p-3 border-t flex justify-center gap-2">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} className="px-3 py-1 border rounded">السابق</button>
            <span className="px-2 py-1 text-sm">{page}</span>
            <button onClick={() => setPage(p => p + 1)} className="px-3 py-1 border rounded">التالي</button>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={pendingReject !== null}
        title="سبب رفض بلاغ النقص"
        confirmLabel="رفض"
        busy={acting !== null}
        onConfirm={() => void submitReject()}
        onCancel={() => setPendingReject(null)}
      >
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} className="w-full rounded-lg border p-2" aria-label="سبب رفض بلاغ النقص" placeholder="سبب الرفض (اختياري)" />
      </ConfirmDialog>
    </div>
  );
}
