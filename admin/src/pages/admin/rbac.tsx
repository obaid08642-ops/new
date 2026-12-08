import { useCallback, useEffect, useMemo, useState } from 'react';
import Head from 'next/head';
import { DataTable } from '@/components/DataTable';
import { adminFetch, adminMutation, apiErrorMessage } from '@/lib/admin-client';

type Permission = { key: string; label_ar?: string };
type Role = { id?: string; key: string; name_ar?: string; label_ar?: string; permissions?: string[]; permission_count?: number; is_system?: boolean };
type Catalog = { permissions: Permission[]; system_roles: Role[] };

export default function RbacPage() {
  const [catalog, setCatalog] = useState<Catalog>({ permissions: [], system_roles: [] });
  const [roles, setRoles] = useState<Role[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ key: '', name_ar: '', permissions: [] as string[], reason: '' });
  const [creating, setCreating] = useState(false);
  // P6.x-12: assign custom roles to a staffer (audited, sessions revoked server-side).
  const [assignUser, setAssignUser] = useState('');
  const [assignKeys, setAssignKeys] = useState<string[]>([]);
  const [assignReason, setAssignReason] = useState('');
  const [assigning, setAssigning] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [nextCatalog, nextRoles] = await Promise.all([adminFetch<Catalog>('/api/admin/admin/rbac/catalog'), adminFetch<{ data?: Role[] } | Role[]>('/api/admin/admin/rbac/roles')]);
      setCatalog(nextCatalog);
      setRoles(Array.isArray(nextRoles) ? nextRoles : nextRoles.data || []);
    } catch (cause) { setError(apiErrorMessage(cause, 'تعذر تحميل مصفوفة الصلاحيات.')); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const allRoles = useMemo(() => [...catalog.system_roles, ...roles], [catalog.system_roles, roles]);
  function togglePermission(key: string) {
    setForm((current) => ({ ...current, permissions: current.permissions.includes(key) ? current.permissions.filter((item) => item !== key) : [...current.permissions, key] }));
  }
  async function createRole(event: React.FormEvent) {    event.preventDefault();
    if (!form.key.trim() || !form.name_ar.trim() || form.reason.trim().length < 5) { setError('المعرّف والاسم وسبب لا يقل عن خمسة أحرف مطلوبة.'); return; }
    if (!window.confirm(`إنشاء الدور «${form.name_ar.trim()}» بـ ${form.permissions.length} صلاحية؟`)) return;
    setCreating(true); setError('');
    try {
      await adminMutation('/api/admin/admin/rbac/roles', 'POST', { key: form.key.trim(), name_ar: form.name_ar.trim(), permissions: form.permissions, reason: form.reason.trim() });
      setForm({ key: '', name_ar: '', permissions: [], reason: '' });
      await load();
    } catch (cause) { setError(apiErrorMessage(cause, 'تعذر إنشاء الدور.')); }
    finally { setCreating(false); }
  }

  async function assignRoles(event: React.FormEvent) {
    event.preventDefault();
    if (!assignUser.trim() || assignReason.trim().length < 5) { setError('معرّف الموظف وسبب لا يقل عن خمسة أحرف مطلوبان.'); return; }
    if (!window.confirm(`تغيير أدوار الموظف ${assignUser.trim()} إلى: ${assignKeys.join('، ') || 'بدون أدوار مخصصة'}؟`)) return;
    setAssigning(true); setError('');
    try {
      await adminMutation(`/api/admin/admin/rbac/users/${encodeURIComponent(assignUser.trim())}/roles`, 'POST', { custom_role_keys: assignKeys, reason: assignReason.trim() });
      setAssignUser(''); setAssignKeys([]); setAssignReason('');
    } catch (cause) { setError(apiErrorMessage(cause, 'تعذر إسناد الأدوار.')); }
    finally { setAssigning(false); }
  }

  function toggleAssignKey(key: string) {
    setAssignKeys((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  }

  // A4-ADM-9: PATCH/DELETE /rbac/roles/:id have existed server-side (audited,
  // system roles immutable, delete blocked while assigned) — the page only
  // offered create + assign, so a custom role could never be corrected or
  // retired from the console.
  const [editRole, setEditRole] = useState<Role | null>(null);
  const [editForm, setEditForm] = useState({ name_ar: '', permissions: [] as string[], reason: '' });
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);

  function startEditRole(role: Role) {
    setEditRole(role);
    setEditForm({ name_ar: role.name_ar || role.label_ar || '', permissions: [...(role.permissions || [])], reason: '' });
    setDeleteReason('');
    setError('');
  }
  function toggleEditPermission(key: string) {
    setEditForm((current) => ({ ...current, permissions: current.permissions.includes(key) ? current.permissions.filter((item) => item !== key) : [...current.permissions, key] }));
  }
  async function saveRoleEdit(event: React.FormEvent) {
    event.preventDefault();
    if (!editRole?.id) return;
    if (!editForm.name_ar.trim() || editForm.reason.trim().length < 5) { setError('الاسم وسبب لا يقل عن خمسة أحرف مطلوبان.'); return; }
    setSavingEdit(true); setError('');
    try {
      await adminMutation(`/api/admin/admin/rbac/roles/${encodeURIComponent(editRole.id)}`, 'PATCH', { name_ar: editForm.name_ar.trim(), permissions: editForm.permissions, reason: editForm.reason.trim() });
      setEditRole(null);
      await load();
    } catch (cause) { setError(apiErrorMessage(cause, 'تعذر حفظ تعديل الدور.')); }
    finally { setSavingEdit(false); }
  }
  async function deleteRole() {
    if (!editRole?.id) return;
    if (deleteReason.trim().length < 5) { setError('سبب الحذف (خمسة أحرف على الأقل) مطلوب.'); return; }
    if (!window.confirm(`حذف الدور «${editRole.name_ar || editRole.key}» نهائياً؟ سيُرفض الحذف إن كان مسنداً لموظفين.`)) return;
    setDeleting(true); setError('');
    try {
      await adminMutation(`/api/admin/admin/rbac/roles/${encodeURIComponent(editRole.id)}`, 'DELETE', { reason: deleteReason.trim() });
      setEditRole(null);
      await load();
    } catch (cause) { setError(apiErrorMessage(cause, 'تعذر حذف الدور.')); }
    finally { setDeleting(false); }
  }

  return <><Head><title>الأدوار والصلاحيات | نبض</title></Head><section dir="rtl" className="space-y-6 p-6 md:p-8">
    <header><h1 className="text-3xl font-bold">الأدوار والصلاحيات</h1><p className="mt-1 text-sm text-slate-500">الكتالوج والأدوار مصدرها backend؛ منع تعديل أدوار النظام مفروض خادمياً.</p></header>
    {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
    <DataTable
      rows={allRoles}
      getRowKey={(role) => String(role.id || role.key)}
      loading={loading}
      loadingText="جارٍ تحميل الأدوار…"
      columns={[
        { key: 'role', header: 'الدور', className: 'font-bold', render: (role) => <>{role.name_ar || role.label_ar || role.key}<p dir="ltr" className="mt-1 text-xs font-normal text-slate-500">{role.key}</p></> },
        { key: 'type', header: 'النوع', render: (role) => (role.is_system ? 'دور نظامي محمي' : 'دور مخصص') },
        { key: 'count', header: 'عدد الصلاحيات', render: (role) => (role.permissions || []).length },
        { key: 'perms', header: 'الصلاحيات', className: 'max-w-2xl text-xs text-slate-600', render: (role) => (role.permissions || []).join('، ') || (role.permission_count ? `${role.permission_count} صلاحية` : 'لا توجد صلاحيات') },
        { key: 'actions', header: 'إجراء', actions: true, render: (role) => (role.is_system || !role.id ? <span className="text-xs text-slate-400">—</span> : <button type="button" onClick={() => startEditRole(role)} className="rounded border px-2 py-1 text-xs">تعديل / حذف</button>) },
      ]}
    />
    {editRole ? <form onSubmit={saveRoleEdit} className="rounded-2xl border bg-white p-6 shadow-sm"><h2 className="text-xl font-bold">تعديل الدور: {editRole.name_ar || editRole.key}</h2><p className="mt-1 text-sm text-slate-500">يُسجل التعديل والحذف في audit؛ أدوار النظام محمية خادمياً، والحذف يُرفض أثناء إسناد الدور لموظفين.</p><div className="mt-4 grid gap-4 md:grid-cols-2"><label className="text-sm font-medium">الاسم العربي<input required value={editForm.name_ar} onChange={(e) => setEditForm({ ...editForm, name_ar: e.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label><label className="text-sm font-medium">سبب التعديل<textarea required minLength={5} value={editForm.reason} onChange={(e) => setEditForm({ ...editForm, reason: e.target.value })} className="mt-1 min-h-20 w-full rounded-lg border p-2" /></label></div><fieldset className="mt-5"><legend className="text-sm font-bold">صلاحيات الدور</legend><div className="mt-2 grid max-h-72 grid-cols-1 gap-2 overflow-y-auto rounded-lg border p-3 md:grid-cols-2">{catalog.permissions.map((permission) => <label key={permission.key} className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={editForm.permissions.includes(permission.key)} onChange={() => toggleEditPermission(permission.key)} /><span>{permission.label_ar || permission.key}<small dir="ltr" className="ms-2 text-slate-400">{permission.key}</small></span></label>)}</div></fieldset><div className="mt-4 flex flex-wrap items-center gap-3"><button disabled={savingEdit} className="rounded-lg bg-teal-700 px-5 py-2 font-bold text-white disabled:opacity-50">{savingEdit ? 'جارٍ الحفظ…' : 'حفظ التعديل وتدقيقه'}</button><button type="button" onClick={() => setEditRole(null)} className="rounded-lg border px-5 py-2 font-bold">إلغاء</button></div><div className="mt-6 border-t pt-4"><h3 className="font-bold text-rose-700">حذف الدور</h3><label className="mt-2 block text-sm font-medium">سبب الحذف<textarea minLength={5} value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} className="mt-1 min-h-16 w-full rounded-lg border p-2" /></label><button type="button" disabled={deleting} onClick={() => void deleteRole()} className="mt-3 rounded-lg bg-rose-700 px-5 py-2 font-bold text-white disabled:opacity-50">{deleting ? 'جارٍ الحذف…' : 'حذف الدور نهائياً'}</button></div></form> : null}
    <form onSubmit={createRole} className="rounded-2xl border bg-white p-6 shadow-sm"><h2 className="text-xl font-bold">إنشاء دور مخصص</h2><p className="mt-1 text-sm text-slate-500">سيُسجل الإنشاء في audit ولا تقبل مفاتيح الصلاحيات غير الموجودة في الكتالوج.</p><div className="mt-4 grid gap-4 md:grid-cols-2"><label className="text-sm font-medium">مفتاح الدور<input required value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value.replace(/[^a-z0-9_]/gi, '_').toLowerCase() })} dir="ltr" className="mt-1 w-full rounded-lg border p-2" placeholder="support_ops" /></label><label className="text-sm font-medium">الاسم العربي<input required value={form.name_ar} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label></div><fieldset className="mt-5"><legend className="text-sm font-bold">صلاحيات الدور</legend><div className="mt-2 grid max-h-72 grid-cols-1 gap-2 overflow-y-auto rounded-lg border p-3 md:grid-cols-2">{catalog.permissions.map((permission) => <label key={permission.key} className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={form.permissions.includes(permission.key)} onChange={() => togglePermission(permission.key)} /><span>{permission.label_ar || permission.key}<small dir="ltr" className="ms-2 text-slate-400">{permission.key}</small></span></label>)}</div></fieldset><label className="mt-5 block text-sm font-medium">سبب الإنشاء<textarea required minLength={5} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="mt-1 min-h-20 w-full rounded-lg border p-2" /></label><button disabled={creating} className="mt-4 rounded-lg bg-teal-700 px-5 py-2 font-bold text-white disabled:opacity-50">{creating ? 'جارٍ الحفظ…' : 'إنشاء الدور وتدقيقه'}</button></form>
    <form onSubmit={assignRoles} className="rounded-2xl border bg-white p-6 shadow-sm"><h2 className="text-xl font-bold">إسناد أدوار لموظف</h2><p className="mt-1 text-sm text-slate-500">للموظفين (admin/super_admin/support_agent) فقط — يُبطل جلسات الموظف ويُسجل في audit.</p><div className="mt-4 grid gap-4 md:grid-cols-2"><label className="text-sm font-medium">معرّف الموظف (id)<input required value={assignUser} onChange={(e) => setAssignUser(e.target.value)} dir="ltr" className="mt-1 w-full rounded-lg border p-2" placeholder="user id" /></label><label className="text-sm font-medium">سبب الإسناد<textarea required minLength={5} value={assignReason} onChange={(e) => setAssignReason(e.target.value)} className="mt-1 min-h-20 w-full rounded-lg border p-2" /></label></div><fieldset className="mt-5"><legend className="text-sm font-bold">الأدوار المخصصة (اتركها فارغة للسحب)</legend><div className="mt-2 grid max-h-72 grid-cols-1 gap-2 overflow-y-auto rounded-lg border p-3 md:grid-cols-2">{roles.filter((r) => !r.is_system).map((role) => <label key={role.id || role.key} className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={assignKeys.includes(role.key)} onChange={() => toggleAssignKey(role.key)} /><span>{role.name_ar || role.key}</span></label>)}</div></fieldset><button disabled={assigning} className="mt-4 rounded-lg bg-teal-700 px-5 py-2 font-bold text-white disabled:opacity-50">{assigning ? 'جارٍ الحفظ…' : 'حفظ الإسناد وتدقيقه'}</button></form>
  </section></>;
}
