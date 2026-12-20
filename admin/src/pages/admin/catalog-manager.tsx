import Head from 'next/head';
import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../../utils/api';
import { useCan } from '@/components/AdminGuard';
import { MODES, MODE_OPTIONS, OPTION_VALUES, cleanOptions, modeOf, optionsError, toggleOption, type OptionKey } from '@/lib/booking-modes';
import { marketCurrencyLabel } from '../../lib/market-switch';

/**
 * Catalog Manager — الأدمن يضيف/يعدل/يحذف أصناف كتالوج الخدمات:
 * التحاليل (+الباقات)، الأشعة، وخدمات التمريض المنزلي.
 * Each catalog: GET|POST /<base>/admin/catalog, PUT|DELETE /<base>/admin/catalog/:id (base: labs | radiology | nursing).
 * The admin list includes unpublished items; patients only see items whose medical review is "approved".
 * Fields per catalog mirror the backend DTOs (labs.dto / radiology.dto / home-care.dto): an unknown field is a 400.
 */

type TabKey = 'labs' | 'packages' | 'radiology' | 'nursing' | 'specialties' | 'insurance';

/** 'lines': a list of strings (one per line), e.g. a test's preparation steps. */
type Field = { key: string; label: string; type: 'text' | 'number' | 'textarea' | 'checkbox' | 'lines' };
const F = {
  name_ar: { key: 'name_ar', label: 'الاسم (عربي)', type: 'text' },
  name_en: { key: 'name_en', label: 'الاسم (إنجليزي)', type: 'text' },
  short_code: { key: 'short_code', label: 'الكود المختصر', type: 'text' },
  category: { key: 'category', label: 'الفئة / التصنيف', type: 'text' },
  price: { key: 'price', label: `السعر (${marketCurrencyLabel()})`, type: 'number' },
  old_price: { key: 'old_price', label: 'السعر قبل الخصم', type: 'number' },
  description_ar: { key: 'description_ar', label: 'الوصف (عربي)', type: 'textarea' },
  description_en: { key: 'description_en', label: 'الوصف (إنجليزي)', type: 'textarea' },
  image_url: { key: 'image_url', label: 'رابط الصورة (Cloudinary)', type: 'text' },
  icon: { key: 'icon', label: 'الأيقونة', type: 'text' },
  popularity: { key: 'popularity', label: 'الشعبية (0-100)', type: 'number' },
  turnaround_hours: { key: 'turnaround_hours', label: 'مدة النتيجة (ساعة)', type: 'number' },
  sample_type: { key: 'sample_type', label: 'نوع العينة (blood/urine/swab)', type: 'text' },
  fasting_required: { key: 'fasting_required', label: 'يتطلب صياماً', type: 'checkbox' },
  // 4-app#3: the app asks for the prescription before booking this service (injections, IV)
  requires_patient_medication: { key: 'requires_patient_medication', label: 'يتطلب وصفة ودواء المريض', type: 'checkbox' },
  home_visit_supported: { key: 'home_visit_supported', label: 'متاح بزيارة منزلية', type: 'checkbox' },
  duration: { key: 'duration', label: 'المدة (hour/shift)', type: 'text' },
  modality: { key: 'modality', label: 'نوع الأشعة (xray/ct/mri/ultrasound)', type: 'text' },
  body_part: { key: 'body_part', label: 'العضو المستهدف', type: 'text' },
  contrast_required: { key: 'contrast_required', label: 'يتطلب صبغة', type: 'checkbox' },
  active: { key: 'active', label: 'مفعّل', type: 'checkbox' },
  // Decision of 2026-10-15: a lab test's preparation is written per test in the six app languages
  // (the patient app shows the one for its language; with none it only says the lab will confirm).
  preparation_ar: { key: 'preparation_ar', label: 'التحضير (عربي) — خطوة في كل سطر', type: 'lines' },
  preparation_en: { key: 'preparation_en', label: 'التحضير (إنجليزي) — خطوة في كل سطر', type: 'lines' },
  preparation_ur: { key: 'preparation_ur', label: 'التحضير (أردو) — خطوة في كل سطر', type: 'lines' },
  preparation_hi: { key: 'preparation_hi', label: 'التحضير (هندي) — خطوة في كل سطر', type: 'lines' },
  preparation_bn: { key: 'preparation_bn', label: 'التحضير (بنغالي) — خطوة في كل سطر', type: 'lines' },
  preparation_tl: { key: 'preparation_tl', label: 'التحضير (فلبيني) — خطوة في كل سطر', type: 'lines' },
} satisfies Record<string, Field>;

