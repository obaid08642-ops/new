import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import { DataTable } from '@/components/DataTable';
import { adminFetch, adminMutation, apiErrorMessage } from '@/lib/admin-client';

type Permission = { key: string; label_ar?: string };
type SubAdmin = {
  id: string; full_name?: string; email?: string; phone?: string; role?: string;
  permissions?: string[]; is_owner?: boolean; active?: boolean;
  createdAt?: string; last_login_at?: string;
};
type Catalog = { permissions: Permission[] };

/**
 * A4-2 (audit4 ADMIN): sub-admin management — the backend surface
 * (GET/POST/PATCH/DELETE /admin/sub-admins, owner-only, RBAC_MANAGE on the
 * writes, step-up on PATCH/DELETE) was complete but had NO UI at all, so an
 * owner could not create, edit or remove a sub-admin from the dashboard.
 * This page is that UI; it follows the rbac.tsx patterns (catalog-driven
 * permission checkboxes, DataTable, admin-client mutations whose step-up
 * retry handles the PATCH/DELETE step-up the backend demands).
 */
export default function SubAdminsPage() {
  const [admins, setAdmins] = useState<SubAdmin[]>([]);
  const [catalog, setCatalog] = useState<Catalog>({ permissions: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({ full_name: '', email: '', phone: '', password: '', permissions: [] as string[] });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<SubAdmin | null>(null);
  const [editPermissions, setEditPermissions] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [list, cat] = await Promise.all([
        adminFetch<SubAdmin[]>('/api/admin/admin/sub-admins'),
        adminFetch<Catalog>('/api/admin/admin/rbac/catalog'),
      ]);
      setAdmins(Array.isArray(list) ? list : []);
      setCatalog(cat);
    } catch (cause) { setError(apiErrorMessage(cause, 'تعذر تحميل قائمة المسؤولين. هذه الصفحة متاحة لحساب المالك فقط.')); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const labelOf = useCallback((key: string) => catalog.permissions.find((p) => p.key === key)?.label_ar || key, [catalog]);

  function toggle(list: string[], key: string) {
    return list.includes(key) ? list.filter((item) => item !== key) : [...list, key];
  }

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!form.full_name.trim() || !form.email.trim()) { setError('الاسم الكامل والبريد الإلكتروني مطلوبان.'); return; }
    setCreating(true); setError(''); setNotice('');
    try {
      const res = await adminMutation<{ ok: boolean; id: string; email: string; initial_password?: string }>('/api/admin/admin/sub-admins', 'POST', {
        full_name: form.full_name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim() || undefined,
        password: form.password || undefined,
        permissions: form.permissions,
      });
      setNotice(res.initial_password
        ? `تم إنشاء الحساب. كلمة المرور الأولية (تظهر مرة واحدة): ${res.initial_password}`
        : 'تم إنشاء حساب المسؤول الفرعي.');
      setForm({ full_name: '', email: '', phone: '', password: '', permissions: [] });
      await load();
    } catch (cause) { setError(apiErrorMessage(cause, 'تعذر إنشاء الحساب.')); }
    finally { setCreating(false); }
  }

  function startEdit(admin: SubAdmin) {
    setEditing(admin);
    setEditPermissions(admin.permissions || []);
    setError(''); setNotice('');
  }

  async function saveEdit(event: React.FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setSaving(true); setError('');
    try {
      await adminMutation(`/api/admin/admin/sub-admins/${encodeURIComponent(editing.id)}`, 'PATCH', { permissions: editPermissions });
      setEditing(null);
      await load();
    } catch (cause) { setError(apiErrorMessage(cause, 'تعذر حفظ الصلاحيات.')); }
    finally { setSaving(false); }
  }

  async function toggleActive(admin: SubAdmin) {
    if (admin.is_owner) return;
    if (!window.confirm(`${admin.active ? 'تعطيل' : 'تفعيل'} حساب «${admin.full_name || admin.email}»؟`)) return;
    setError('');
    try {
      await adminMutation(`/api/admin/admin/sub-admins/${encodeURIComponent(admin.id)}`, 'PATCH', { active: !admin.active });
      await load();
    } catch (cause) { setError(apiErrorMessage(cause, 'تعذر تغيير حالة الحساب.')); }
  }

  async function remove(admin: SubAdmin) {
    if (admin.is_owner) return;
    if (!window.confirm(`حذف حساب المسؤول الفرعي «${admin.full_name || admin.email}» نهائياً؟`)) return;
    setError('');
    try {
      await adminMutation(`/api/admin/admin/sub-admins/${encodeURIComponent(admin.id)}`, 'DELETE');
      await load();
    } catch (cause) { setError(apiErrorMessage(cause, 'تعذر حذف الحساب.')); }
  }

  const permissionChecks = (selected: string[], onToggle: (key: string) => void) => (
    <div className="grid max-h-64 grid-cols-1 gap-1 overflow-y-auto rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
      {catalog.permissions.map((p) => (
        <label key={p.key} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={selected.includes(p.key)} onChange={() => onToggle(p.key)} />
          <span>{p.label_ar || p.key}</span>
          <span dir="ltr" className="text-xs text-slate-400">{p.key}</span>
        </label>
      ))}
    </div>
  );

  return <><Head><title>المسؤولون الفرعيون | نبض</title></Head><section dir="rtl" className="space-y-6 p-6 md:p-8">
    <header><h1 className="text-3xl font-bold">المسؤولون الفرعيون</h1><p className="mt-1 text-sm text-slate-500">إنشاء حسابات الأدمن الفرعية وصلاحياتها وحالتها — السطح متاح لحساب المالك فقط، والتعديل والحذف يتطلبان تأكيداً بمفتاح الأمان.</p></header>
    {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
    {notice ? <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-700">{notice}</p> : null}

    <DataTable
      rows={admins}
      getRowKey={(a) => a.id}
      loading={loading}
      loadingText="جارٍ تحميل المسؤولين…"
      columns={[
        { key: 'name', header: 'المسؤول', className: 'font-bold', render: (a) => <>{a.full_name || '—'}{a.is_owner ? <span className="mr-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700">المالك</span> : null}<p dir="ltr" className="mt-1 text-xs font-normal text-slate-500">{a.email}</p></> },
        { key: 'role', header: 'الدور', render: (a) => a.role || '—' },
        { key: 'perms', header: 'الصلاحيات', className: 'max-w-xl text-xs text-slate-600', render: (a) => (a.permissions || []).map(labelOf).join('، ') || 'لا توجد صلاحيات مباشرة' },
        { key: 'active', header: 'الحالة', render: (a) => (a.active ? 'مفعّل' : 'معطّل') },
        { key: 'last', header: 'آخر دخول', render: (a) => (a.last_login_at ? new Date(a.last_login_at).toLocaleString('ar') : '—') },
        {
          key: 'actions', header: 'إجراءات', render: (a) => a.is_owner ? <span className="text-xs text-slate-400">حساب المالك محمي</span> : (
            <span className="flex gap-2">
              <button type="button" className="rounded bg-slate-100 px-2 py-1 text-xs" onClick={() => startEdit(a)}>الصلاحيات</button>
              <button type="button" className="rounded bg-slate-100 px-2 py-1 text-xs" onClick={() => void toggleActive(a)}>{a.active ? 'تعطيل' : 'تفعيل'}</button>
              <button type="button" className="rounded bg-rose-100 px-2 py-1 text-xs text-rose-700" onClick={() => void remove(a)}>حذف</button>
            </span>
          ),
        },
      ]}
    />

    {editing ? (
      <form onSubmit={saveEdit} className="space-y-3 rounded-xl border border-slate-200 p-4">
        <h2 className="font-bold">صلاحيات «{editing.full_name || editing.email}»</h2>
        {permissionChecks(editPermissions, (key) => setEditPermissions((cur) => toggle(cur, key)))}
        <div className="flex gap-2">
          <button type="submit" disabled={saving} className="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50">{saving ? 'جارٍ الحفظ…' : 'حفظ الصلاحيات'}</button>
          <button type="button" className="rounded bg-slate-100 px-4 py-2 text-sm" onClick={() => setEditing(null)}>إلغاء</button>
        </div>
      </form>
    ) : null}

    <form onSubmit={create} className="space-y-3 rounded-xl border border-slate-200 p-4">
      <h2 className="font-bold">إنشاء مسؤول فرعي</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="text-sm">الاسم الكامل<input className="mt-1 w-full rounded border border-slate-300 p-2" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required /></label>
        <label className="text-sm">البريد الإلكتروني<input dir="ltr" className="mt-1 w-full rounded border border-slate-300 p-2" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
        <label className="text-sm">الجوال<input dir="ltr" className="mt-1 w-full rounded border border-slate-300 p-2" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <label className="text-sm">كلمة المرور (اختياري — تُولّد تلقائياً عند تركها)<input dir="ltr" type="password" className="mt-1 w-full rounded border border-slate-300 p-2" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
      </div>
      {permissionChecks(form.permissions, (key) => setForm((cur) => ({ ...cur, permissions: toggle(cur.permissions, key) })))}
      <button type="submit" disabled={creating} className="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50">{creating ? 'جارٍ الإنشاء…' : 'إنشاء الحساب'}</button>
    </form>
  </section></>;
}
