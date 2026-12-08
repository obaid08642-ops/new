import React, { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import { DataTable } from '@/components/DataTable';
import { apiFetch } from '../../utils/api';
import { useCan } from '@/components/AdminGuard';

type Loc = { code: string; name_ar: string; name_en: string; type: string; parent_code?: string | null; is_active?: boolean };

// The backend answers with machine codes; the page says what to do.
const ERROR_AR: Record<string, string> = {
  has_active_children: 'لا يمكن تعطيله وتحته مواقع نشطة. عطّل المواقع التابعة له أولاً.',
  code_exists: 'هذا الكود مستخدم لموقع آخر.',
  parent_not_found: 'الموقع الأب غير موجود.',
  invalid_type: 'نوع الموقع غير صالح.',
  code_name_type_required: 'الكود والاسمان والنوع مطلوبة.',
  location_not_found: 'الموقع غير موجود.',
};
const errorText = (e: unknown, fallback: string) => { const m = e instanceof Error ? e.message : ''; return ERROR_AR[m] || fallback; };

export default function LocationsAdminPage() {
  // POST / DELETE /admin/locations need settings.edit (the route needs it too, AdminGuard ROUTE_PERMISSIONS)
  const canEdit = useCan('settings.edit');
  const [rows, setRows] = useState<Loc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [type, setType] = useState('city');
  const [q, setQ] = useState('');
  const [form, setForm] = useState({ code: '', name_ar: '', name_en: '', type: 'city', parent_code: '' });

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const qs = new URLSearchParams({ type, include_inactive: '1', ...(q ? { q } : {}) }).toString();
      const r: any = await apiFetch(`/api/admin/admin/locations?${qs}`);
      setRows(Array.isArray(r) ? r : []);
    } catch (e: any) { setError(errorText(e, 'تعذر تحميل المواقع')); }
    finally { setLoading(false); }
  }, [type, q]);
  useEffect(() => { void load(); }, [load]);

  const create = async () => {
    if (!form.code.trim() || !form.name_ar.trim() || !form.name_en.trim()) { setError('الكود والاسمان مطلوبة'); return; }
    setBusy('create'); setError('');
    try {
      await apiFetch('/api/admin/admin/locations', { method: 'POST', body: JSON.stringify({ ...form, code: form.code.trim(), parent_code: form.parent_code.trim() || undefined }) });
      setForm({ code: '', name_ar: '', name_en: '', type: form.type, parent_code: '' });
      await load();
    } catch (e: any) { setError(errorText(e, 'فشل الإضافة')); }
    finally { setBusy(''); }
  };

  const deactivate = async (code: string) => {
    if (!confirm(`تعطيل ${code}؟ سيختفي من كل القوائم.`)) return;
    setBusy(code); setError('');
    try { await apiFetch(`/api/admin/admin/locations/${encodeURIComponent(code)}`, { method: 'DELETE' }); await load(); }
    catch (e: any) { setError(errorText(e, 'فشل التعطيل')); }
    finally { setBusy(''); }
  };

  // A4-ADM-4: the backend has always supported edit (PUT :code), reactivation
  // (PUT with is_active) and bulk import (POST import) — the page only exposed
  // create + deactivate, so a deactivated location could never come back and a
  // name typo could never be fixed from the console.
  const [editing, setEditing] = useState<Loc | null>(null);
  const [editForm, setEditForm] = useState({ name_ar: '', name_en: '', aliases: '' });
  const startEdit = (r: Loc) => {
    setEditing(r);
    setEditForm({ name_ar: r.name_ar || '', name_en: r.name_en || '', aliases: ((r as any).aliases || []).join('، ') });
    setError('');
  };
  const saveEdit = async () => {
    if (!editing) return;
    if (!editForm.name_ar.trim() || !editForm.name_en.trim()) { setError('الاسمان مطلوبان'); return; }
    setBusy('edit'); setError('');
    try {
      await apiFetch(`/api/admin/admin/locations/${encodeURIComponent(editing.code)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name_ar: editForm.name_ar.trim(),
          name_en: editForm.name_en.trim(),
          aliases: editForm.aliases.split(/[،,]/).map((a) => a.trim()).filter(Boolean),
        }),
      });
      setEditing(null);
      await load();
    } catch (e: any) { setError(errorText(e, 'فشل التعديل')); }
    finally { setBusy(''); }
  };
  const reactivate = async (code: string) => {
    setBusy(code); setError('');
    try {
      await apiFetch(`/api/admin/admin/locations/${encodeURIComponent(code)}`, { method: 'PUT', body: JSON.stringify({ is_active: true }) });
      await load();
    } catch (e: any) { setError(errorText(e, 'فشل التفعيل')); }
    finally { setBusy(''); }
  };

  const [importText, setImportText] = useState('');
  const [importSource, setImportSource] = useState('');
  const [importResult, setImportResult] = useState<{ imported: number; rejected: Array<{ code: string; reason: string }> } | null>(null);
  const runImport = async () => {
    setError(''); setImportResult(null);
    let parsed: unknown;
    try { parsed = JSON.parse(importText); } catch { setError('نص الاستيراد ليس JSON صالحاً'); return; }
    if (!Array.isArray(parsed)) { setError('الاستيراد يتطلب مصفوفة JSON من المواقع'); return; }
    if (!importSource.trim()) { setError('مصدر الاستيراد مطلوب'); return; }
    setBusy('import');
    try {
      const r: any = await apiFetch('/api/admin/admin/locations/import', {
        method: 'POST',
        body: JSON.stringify({ source: importSource.trim(), locations: parsed }),
      });
      setImportResult({ imported: r?.imported ?? 0, rejected: Array.isArray(r?.rejected) ? r.rejected : [] });
      await load();
    } catch (e: any) { setError(errorText(e, 'فشل الاستيراد')); }
    finally { setBusy(''); }
  };

  return (<><Head><title>إدارة المدن والأحياء | نبض</title></Head>
  <div className="p-8 space-y-6">
    <h1 className="text-2xl font-black">إدارة المدن والأحياء</h1>
    {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
    {canEdit ? (
    <div className="bg-white rounded-xl border p-5 space-y-3">
      <h2 className="font-black">إضافة موقع جديد</h2>
      <div className="grid gap-2 md:grid-cols-5">
        <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="border rounded px-3 py-2"><option value="region">منطقة</option><option value="city">مدينة</option><option value="district">حي</option></select>
        <input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="الكود (مثال: sa-riyadh)" dir="ltr" className="border rounded px-3 py-2"/>
        <input value={form.name_ar} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} placeholder="الاسم بالعربية" className="border rounded px-3 py-2"/>
        <input value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} placeholder="الاسم بالإنجليزية" className="border rounded px-3 py-2"/>
        <input value={form.parent_code} onChange={(e) => setForm({ ...form, parent_code: e.target.value })} placeholder="كود الأب (اختياري)" dir="ltr" className="border rounded px-3 py-2"/>
      </div>
      <button onClick={create} disabled={busy === 'create'} className="bg-teal-600 text-white px-6 py-2 rounded-xl font-bold disabled:opacity-50">إضافة</button>
    </div>
    ) : null}
    {canEdit && editing ? (
    <div className="bg-white rounded-xl border p-5 space-y-3">
      <h2 className="font-black">تعديل موقع: <span dir="ltr" className="font-mono text-sm">{editing.code}</span></h2>
      <div className="grid gap-2 md:grid-cols-3">
        <input value={editForm.name_ar} onChange={(e) => setEditForm({ ...editForm, name_ar: e.target.value })} placeholder="الاسم بالعربية" className="border rounded px-3 py-2"/>
        <input value={editForm.name_en} onChange={(e) => setEditForm({ ...editForm, name_en: e.target.value })} placeholder="الاسم بالإنجليزية" className="border rounded px-3 py-2"/>
        <input value={editForm.aliases} onChange={(e) => setEditForm({ ...editForm, aliases: e.target.value })} placeholder="أسماء بديلة (افصل بفاصلة)" className="border rounded px-3 py-2"/>
      </div>
      <div className="flex gap-2">
        <button onClick={saveEdit} disabled={busy === 'edit'} className="bg-teal-600 text-white px-6 py-2 rounded-xl font-bold disabled:opacity-50">حفظ التعديل</button>
        <button onClick={() => setEditing(null)} className="border px-6 py-2 rounded-xl font-bold">إلغاء</button>
      </div>
    </div>
    ) : null}
    {canEdit ? (
    <div className="bg-white rounded-xl border p-5 space-y-3">
      <h2 className="font-black">استيراد جماعي (JSON)</h2>
      <p className="text-sm text-slate-500">مصفوفة JSON من المواقع: code و name_ar و name_en و type (region/city/district/sub_area) و parent_code اختياري. تُرفض الصفوف غير الصالحة وتُذكر أسبابها — لا تُكتب أبداً.</p>
      <input value={importSource} onChange={(e) => setImportSource(e.target.value)} placeholder="مصدر الاستيراد (مثال: الهيئة العامة للإحصاء)" className="border rounded px-3 py-2 w-full"/>
      <textarea value={importText} onChange={(e) => setImportText(e.target.value)} rows={6} dir="ltr" placeholder='[{"code":"sa-riyadh","name_ar":"الرياض","name_en":"Riyadh","type":"city","parent_code":"sa-central"}]' className="border rounded px-3 py-2 w-full font-mono text-xs"/>
      <button onClick={runImport} disabled={busy === 'import'} className="bg-teal-600 text-white px-6 py-2 rounded-xl font-bold disabled:opacity-50">استيراد</button>
      {importResult ? (
        <div className="text-sm space-y-1">
          <p>تم استيراد {importResult.imported} موقعاً. رُفض {importResult.rejected.length}.</p>
          {importResult.rejected.length ? (
            <ul className="list-disc pr-5 text-rose-700">
              {importResult.rejected.slice(0, 20).map((r, i) => <li key={i}><span dir="ltr" className="font-mono text-xs">{r.code}</span>: {r.reason}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
    ) : null}
    <div className="flex gap-2">
      <select value={type} onChange={(e) => setType(e.target.value)} className="border rounded px-3 py-2"><option value="region">مناطق</option><option value="city">مدن</option><option value="district">أحياء</option></select>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث" className="border rounded px-3 py-2"/>
    </div>
    {loading ? <div className="p-8 text-center">جاري التحميل...</div> : (
<DataTable
      rows={rows}
      getRowKey={(r) => r.code}
      emptyText={q ? 'لا توجد مواقع مطابقة للبحث.' : 'لا توجد مواقع من هذا النوع.'}
      columns={[
        { key: 'code', header: 'الكود', className: 'font-mono text-xs', render: (r) => <span dir="ltr">{r.code}</span> },
        { key: 'ar', header: 'عربي', render: (r) => r.name_ar },
        { key: 'en', header: 'إنجليزي', render: (r) => r.name_en },
        { key: 'parent', header: 'الأب', className: 'font-mono text-xs', render: (r) => <span dir="ltr">{r.parent_code || '—'}</span> },
        { key: 'status', header: 'الحالة', render: (r) => (r.is_active === false ? 'معطّل' : 'نشط') },
        { key: 'action', header: 'إجراء', actions: true, render: (r) => (!canEdit ? <span className="text-xs text-slate-400">—</span> : r.is_active === false ? (
          <span className="flex gap-1">
            <button disabled={busy === r.code} onClick={() => void reactivate(r.code)} className="rounded border px-2 py-1 text-xs text-teal-700">تفعيل</button>
            <button disabled={busy === r.code} onClick={() => startEdit(r)} className="rounded border px-2 py-1 text-xs">تعديل</button>
          </span>
        ) : (
          <span className="flex gap-1">
            <button disabled={busy === r.code} onClick={() => startEdit(r)} className="rounded border px-2 py-1 text-xs">تعديل</button>
            <button disabled={busy === r.code} onClick={() => void deactivate(r.code)} className="rounded border px-2 py-1 text-xs text-rose-700">تعطيل</button>
          </span>
        )) },
      ]}
    />)}
  </div></>);
}