/** The reference specialties list: its own inline form (name only, no review flow). */
const SPECIALTIES_BASE = '/catalogs/admin/specialties';

/**
 * `adminBase` lists the tab. `crudBase` is set only for the tabs drawn by the shared table and edit form
 * (labs, packages, radiology, nursing): their backend serves PUT/DELETE /:id, POST /:id/approve and
 * POST /bulk-approve. Specialties and insurance have their own panels and endpoints.
 */
const LAB_PREPARATION: Field[] = [F.preparation_ar, F.preparation_en, F.preparation_ur, F.preparation_hi, F.preparation_bn, F.preparation_tl];

const TABS: { key: TabKey; label: string; adminBase: string; crudBase?: string; fields: Field[]; filter?: (i: any) => boolean }[] = [
  { key: 'labs', label: 'التحاليل', adminBase: '/labs/admin/catalog', crudBase: '/labs/admin/catalog', filter: (i) => !i.is_package,
    fields: [F.name_ar, F.name_en, F.short_code, F.category, F.sample_type, F.price, F.old_price, F.turnaround_hours, F.popularity, F.fasting_required, F.home_visit_supported, F.active, F.description_ar, F.description_en, ...LAB_PREPARATION] },
  { key: 'packages', label: 'الباقات', adminBase: '/labs/admin/catalog', crudBase: '/labs/admin/catalog', filter: (i) => !!i.is_package,
    fields: [F.name_ar, F.name_en, F.short_code, F.category, F.price, F.old_price, F.turnaround_hours, F.popularity, F.home_visit_supported, F.active, F.description_ar, F.description_en, ...LAB_PREPARATION] },
  { key: 'radiology', label: 'الأشعة', adminBase: '/radiology/admin/catalog', crudBase: '/radiology/admin/catalog',
    fields: [F.name_ar, F.name_en, F.short_code, F.modality, F.body_part, F.price, F.old_price, F.turnaround_hours, F.popularity, F.contrast_required, F.fasting_required, F.home_visit_supported, F.image_url, F.icon, F.active, F.description_ar, F.description_en] },
  { key: 'nursing', label: 'التمريض المنزلي', adminBase: '/nursing/admin/catalog', crudBase: '/nursing/admin/catalog',
    fields: [F.name_ar, F.name_en, F.category, F.price, F.duration, F.popularity, F.requires_patient_medication, F.image_url, F.icon, F.active, F.description_ar, F.description_en] },
  // P6.x-2: reference specialties have their own inline form (name only, no review flow).
  { key: 'specialties', label: 'التخصصات', adminBase: SPECIALTIES_BASE, fields: [] },
  // R6-6: insurance lives in this page (custom panel below). Medicines are edited only in /admin/medicines-catalog.
  { key: 'insurance', label: 'التأمين والشبكات', adminBase: '/insurance/companies', fields: [] },
];

/** A 'lines' field's value (the stored list, or the text being edited) as the list of non-empty lines. */
function toLines(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : [];
  return raw.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean);
}

// Medical review = publication: only "approved" items are shown to patients and bookable.
const REVIEW: Record<string, { label: string; color: string; bg: string }> = {
  approved: { label: 'منشور للمرضى', color: 'var(--nabd-color-status-success-fg)', bg: 'var(--nabd-color-status-success-bg)' },
  pending: { label: 'بانتظار المراجعة الطبية', color: 'var(--nabd-color-status-warning-fg)', bg: 'var(--nabd-color-status-warning-bg)' },
  rejected: { label: 'مرفوض', color: 'var(--nabd-color-status-danger-fg)', bg: 'var(--nabd-color-status-danger-bg)' },
  suspended: { label: 'موقوف', color: 'var(--nabd-color-status-neutral-fg)', bg: 'var(--nabd-color-status-neutral-bg)' },
};

export default function CatalogManagerPage() {
  // #907: a read-only catalogue role sees the catalogue without the write buttons (the server would answer 403).
  const canEdit = useCan('catalog.update');
  const canCreate = useCan('catalog.create');
  // DELETE /<base>/admin/catalog/:id needs catalog.delete_restore, not catalog.update.
  const canDelete = useCan('catalog.delete_restore');
  const [tab, setTab] = useState<TabKey>('labs');
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<any | null>(null); // {} = new item
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  // P6.0: medical-review selection for bulk approve/reject.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deciding, setDeciding] = useState(false);

  const tabCfg = TABS.find((t) => t.key === tab)!;

  const load = async (searchQ?: string) => {
    setLoading(true);
    try {
      const rows = await apiFetch(tabCfg.adminBase);
      const list = Array.isArray(rows) ? rows : rows?.data || [];
      setItems(tabCfg.filter ? list.filter(tabCfg.filter) : list);
    } catch (e: any) {
      setMsg(`فشل التحميل: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  const onSearch = (v: string) => setSearch(v);

  useEffect(() => { setSearch(''); if (tab !== 'insurance') void load(); }, [tab]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) =>
      [i.name_ar, i.name_en, i.short_code, i.category].filter(Boolean).some((v: string) => String(v).toLowerCase().includes(q)),
    );
  }, [items, search]);

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    setMsg('');
    try {
      const isNew = !editing.id;
      const body: any = {};
      for (const f of tabCfg.fields) {
        if (f.type === 'lines') {
          // Sent as the list the DTO accepts; an emptied box clears the list.
          if (f.key in editing) body[f.key] = toLines(editing[f.key]);
          continue;
        }
        if (f.key in editing && editing[f.key] !== '' && editing[f.key] !== undefined) {
          body[f.key] = f.type === 'number' ? Number(editing[f.key] || 0) : f.type === 'checkbox' ? editing[f.key] !== false : editing[f.key];
        }
      }
      if (editing.medical_review_status) body.medical_review_status = editing.medical_review_status;
      if (tab === 'nursing' && !body.duration) body.duration = 'hour';
      if (tab === 'nursing') {
        // the service's mode decides the booking screen the patient gets; the options are what that screen offers
        const mode = modeOf(editing.booking_mode);
        const bad = optionsError(mode, editing.booking_options);
        if (bad) { setMsg(bad); setSaving(false); return; }
        body.booking_mode = mode;
        body.booking_options = cleanOptions(mode, editing.booking_options);
      }
      if (tab === 'packages') body.is_package = true;
      if (isNew) {
        await apiFetch(`${tabCfg.crudBase}`, { method: 'POST', body: JSON.stringify(body) });
      } else {
        await apiFetch(`${tabCfg.crudBase}/${editing.id}`, { method: 'PUT', body: JSON.stringify(body) });
      }
      setMsg(isNew ? 'تمت الإضافة بنجاح' : 'تم الحفظ بنجاح');
      setEditing(null);
      await load();
    } catch (e: any) {
      setMsg(`فشل الحفظ: ${e.message}`);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (item: any) => {
    if (!confirm(`حذف "${item.name_ar}"؟`)) return;
    try {
      await apiFetch(`${tabCfg.crudBase}/${item.id}`, { method: 'DELETE' });
      setMsg('تم الحذف');
      await load();
    } catch (e: any) {
      setMsg(`فشل الحذف: ${e.message}`);
    }
  };

  // P6.0: medical-review decision — approve surfaces the item publicly.
  const decide = async (id: string, approve: boolean) => {
    if (!confirm(approve ? 'اعتماد هذا الصنف وإظهاره للمرضى؟' : 'رفض هذا الصنف؟')) return;
    try {
      await apiFetch(`${tabCfg.crudBase}/${id}/approve`, { method: 'POST', body: JSON.stringify({ approve }) });
      setMsg(approve ? 'تم الاعتماد — ظهر الصنف للمرضى' : 'تم الرفض');
      await load();
    } catch (e: any) {
      setMsg(`فشل القرار: ${e.message}`);
    }
  };

  const bulkDecide = async (approve: boolean) => {
    if (selected.size === 0) return;
    if (!confirm(approve ? `اعتماد ${selected.size} صنف وإظهارها للمرضى؟` : `رفض ${selected.size} صنف؟`)) return;
    setDeciding(true);
    try {
      const r: any = await apiFetch(`${tabCfg.crudBase}/bulk-approve`, {
        method: 'POST', body: JSON.stringify({ ids: [...selected], approve }),
      });
      const failed = (r?.results || []).filter((x: any) => !x.ok).length;
      setMsg(failed ? `تم جزئياً — فشل ${failed}` : approve ? `تم اعتماد ${selected.size}` : `تم رفض ${selected.size}`);
      setSelected(new Set());
      await load();
    } catch (e: any) {
      setMsg(`فشل الاعتماد الجماعي: ${e.message}`);
    } finally {
      setDeciding(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // P6.x-2: reference specialties (name/sort/active only — no price/review flow).
  const [specNameAr, setSpecNameAr] = useState('');
  const [specNameEn, setSpecNameEn] = useState('');

  const saveSpecialty = async () => {
    if (!specNameAr.trim()) return;
    try {
      await apiFetch('/catalogs/admin/specialties', { method: 'POST', body: JSON.stringify({ name_ar: specNameAr.trim(), name_en: specNameEn.trim() || undefined }) });
      setSpecNameAr(''); setSpecNameEn('');
      setMsg('تم حفظ التخصص');
      await load();
    } catch (e: any) {
      setMsg(`فشل الحفظ: ${e.message}`);
    }
  };

  const removeSpecialty = async (code: string) => {
    if (!confirm('تعطيل هذا التخصص؟')) return;
    try {
      await apiFetch(`/catalogs/admin/specialties/${encodeURIComponent(code)}`, { method: 'DELETE' });
      await load();
    } catch (e: any) {
      setMsg(`فشل التعطيل: ${e.message}`);
    }
  };

  const isCustomTab = tab === 'insurance';

  return (
    <div dir="rtl" style={{ padding: 24, maxWidth: 1200, margin: '0 auto', fontFamily: 'Cairo, sans-serif' }}>
      <Head><title>إدارة كتالوج الخدمات | نبض بلس</title></Head><h1 style={{ fontSize: 24, fontWeight: 800, marginBottom: 4 }}>إدارة كتالوج الخدمات</h1>
      <p style={{ color: 'var(--nabd-color-text-secondary)', marginBottom: 16 }}>إضافة وتعديل وحذف التحاليل والباقات والأشعة وخدمات التمريض. يظهر الصنف للمرضى بعد اعتماد المراجعة الطبية («منشور للمرضى»).</p>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ padding: '8px 18px', borderRadius: 12, border: 'none', cursor: 'pointer', fontWeight: 700,
              background: tab === t.key ? 'var(--nabd-color-action-primary-bg)' : 'var(--nabd-color-bg-canvas)', color: tab === t.key ? 'var(--nabd-color-text-onBrand)' : 'var(--nabd-color-text-primary)' }}>
            {t.label}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        {tab !== 'specialties' && !isCustomTab && canCreate && (
        <button onClick={() => setEditing({ active: true, medical_review_status: 'pending', ...(tab === 'nursing' ? { duration: 'hour', category: 'nursing' } : {}), ...(tab === 'radiology' ? { modality: '', body_part: '' } : {}) })} style={{ padding: '8px 18px', borderRadius: 12, border: 'none', cursor: 'pointer', fontWeight: 700, background: 'var(--nabd-color-bg-inverse)', color: 'var(--nabd-color-text-onBrand)' }}>
          + إضافة صنف جديد
        </button>
        )}
      </div>

      {!isCustomTab && (
      <input value={search} onChange={(e) => onSearch(e.target.value)} placeholder="بحث بالاسم أو الكود أو الفئة…"
        style={{ width: '100%', padding: '10px 14px', borderRadius: 12, border: '1px solid var(--nabd-color-border-subtle)', marginBottom: 16, fontFamily: 'inherit' }} />
      )}


      {msg && <div style={{ padding: 12, borderRadius: 12, background: 'var(--nabd-color-status-success-bg)', color: 'var(--nabd-color-status-success-fg)', marginBottom: 12, fontWeight: 600 }}>{msg}</div>}
      {loading && <p>جارٍ التحميل…</p>}
      {tab === 'insurance' ? <InsurancePanel /> : null}
      {tab === 'specialties' ? (
        <div className="rounded-2xl border bg-white p-6 shadow-sm">
          <h2 className="text-xl font-bold mb-1">التخصصات المرجعية</h2>
          <p className="text-sm text-slate-500 mb-4">تظهر في البحث والفلاتر — التعطيل يخفيها من القائمة العامة.</p>
          <div className="flex gap-2 flex-wrap mb-4">
            <input value={specNameAr} onChange={(e) => setSpecNameAr(e.target.value)} placeholder="الاسم (عربي)" className="border rounded px-3 py-2 text-sm flex-1 min-w-[200px]" />
            <input value={specNameEn} onChange={(e) => setSpecNameEn(e.target.value)} placeholder="Name (en)" dir="ltr" className="border rounded px-3 py-2 text-sm flex-1 min-w-[200px]" />
            {canCreate ? <button onClick={() => void saveSpecialty()} className="nabd-btn-primary px-4 py-2 text-sm font-bold">حفظ التخصص</button> : null}
          </div>
          <div className="divide-y">
            {filtered.map((item: any) => (
              <div key={item.code || item.id} className="py-2 flex items-center justify-between gap-3">
                <div><strong>{item.name_ar}</strong> <span className="text-xs text-slate-500" dir="ltr">{item.name_en} · {item.code}</span></div>
                {canEdit ? <button onClick={() => void removeSpecialty(item.code || item.id)} className="nabd-btn-danger-outline text-xs font-bold px-3 py-1">تعطيل</button> : null}
              </div>
            ))}
            {filtered.length === 0 && <p className="text-slate-400 text-sm py-4 text-center">لا توجد تخصصات.</p>}
          </div>
        </div>
      ) : isCustomTab ? null : (
      <>

      {canEdit && selected.size > 0 && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, padding: 10, borderRadius: 12, background: 'var(--nabd-color-status-info-bg)', border: '1px solid var(--nabd-color-status-info-bg)' }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--nabd-color-status-info-fg)' }}>محدد: {selected.size}</span>
          <button onClick={() => void bulkDecide(true)} disabled={deciding} style={{ padding: '6px 14px', borderRadius: 10, border: 'none', background: 'var(--nabd-color-status-success-fill)', color: 'var(--nabd-color-text-onBrand)', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>اعتماد المحدد</button>
          <button onClick={() => void bulkDecide(false)} disabled={deciding} style={{ padding: '6px 14px', borderRadius: 10, border: '1px solid var(--nabd-color-status-danger-bg)', background: 'var(--nabd-color-bg-surface)', color: 'var(--nabd-color-status-danger-fg)', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>رفض المحدد</button>
          <button onClick={() => setSelected(new Set())} style={{ padding: '6px 14px', borderRadius: 10, border: '1px solid var(--nabd-color-border-strong)', background: 'var(--nabd-color-bg-surface)', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>إلغاء التحديد</button>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 12 }}>
        {filtered.map((item) => (
          <div key={item.id || item._id} style={{ border: '1px solid var(--nabd-color-border-subtle)', borderRadius: 16, padding: 14, display: 'flex', gap: 12, background: 'var(--nabd-color-bg-surface)', opacity: item.active === false ? 0.55 : 1 }}>
            <input type="checkbox" checked={selected.has(item.id)} onChange={() => item.id && toggleSelect(item.id)} title="تحديد للاعتماد الجماعي" style={{ flexShrink: 0, width: 18, height: 18, marginTop: 4 }} />
            {item.image_url && <img src={item.image_url} alt="" style={{ width: 56, height: 56, borderRadius: 12, objectFit: 'cover', flexShrink: 0 }} />}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 14 }}>{item.name_ar}</div>
              <div style={{ fontSize: 12, color: 'var(--nabd-color-text-secondary)' }}>{item.name_en} · {item.short_code || item.category || item.modality || item.body_part || ''}{tab === 'nursing' && item.duration ? ` · ${item.duration}` : ''}{tab === 'radiology' && item.modality ? ` · ${item.modality}${item.body_part ? `/${item.body_part}` : ''}` : ''}</div>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--nabd-color-text-price)', marginTop: 4 }}>{item.price} {marketCurrencyLabel()}</div>
              {(() => { const r = REVIEW[item.medical_review_status || 'pending'] || REVIEW.pending; return <span style={{ display: 'inline-block', marginTop: 6, padding: '2px 8px', borderRadius: 8, fontSize: 11, fontWeight: 700, color: r.color, background: r.bg }}>{r.label}</span>; })()}
            </div>
            {canEdit ? <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <button onClick={() => void decide(item.id, true)} style={{ padding: '6px 12px', borderRadius: 10, border: 'none', background: 'var(--nabd-color-status-success-fill)', color: 'var(--nabd-color-text-onBrand)', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>اعتماد</button>
              <button onClick={() => void decide(item.id, false)} style={{ padding: '6px 12px', borderRadius: 10, border: '1px solid var(--nabd-color-border-strong)', background: 'var(--nabd-color-status-warning-bg)', color: 'var(--nabd-color-status-warning-fg)', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>رفض</button>
              <button onClick={() => setEditing({ ...item })} style={{ padding: '6px 12px', borderRadius: 10, border: '1px solid var(--nabd-color-border-strong)', background: 'var(--nabd-color-bg-surface)', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>تعديل</button>
              {canDelete ? <button onClick={() => remove(item)} style={{ padding: '6px 12px', borderRadius: 10, border: '1px solid var(--nabd-color-status-danger-bg)', background: 'var(--nabd-color-status-danger-bg)', color: 'var(--nabd-color-status-danger-fg)', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>حذف</button> : null}
            </div> : null}
          </div>
        ))}
      </div>
      {!loading && filtered.length === 0 && <p style={{ color: 'var(--nabd-color-text-tertiary)', textAlign: 'center', marginTop: 40 }}>لا توجد أصناف مطابقة.</p>}
      </>)}

      {editing && (
        <div style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--nabd-color-bg-inverse) 50%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }}
          onClick={() => setEditing(null)}>
          <div style={{ background: 'var(--nabd-color-bg-surface)', borderRadius: 20, padding: 24, width: 'min(640px, 92%)', maxHeight: '86dvh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 16 }}>{editing.id ? 'تعديل الصنف' : 'إضافة صنف جديد'} — {tabCfg.label}</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--nabd-color-text-tertiary)', display: 'block', marginBottom: 4 }}>المراجعة الطبية والنشر</label>
                <select value={editing.medical_review_status || 'pending'} onChange={(e) => setEditing({ ...editing, medical_review_status: e.target.value })}
                  style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--nabd-color-border-subtle)', fontFamily: 'inherit' }}>
                  {Object.entries(REVIEW).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
                </select>
              </div>
              {tabCfg.fields.map((f) => (
                <div key={f.key} style={{ gridColumn: f.type === 'textarea' || f.type === 'lines' ? '1 / -1' : undefined }}>
                  <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--nabd-color-text-tertiary)', display: 'block', marginBottom: 4 }}>{f.label}</label>
                  {f.type === 'textarea' || f.type === 'lines' ? (
                    <textarea value={Array.isArray(editing[f.key]) ? editing[f.key].join('\n') : (editing[f.key] || '')} onChange={(e) => setEditing({ ...editing, [f.key]: e.target.value })}
                      dir={f.type === 'lines' ? 'auto' : undefined} rows={3} placeholder={f.label} style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--nabd-color-border-subtle)', fontFamily: 'inherit' }} />
                  ) : f.type === 'checkbox' ? (
                    <input type="checkbox" checked={editing[f.key] !== false} onChange={(e) => setEditing({ ...editing, [f.key]: e.target.checked })} />
                  ) : (
                    <input type={f.type} value={editing[f.key] ?? ''} onChange={(e) => setEditing({ ...editing, [f.key]: e.target.value })}
                      placeholder={f.label} style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--nabd-color-border-subtle)', fontFamily: 'inherit' }} />
                  )}
                </div>
              ))}
              {tab === 'nursing' && (
                <div style={{ gridColumn: '1 / -1', border: '1px solid currentColor', borderRadius: 12, padding: 12 }}>
                  <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 6 }}>نمط الحجز</label>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                    {MODES.map((m) => (
                      <button key={m.key} type="button" title={m.hint} onClick={() => setEditing({ ...editing, booking_mode: m.key })}
                        style={{ padding: '8px 14px', borderRadius: 10, border: modeOf(editing.booking_mode) === m.key ? '3px solid currentColor' : '1px solid currentColor', cursor: 'pointer', fontWeight: 700, background: 'transparent', color: 'inherit' }}>{m.label}</button>
                    ))}
                  </div>
                  {MODE_OPTIONS[modeOf(editing.booking_mode)].map((k: OptionKey) => (
                    <div key={k} style={{ marginBottom: 8 }}>
                      <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 4 }}>{OPTION_VALUES[k].label}</div>
                      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                        {OPTION_VALUES[k].values.map((v) => (
                          <label key={String(v)} style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 }}>
                            <input type="checkbox" checked={(editing.booking_options?.[k] ?? []).includes(v)} onChange={() => setEditing({ ...editing, booking_options: toggleOption(editing.booking_options, k, v) })} />
                            {OPTION_VALUES[k].names?.[String(v)] ?? v}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {editing.image_url && <img src={editing.image_url} alt="" style={{ width: 72, height: 72, borderRadius: 12, objectFit: 'cover', marginTop: 12 }} />}
            <div style={{ display: 'flex', gap: 10, marginTop: 20, justifyContent: 'flex-end' }}>
              <button onClick={() => setEditing(null)} style={{ padding: '10px 20px', borderRadius: 12, border: '1px solid var(--nabd-color-border-subtle)', background: 'var(--nabd-color-bg-surface)', cursor: 'pointer', fontWeight: 700 }}>إلغاء</button>
              <button onClick={save} disabled={saving} style={{ padding: '10px 20px', borderRadius: 12, border: 'none', background: 'var(--nabd-color-action-primary-bg)', color: 'var(--nabd-color-text-onBrand)', cursor: 'pointer', fontWeight: 700 }}>
                {saving ? 'جارٍ الحفظ…' : 'حفظ'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const btn: React.CSSProperties = { padding: '6px 12px', borderRadius: 10, border: '1px solid var(--nabd-color-border-strong)', background: 'var(--nabd-color-bg-surface)', cursor: 'pointer', fontSize: 12, fontWeight: 700 };
const btnOk: React.CSSProperties = { padding: '6px 12px', borderRadius: 10, border: 'none', background: 'var(--nabd-color-status-success-fill)', color: 'var(--nabd-color-text-onBrand)', cursor: 'pointer', fontSize: 12, fontWeight: 700 };

/* ── R6-6: insurance tab (companies + networks, same page) ─────────────── */
function InsurancePanel() {
  // PATCH /insurance/companies/:id (edit, enable/disable) needs insurance.manage; the page itself only needs catalog.read / order.read
  const canManageInsurance = useCan('insurance.manage');
  const [companies, setCompanies] = useState<any[]>([]);
  const [msg, setMsg] = useState('');
  const [form, setForm] = useState<any | null>(null);
  const [netForm, setNetForm] = useState<any | null>(null);

  const load = async () => {
    try {
      const res = await apiFetch('/insurance/companies/all');
      setCompanies(Array.isArray(res) ? res : res?.data || []);
    } catch (e: any) {
      setMsg(`فشل التحميل: ${e.message}`);
    }
  };
  useEffect(() => { void load(); }, []);

  const saveCompany = async () => {
    if (!form?.name_ar?.trim()) { setMsg('اسم الشركة مطلوب'); return; }
    try {
      if (form.id) await apiFetch(`/insurance/companies/${form.id}`, { method: 'PATCH', body: JSON.stringify({ name_ar: form.name_ar, name_en: form.name_en }) });
      else await apiFetch('/insurance/companies', { method: 'POST', body: JSON.stringify({ name_ar: form.name_ar, name_en: form.name_en, code: form.code }) });
      setForm(null);
      await load();
    } catch (e: any) {
      setMsg(`فشل الحفظ: ${e.message}`);
    }
  };

  const toggleActive = async (c: any) => {
    try {
      await apiFetch(`/insurance/companies/${c.id || c._id}`, { method: 'PATCH', body: JSON.stringify({ is_active: !c.is_active }) });
      await load();
    } catch (e: any) {
      setMsg(`فشل التغيير: ${e.message}`);
    }
  };

  const saveNetwork = async () => {
    // CreateInsuranceNetworkDto: code + name_ar + name_en are required; the tier field is tier_level.
    if (!netForm?.companyId || !netForm?.code?.trim() || !netForm?.name_ar?.trim()) { setMsg('الشركة والكود والاسم العربي مطلوبة'); return; }
    try {
      await apiFetch(`/insurance/companies/${netForm.companyId}/networks`, {
        method: 'POST',
        body: JSON.stringify({ code: netForm.code.trim(), name_ar: netForm.name_ar.trim(), name_en: (netForm.name_en || netForm.name_ar).trim(), tier_level: Number(netForm.level) || 1 }),
      });
      setNetForm(null);
      await load();
    } catch (e: any) {
      setMsg(`فشل حفظ الشبكة: ${e.message}`);
    }
  };

  const removeNetwork = async (companyId: string, networkId: string) => {
    if (!confirm('حذف هذه الشبكة؟')) return;
    try {
      await apiFetch(`/insurance/companies/${companyId}/networks/${networkId}`, { method: 'DELETE' });
      await load();
    } catch (e: any) {
      setMsg(`فشل الحذف: ${e.message}`);
    }
  };

  return (
    <div>
      {msg && <div style={{ padding: 12, borderRadius: 12, background: 'var(--nabd-color-status-success-bg)', color: 'var(--nabd-color-status-success-fg)', marginBottom: 12, fontWeight: 600 }}>{msg}</div>}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button onClick={() => setForm({ name_ar: '', name_en: '', code: '' })} style={{ padding: '8px 18px', borderRadius: 12, border: 'none', background: 'var(--nabd-color-bg-inverse)', color: 'var(--nabd-color-text-onBrand)', cursor: 'pointer', fontWeight: 700 }}>+ شركة جديدة</button>
        <button onClick={() => setNetForm({ companyId: '', code: '', name_ar: '', name_en: '', level: '1' })} style={{ padding: '8px 18px', borderRadius: 12, border: '1px solid var(--nabd-color-border-strong)', background: 'var(--nabd-color-bg-surface)', cursor: 'pointer', fontWeight: 700 }}>+ شبكة/فئة</button>
        <a href="/admin/insurance-companies" style={{ padding: '8px 18px', borderRadius: 12, color: 'var(--nabd-color-text-link)', fontWeight: 700 }}>قواعد التغطية التفصيلية ←</a>
      </div>
      <div style={{ display: 'grid', gap: 12 }}>
        {companies.map((c: any) => (
          <div key={c.id || c._id} style={{ border: '1px solid var(--nabd-color-border-subtle)', borderRadius: 16, padding: 14, background: 'var(--nabd-color-bg-surface)', opacity: c.is_active === false ? 0.55 : 1 }}>
            <div style={{ fontWeight: 800 }}>{c.name_ar} <span style={{ fontWeight: 400, color: 'var(--nabd-color-text-secondary)' }}>{c.name_en} · {c.code}</span></div>
            <div style={{ fontSize: 12, color: 'var(--nabd-color-text-secondary)', marginTop: 4 }}>
              الشبكات/الفئات: {(c.tiers || c.networks || []).map((t: any) => t.code || t.name_ar).join('، ') || '—'}
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
              {canManageInsurance ? <button onClick={() => setForm({ ...c })} style={btn}>تعديل</button> : null}
              {canManageInsurance ? <button onClick={() => void toggleActive(c)} style={btn}>{c.is_active === false ? 'تفعيل' : 'تعطيل'}</button> : null}
              <button onClick={() => setNetForm({ companyId: c.id || c._id, code: '', name_ar: '', name_en: '', level: '1' })} style={btn}>+ شبكة</button>
            </div>
            {(c.tiers || c.networks || []).length > 0 && (
              <ul style={{ marginTop: 8, fontSize: 12, color: 'var(--nabd-color-text-tertiary)' }}>
                {(c.tiers || c.networks || []).map((t: any) => (
                  <li key={t.id || t._id || t.code}>{t.code} — {t.name_ar || t.name_en || ''} <button onClick={() => void removeNetwork(c.id || c._id, t.id || t._id)} style={{ color: 'var(--nabd-color-status-danger-fg)', border: 'none', background: 'none', cursor: 'pointer' }}>حذف</button></li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
      {form && (
        <div style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--nabd-color-bg-inverse) 50%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }} onClick={() => setForm(null)}>
          <div style={{ background: 'var(--nabd-color-bg-surface)', borderRadius: 20, padding: 24, width: 'min(480px, 92%)', maxHeight: '90dvh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 12 }}>{form.id || form._id ? 'تعديل شركة' : 'شركة جديدة'}</h2>
            <input value={form.name_ar || ''} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} placeholder="الاسم (عربي)" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--nabd-color-border-subtle)', marginBottom: 8, fontFamily: 'inherit' }} />
            <input value={form.name_en || ''} onChange={(e) => setForm({ ...form, name_en: e.target.value })} placeholder="Name (en)" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--nabd-color-border-subtle)', marginBottom: 8, fontFamily: 'inherit' }} />
            {!form.id && !form._id && <input value={form.code || ''} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="الكود" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--nabd-color-border-subtle)', marginBottom: 8, fontFamily: 'inherit' }} />}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setForm(null)} style={btn}>إلغاء</button>
              <button onClick={saveCompany} style={btnOk}>حفظ</button>
            </div>
          </div>
        </div>
      )}
      {netForm && (
        <div style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--nabd-color-bg-inverse) 50%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }} onClick={() => setNetForm(null)}>
          <div style={{ background: 'var(--nabd-color-bg-surface)', borderRadius: 20, padding: 24, width: 'min(480px, 92%)', maxHeight: '90dvh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 12 }}>شبكة/فئة جديدة</h2>
            <select value={netForm.companyId} onChange={(e) => setNetForm({ ...netForm, companyId: e.target.value })} style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--nabd-color-border-subtle)', marginBottom: 8, fontFamily: 'inherit' }}>
              <option value="">— الشركة —</option>
              {companies.map((c: any) => <option key={c.id || c._id} value={c.id || c._id}>{c.name_ar}</option>)}
            </select>
            <input value={netForm.code} onChange={(e) => setNetForm({ ...netForm, code: e.target.value })} placeholder="الكود" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--nabd-color-border-subtle)', marginBottom: 8, fontFamily: 'inherit' }} />
            <input value={netForm.name_ar} onChange={(e) => setNetForm({ ...netForm, name_ar: e.target.value })} placeholder="الاسم (عربي)" style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--nabd-color-border-subtle)', marginBottom: 8, fontFamily: 'inherit' }} />
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setNetForm(null)} style={btn}>إلغاء</button>
              <button onClick={saveNetwork} style={btnOk}>حفظ</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
