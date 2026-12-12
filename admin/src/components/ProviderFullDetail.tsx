import React, { useState, useEffect } from 'react';
import { fetchWithAdminGuard } from '@/utils/api';
import { DataTable, type LooseRow } from '@/components/DataTable';
import { useCan } from '@/components/AdminGuard';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import PharmacyOwnDeliveryAdmin from '@/components/PharmacyOwnDeliveryAdmin';
import { licenceProblemLabel, licenceReviewView } from '@/components/licence-review-labels';
import { marketCurrencyLabel } from '../lib/market-switch';

const DAY_AR: Record<string, string> = {
  SUN: 'الأحد', MON: 'الاثنين', TUE: 'الثلاثاء', WED: 'الأربعاء',
  THU: 'الخميس', FRI: 'الجمعة', SAT: 'السبت',
};

/** Resolve a storage object UUID (or passthrough an http/data URL) to a viewable URL. */
type UrlCacheEntry = { url: string | null; expiresAt: number };
const urlCache = new Map<string, UrlCacheEntry>();
// Signed delivery URLs are valid for five minutes server-side. Cache them for
// four minutes at most so an already-rendered page cannot keep handing out a
// URL after it has expired; failures are only cached briefly.
const SIGNED_URL_CACHE_MS = 4 * 60_000;
const FALLBACK_URL_CACHE_MS = 15 * 60_000;
const FAILED_URL_CACHE_MS = 30_000;

function cacheStorageUrl(id: string, url: string | null, ttlMs: number) {
  urlCache.set(id, { url, expiresAt: Date.now() + ttlMs });
  return url;
}

export async function resolveStorageUrl(idOrUrl?: string | null): Promise<string | null> {
  if (!idOrUrl) return null;
  if (/^(https?:)?\/\//i.test(idOrUrl) || idOrUrl.startsWith('data:')) return idOrUrl;
  const cached = urlCache.get(idOrUrl);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  if (cached) urlCache.delete(idOrUrl);
  try {
    // Prefer a signed delivery URL — private Cloudinary assets (provider photos,
    // clinic galleries, KYC docs) 401 on their raw external_url.
    const sres = await fetchWithAdminGuard(`/api/admin/storage/${idOrUrl}/signed-url`);
    if (sres.ok) {
      const sd = await sres.json();
      if (sd.url) {
        const serverTtlMs = Number(sd.expires_in) > 60 ? (Number(sd.expires_in) - 60) * 1000 : SIGNED_URL_CACHE_MS;
        return cacheStorageUrl(idOrUrl, sd.url, Math.min(SIGNED_URL_CACHE_MS, serverTtlMs));
      }
    }
    const res = await fetchWithAdminGuard(`/api/admin/storage/${idOrUrl}`);
    if (!res.ok) return cacheStorageUrl(idOrUrl, null, FAILED_URL_CACHE_MS);
    const d = await res.json();
    const u = d.external_url || (d.data_base64 ? `data:${d.mime || 'application/octet-stream'};base64,${d.data_base64}` : null);
    return cacheStorageUrl(idOrUrl, u, u ? FALLBACK_URL_CACHE_MS : FAILED_URL_CACHE_MS);
  } catch {
    return cacheStorageUrl(idOrUrl, null, FAILED_URL_CACHE_MS);
  }
}

export function StorageImage({ id, alt, className }: { id?: string | null; alt?: string; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setSrc(null); setFailed(false);
    resolveStorageUrl(id).then(u => { if (alive) { if (u) setSrc(u); else setFailed(true); } });
    return () => { alive = false; };
  }, [id]);
  if (!id) return null;
  if (failed) return <span className="text-xs text-red-400">تعذر تحميل الملف</span>;
  if (!src) return <span className="inline-block h-20 w-20 bg-gray-100 animate-pulse rounded border border-gray-200" />;
  return (
    <a href={src} target="_blank" rel="noreferrer">
      <img src={src} alt={alt || 'ملف مرفوع'} className={className || 'h-20 w-20 object-cover rounded border border-gray-300'} />
    </a>
  );
}

export function StorageFileLink({ id, label }: { id?: string | null; label: string }) {
  const [href, setHref] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    resolveStorageUrl(id).then(u => { if (alive) { if (u) setHref(u); else setFailed(true); } });
    return () => { alive = false; };
  }, [id]);
  if (!id) return null;
  if (failed) return <span className="text-xs bg-red-50 text-red-500 border border-red-200 rounded px-2 py-1">{label} (تعذر التحميل)</span>;
  if (!href) return <span className="text-xs bg-gray-50 text-gray-400 border border-gray-200 rounded px-2 py-1">{label}…</span>;
  return <a href={href} target="_blank" rel="noreferrer" className="text-xs bg-blue-50 text-blue-700 border border-blue-200 rounded px-2 py-1 underline">{label}</a>;
}

function Field({ label, value, mono, bool, span }: { label: string; value: any; mono?: boolean; bool?: boolean; span?: boolean }) {
  let display: string;
  if (bool) display = value ? 'نعم' : 'لا';
  else if (Array.isArray(value)) display = value.length ? value.map(v => (typeof v === 'object' && v !== null) ? JSON.stringify(v) : String(v)).join('، ') : '—';
  else if (value !== null && typeof value === 'object') display = JSON.stringify(value);
  else if (value === null || value === undefined || value === '') display = '—';
  else display = String(value);
  return (
    <div className={`space-y-1 ${span ? 'col-span-2' : ''}`}>
      <label className="text-sm font-bold text-gray-500">{label}</label>
      <p className={`text-gray-800 break-words ${mono ? 'font-mono text-sm' : ''}`}>{display}</p>
    </div>
  );
}

function Section({ title, children, tone = 'slate' }: { title: string; children: React.ReactNode; tone?: 'slate' | 'teal' | 'amber' | 'indigo' | 'success' | 'warning' }) {
  const tones = { slate: 'bg-slate-700', teal: 'bg-teal-700', amber: 'bg-amber-600', indigo: 'bg-indigo-700', success: 'bg-[var(--nabd-color-status-success-fill)]', warning: 'bg-[var(--nabd-color-status-warning-fg)]' };
  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden">
      <div className={`${tones[tone]} text-white px-4 py-2.5 font-bold text-sm`}>{title}</div>
      <div className="p-4 bg-white space-y-4">{children}</div>
    </div>
  );
}

const REVIEW_LABELS: Record<string, { label: string; cls: string }> = {
  approved: { label: 'معتمد', cls: 'bg-green-100 text-green-700' },
  rejected: { label: 'مرفوض', cls: 'bg-red-100 text-red-700' },
  needs_replacement: { label: 'يحتاج إعادة', cls: 'bg-amber-100 text-amber-700' },
  under_review: { label: 'قيد المراجعة', cls: 'bg-blue-100 text-blue-700' },
  pending: { label: 'قيد المراجعة', cls: 'bg-blue-100 text-blue-700' },
};

function ReviewBadge({ status }: { status?: string }) {
  const r = REVIEW_LABELS[String(status || 'pending')] || REVIEW_LABELS.pending;
  return <span className={`text-xs px-2 py-1 rounded font-bold ${r.cls}`}>{r.label}</span>;
}

/** Keys rendered explicitly below — everything else on the onboarding record is
 *  dumped automatically in the catch-all section so NO entered field is hidden. */
const RENDERED_ONBOARDING_KEYS = new Set([
  'id', 'account_id', 'user_id', 'type', 'status', 'name_ar', 'name_en',
  'license_number', 'moh_license_number', 'scfhs_license_number', 'sfda_license_number',
  'cr_number', 'tax_number', 'iban', 'bank_account_name',
  'city', 'district', 'address', 'location', 'bio',
  'specialty', 'sub_specialties', 'academic_degree', 'years_experience', 'languages', 'gender_pref',
  'consultation_modes', 'price_clinic', 'price_online', 'price_home',
  'home_visit_supported', 'coverage_radius_km', 'accepts_cash',
  'accepts_insurance', 'accepted_insurance', 'insurance_clinic', 'insurance_online', 'insurance_home',
  'has_insurance_officer', 'insurance_contracts', 'working_hours',
  'signature_url', 'signer_name', 'signer_role', 'license_documents', 'clinic_images',
  'enabled_categories', 'test_categories', 'pricingModel', 'nursing_services', 'equipment_list',
  'rx_dispensing', 'otc_selling', 'has_own_delivery', 'has_own_drivers', 'delivery_mode',
  'max_delivery_radius_km', 'express_delivery',
  'doctors_roster', 'lab_roster', 'radiology_roster', 'nursing_roster',
  'license_status', 'license_verified', 'commission_rate', 'commission_cash_pct', 'commission_insurance_pct', 'onboarding_step', 'onboarding_completed',
  'createdAt', 'updatedAt',
  'display_name_ar', 'display_name_en', 'gender', 'national_id', 'profile_photo', 'logo', 'legal_name',
  'schedule_clinic', 'schedule_video', 'schedule_home', 'home_visit_radius_km',
  'clinic_duration', 'video_duration', 'home_transport_fee', 'home_transport_price',
  'vacation_date', 'registration_steps',
  // internal/system fields — not user-entered data
  '_id', '__v', 'is_deleted', 'deleted_at', 'created_by', 'updated_by', 'slug',
  'rating', 'reviews_count', 'rating_avg', 'rating_count', 'verification_logs',
]);

function genericValue(v: any): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'نعم' : 'لا';
  if (Array.isArray(v)) return v.length ? v.map(x => (typeof x === 'object' && x !== null) ? JSON.stringify(x) : String(x)).join('، ') : '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function HoursTable({ rows }: { rows: LooseRow[] }) {
  return (
    <DataTable
      dense
      className="rounded-lg shadow-none"
      rows={rows.map((h, i) => ({ h, i }))}
      getRowKey={({ i }) => String(i)}
      columns={[
        { key: 'day', header: 'اليوم', className: 'font-bold text-gray-700', render: ({ h }) => DAY_AR[String(h.day || '').toUpperCase()] || h.day },
        { key: 'am', header: 'الفترة الصباحية', className: 'font-mono text-gray-600', render: ({ h }) => <span dir="ltr">{h.closed ? '—' : `${h.open || ''} - ${h.close || ''}`}</span> },
        { key: 'pm', header: 'الفترة المسائية', className: 'font-mono text-gray-600', render: ({ h }) => <span dir="ltr">{!h.closed && (h.open_evening || h.close_evening) ? `${h.open_evening || ''} - ${h.close_evening || ''}` : '—'}</span> },
        { key: 'state', header: 'الحالة', render: ({ h }) => (h.closed ? <span className="text-red-500 text-xs font-bold">مغلق</span> : <span className="text-green-600 text-xs font-bold">مفتوح</span>) },
      ]}
    />
  );
}

export default function ProviderFullDetail({ detail, accountId }: { detail: any; accountId?: string }) {
  const ob: any = detail?.onboarding || {};
  const prof: any = detail?.profile || {};
  const acc: any = detail?.account || {};
  const bank: any = detail?.bank || {};
  const docs: any[] = detail?.documents || [];
  const cid = accountId || acc.id || ob.account_id;

  // B-4: each licence document is decided on its own (approve, or reject with a reason).
  const [docStatus, setDocStatus] = useState<Record<string, { status: string; note?: string }>>({});
  const [docBusy, setDocBusy] = useState<string | null>(null);
  // Document decisions need facility.edit (provider admin controller).
  const canReviewDocs = useCan('facility.edit');
  // A rejection asks for its reason (shown to the provider) in the shared confirm dialog, not the browser prompt: no focus trap, no keyboard, unstyled.
  const [rejectFor, setRejectFor] = useState<string | null>(null);
  const [rejectText, setRejectText] = useState('');
  const [rejectError, setRejectError] = useState('');
  const reviewDoc = (docId: string, decision: 'approve' | 'reject') => {
    if (!cid) return;
    if (decision === 'reject') { setRejectText(''); setRejectError(''); setRejectFor(docId); return; }
    void sendDocDecision(docId, 'approve', '');
  };
  const confirmReject = () => {
    if (!rejectFor) return;
    if (rejectText.trim().length < 5) { setRejectError('اكتب سبباً واضحاً (5 أحرف على الأقل).'); return; }
    const docId = rejectFor;
    setRejectFor(null);
    void sendDocDecision(docId, 'reject', rejectText.trim());
  };
  const sendDocDecision = async (docId: string, decision: 'approve' | 'reject', reason: string) => {
    setDocBusy(docId);
    try {
      const res = await fetchWithAdminGuard(`/api/admin/admin/providers/${cid}/documents/${docId}/${decision}`, {
        method: 'POST', body: JSON.stringify(decision === 'reject' ? { reason } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { alert('تعذر حفظ القرار: ' + (data?.message || res.status)); return; }
      setDocStatus((prev) => ({ ...prev, [docId]: { status: data?.review_status || (decision === 'approve' ? 'approved' : 'rejected'), note: reason || undefined } }));
    } catch {
      alert('تعذر الاتصال بالخادم.');
    } finally {
      setDocBusy(null);
    }
  };

  const [contractMeta, setContractMeta] = useState<any | null>(null);
  const [contractState, setContractState] = useState<'loading' | 'ready' | 'none' | 'error'>('loading');
  const [contractBusy, setContractBusy] = useState(false);

  // A4-ADM-10: the provider image processor has admin maintenance endpoints
  // (reprocess, replace, retry failed jobs, processing logs) that no console
  // surface called. They live here, next to the images they operate on.
  const [imageBusy, setImageBusy] = useState<'reprocess' | 'retry' | 'replace' | 'logs' | null>(null);
  const [imageNotice, setImageNotice] = useState('');
  const [imageError, setImageError] = useState('');
  const [imageLogs, setImageLogs] = useState<any[] | null>(null);
  const [replacement, setReplacement] = useState<{ data_base64: string; mime: string; name: string } | null>(null);

  const runImageAction = async (action: 'reprocess' | 'retry') => {
    if (!cid) return;
    setImageBusy(action); setImageNotice(''); setImageError('');
    try {
      const path = action === 'reprocess' ? 'reprocess-image' : 'retry-image-jobs';
      const res = await fetchWithAdminGuard(`/api/admin/admin/providers/${cid}/${path}`, { method: 'POST', body: JSON.stringify({}) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      setImageNotice(action === 'reprocess'
        ? 'أُعيدت جدولة معالجة آخر صورة مرفوعة.'
        : `أُعيدت جدولة ${Number(data?.retriedCount || 0)} مهمة صورة فاشلة.`);
    } catch (e: any) {
      setImageError(`تعذر تنفيذ صيانة الصورة: ${e?.message || 'خطأ غير معروف'}`);
    } finally {
      setImageBusy(null);
    }
  };

  const loadImageLogs = async () => {
    if (!cid) return;
    setImageBusy('logs'); setImageError('');
    try {
      const res = await fetchWithAdminGuard(`/api/admin/admin/providers/${cid}/image-logs`);
      const data = await res.json().catch(() => []);
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      setImageLogs(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setImageError(`تعذر تحميل سجل معالجة الصور: ${e?.message || 'خطأ غير معروف'}`);
    } finally {
      setImageBusy(null);
    }
  };

  const chooseReplacement = (file: File | null) => {
    setReplacement(null); setImageError('');
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setImageError('اختر صورة JPEG أو PNG أو WebP.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setImageError('تعذرت قراءة ملف الصورة.');
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      if (comma < 0) { setImageError('تعذرت قراءة ملف الصورة.'); return; }
      setReplacement({ data_base64: result.slice(comma + 1), mime: file.type, name: file.name });
    };
    reader.readAsDataURL(file);
  };

  const replaceImage = async () => {
    if (!cid || !replacement) return;
    setImageBusy('replace'); setImageNotice(''); setImageError('');
    try {
      const res = await fetchWithAdminGuard(`/api/admin/admin/providers/${cid}/replace-image`, {
        method: 'POST', body: JSON.stringify({ data_base64: replacement.data_base64, mime: replacement.mime }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      setReplacement(null);
      setImageNotice('استُبدلت الصورة وأُضيفت إلى قائمة المعالجة.');
    } catch (e: any) {
      setImageError(`تعذر استبدال الصورة: ${e?.message || 'خطأ غير معروف'}`);
    } finally {
      setImageBusy(null);
    }
  };

  // The facts of the signed contract (no PDF): shown as soon as the page opens.
  useEffect(() => {
    if (!cid) return;
    let live = true;
    setContractState('loading');
    fetchWithAdminGuard(`/api/admin/provider-onboarding/admin/contracts/${cid}/meta`)
      .then(async (res) => {
        if (!live) return;
        if (res.status === 404) { setContractMeta(null); setContractState('none'); return; }
        if (!res.ok) { setContractState('error'); return; }
        setContractMeta(await res.json());
        setContractState('ready');
      })
      .catch(() => { if (live) setContractState('error'); });
    return () => { live = false; };
  }, [cid]);

  /** Fetches the stored signed PDF of one language; `view` opens it in a new tab, otherwise it is downloaded. */
  const openContract = async (mode: 'view' | 'download', lang: 'ar' | 'en' = 'ar') => {
    if (!cid) return;
    setContractBusy(true);
    try {
      const res = await fetchWithAdminGuard(`/api/admin/provider-onboarding/admin/contracts/${cid}?lang=${lang}`);
      if (!res.ok) throw new Error('no_contract');
      const data = await res.json();
      const bytes = Uint8Array.from(atob(data.pdf_base64), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      if (mode === 'view') {
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        const a = document.createElement('a');
        a.href = url; a.download = `contract-${cid}-${lang}.pdf`; a.click();
        URL.revokeObjectURL(url);
      }
    } catch {
      alert('تعذر تحميل العقد.');
    } finally {
      setContractBusy(false);
    }
  };
  const hasEnglishContract = Array.isArray(contractMeta?.languages) && contractMeta.languages.includes('en');

  const hasOnboarding = !!detail?.onboarding;
  const extraKeys = Object.keys(ob).filter(k => !RENDERED_ONBOARDING_KEYS.has(k));
  const hours: any[] = Array.isArray(ob.working_hours) ? ob.working_hours : [];
  const rosterBlocks: Array<[string, any[]]> = [
    ['طاقم الأطباء', ob.doctors_roster], ['طاقم المختبر', ob.lab_roster],
    ['طاقم الأشعة', ob.radiology_roster], ['طاقم التمريض', ob.nursing_roster],
  ].filter(([, v]) => Array.isArray(v) && v.length > 0) as any;

  const licenceReview = licenceReviewView(detail?.licence_review);

  return (
    <div className="space-y-6">
      {/* ═══ 0) اكتمال ملف الترخيص — ما يمنع القبول قبل الضغط على اعتماد ═══ */}
      {licenceReview && (
        <Section title="اكتمال ملف الترخيص" tone={licenceReview.complete ? 'success' : 'warning'}>
          {licenceReview.complete ? (
            <p className="text-sm font-bold text-[var(--nabd-color-status-success-fg)]">ملف الترخيص مكتمل: رقم الترخيص مسجل، والمستندات المطلوبة مرفوعة وغير مرفوضة، ولا يوجد ترخيص منتهٍ. يبقى الحكم على أصالة المستندات نفسها لمراجعتك للملفات أدناه.</p>
          ) : (
            <div className="space-y-2">
              <p className="text-sm font-bold text-[var(--nabd-color-status-danger-fg)]">لا يمكن اعتماد هذا المزود أو إظهاره للمرضى قبل إصلاح ما يلي (الاعتماد سيرفض بنفس القائمة):</p>
              <ul className="list-disc pr-5 space-y-1">
                {licenceReview.problems.map((code) => (
                  <li key={code} className="text-sm text-[var(--nabd-color-status-danger-fg)]">{licenceProblemLabel(code)}</li>
                ))}
              </ul>
            </div>
          )}
          {licenceReview.requiredDocuments.length > 0 && (
            <div>
              <label className="text-sm font-bold text-gray-500 block mb-2">المستندات المطلوبة لهذا النوع</label>
              <div className="flex flex-wrap gap-2">
                {licenceReview.requiredDocuments.map((d) => (
                  <span key={d} className="text-xs bg-slate-100 border border-slate-300 rounded px-2 py-1 font-mono" dir="ltr">{d}</span>
                ))}
              </div>
            </div>
          )}
        </Section>
      )}

      {/* ═══ 1) الحساب ═══ */}
      <Section title="بيانات الحساب" tone="slate">
        <div className="grid grid-cols-2 gap-4">
          <Field label="البريد الإلكتروني" value={acc.email} mono />
          <Field label="رقم الجوال" value={acc.phone_e164} mono />
          <Field label="نوع المزود" value={acc.provider_type || ob.type} />
          <Field label="حالة الحساب" value={acc.status || ob.status} />
          <Field label="البريد مؤكد" value={acc.email_verified} bool />
          <Field label="آخر تسجيل دخول" value={acc.last_login_at ? String(acc.last_login_at).slice(0, 19).replace('T', ' ') : null} mono />
          <Field label="تاريخ إنشاء الحساب" value={(acc.createdAt || ob.createdAt) ? String(acc.createdAt || ob.createdAt).slice(0, 19).replace('T', ' ') : null} mono />
          <Field label="تاريخ الاعتماد" value={acc.approved_at ? String(acc.approved_at).slice(0, 19).replace('T', ' ') : null} mono />
          {acc.rejection_reason && <Field label="سبب الرفض" value={acc.rejection_reason} span />}
        </div>
        {Array.isArray(acc.status_history) && acc.status_history.length > 0 && (
          <div>
            <label className="text-sm font-bold text-gray-500 block mb-2">سجل حالات الحساب</label>
            <div className="space-y-1">
              {acc.status_history.map((h: any, i: number) => (
                <div key={i} className="text-xs text-gray-600 bg-slate-50 border border-gray-200 rounded px-3 py-2 flex flex-wrap gap-2">
                  <span className="font-bold">{h.from} ← {h.to}</span>
                  <span className="text-gray-400">{h.at ? String(h.at).slice(0, 19).replace('T', ' ') : ''}</span>
                  {h.note && <span>— {h.note}</span>}
                </div>
              ))}
            </div>
          </div>
        )}
      </Section>

      {/* ═══ 2) الملف التجاري (provider account profile) ═══ */}
      {detail?.profile && (
        <Section title="الملف التجاري" tone="indigo">
          <div className="grid grid-cols-2 gap-4">
            <Field label="الاسم المعروض (عربي)" value={prof.display_name_ar} />
            <Field label="الاسم المعروض (إنجليزي)" value={prof.display_name_en} />
            <Field label="الاسم التجاري" value={prof.business_name} />
            <Field label="الاسم القانوني" value={prof.legal_name} />
            <Field label="رقم الترخيص الطبي" value={prof.medical_license_number} mono />
            <Field label="ترخيص المنشأة" value={prof.facility_license_number} mono />
            <Field label="السجل التجاري" value={prof.commercial_registration_number} mono />
            <Field label="الرقم الضريبي" value={prof.tax_number} mono />
            <Field label="سنة التأسيس" value={prof.established_year} />
            <Field label="سنوات الخبرة" value={prof.years_of_experience} />
            <Field label="الموقع الإلكتروني" value={prof.website} mono />
            <Field label="عمولة الكاش %" value={prof.commission_cash_pct ?? prof.commission_rate} />
            <Field label="عمولة التأمين %" value={prof.commission_insurance_pct ?? prof.commission_rate} />
            <Field label="اكتمال الملف %" value={prof.profile_completeness} />
            <Field label="الوحدات المفعّلة" value={prof.enabled_modules} span />
            {prof.description_ar && <Field label="الوصف (عربي)" value={prof.description_ar} span />}
            {prof.description_en && <Field label="الوصف (إنجليزي)" value={prof.description_en} span />}
          </div>
          {Array.isArray(prof.phones) && prof.phones.length > 0 && (
            <div>
              <label className="text-sm font-bold text-gray-500 block mb-2">أرقام التواصل</label>
              <div className="flex flex-wrap gap-2">
                {prof.phones.map((p: any, i: number) => (
                  <span key={i} className="text-xs bg-slate-100 border border-slate-300 rounded px-2 py-1 font-mono" dir="ltr">
                    {typeof p === 'object' ? `${p.number || p.phone || JSON.stringify(p)}${p.label ? ` (${p.label})` : ''}` : String(p)}
                  </span>
                ))}
              </div>
            </div>
          )}
          {(prof.address || prof.geo) && (
            <div className="grid grid-cols-2 gap-4">
              {prof.address && <Field label="العنوان التفصيلي" value={prof.address} span />}
              {prof.geo?.lat != null && (
                <div className="space-y-1 col-span-2">
                  <label className="text-sm font-bold text-gray-500">الإحداثيات</label>
                  <a className="text-teal-700 underline text-sm font-mono" target="_blank" rel="noreferrer" href={`https://maps.google.com/?q=${prof.geo.lat},${prof.geo.lng}`}>
                    {prof.geo.lat}, {prof.geo.lng}
                  </a>
                </div>
              )}
            </div>
          )}
          {(prof.profile_image_id || prof.cover_image_id) && (
            <div>
              <label className="text-sm font-bold text-gray-500 block mb-2">صور الملف</label>
              <div className="flex flex-wrap gap-2">
                {prof.profile_image_id && <StorageImage id={prof.profile_image_id} alt="صورة الملف" />}
                {prof.cover_image_id && <StorageImage id={prof.cover_image_id} alt="صورة الغلاف" className="h-20 w-40 object-cover rounded border border-gray-300" />}
              </div>
            </div>
          )}
        </Section>
      )}

      {/* ═══ 3) ملف التسجيل الكامل (onboarding) ═══ */}
      {hasOnboarding && (
        <>
          <Section title="بيانات التسجيل — الأساسية" tone="teal">
            <div className="grid grid-cols-2 gap-4">
              <Field label="الاسم (عربي)" value={ob.name_ar} />
              <Field label="الاسم (إنجليزي)" value={ob.name_en} />
              <Field label="الاسم الرسمي الكامل (الأوراق الرسمية)" value={ob.legal_name} />
              <Field label="الاسم المعروض للمستخدمين (عربي)" value={ob.display_name_ar} />
              <Field label="الاسم المعروض للمستخدمين (إنجليزي)" value={ob.display_name_en} />
              <Field label="الجنس" value={ob.gender === 'male' ? 'ذكر' : ob.gender === 'female' ? 'أنثى' : ob.gender} />
              <Field label="رقم الهوية الوطنية / الإقامة" value={ob.national_id} mono />
              <Field label="المدينة" value={ob.city} />
              <Field label="الحي" value={ob.district} />
              <Field label="العنوان" value={ob.address} span />
              <Field label="رقم الترخيص" value={ob.license_number || ob.moh_license_number || ob.scfhs_license_number || ob.sfda_license_number} mono />
              <Field label="حالة الترخيص" value={ob.license_status} />
              <Field label="السجل التجاري" value={ob.cr_number} mono />
              <Field label="الرقم الضريبي" value={ob.tax_number} mono />
              <Field label="الترخيص موثّق" value={ob.license_verified} bool />
              <Field label="اكتمل التسجيل" value={ob.onboarding_completed} bool />
              {ob.bio && <Field label="نبذة تعريفية" value={ob.bio} span />}
              {ob.location?.lat != null && (
                <div className="space-y-1 col-span-2">
                  <label className="text-sm font-bold text-gray-500">الموقع الجغرافي</label>
                  <a className="text-teal-700 underline text-sm font-mono" target="_blank" rel="noreferrer" href={`https://maps.google.com/?q=${ob.location.lat},${ob.location.lng}`}>
                    {ob.location.lat}, {ob.location.lng}
                  </a>
                </div>
              )}
            </div>
          </Section>

          <Section title="البيانات المهنية والخدمات والأسعار" tone="teal">
            <div className="grid grid-cols-2 gap-4">
              <Field label="التخصص" value={ob.specialty} />
              <Field label="التخصصات الفرعية" value={ob.sub_specialties} />
              <Field label="الدرجة العلمية" value={ob.academic_degree} />
              <Field label="سنوات الخبرة" value={ob.years_experience} />
              <Field label="اللغات" value={ob.languages} />
              <Field label="تفضيل جنس المريض" value={ob.gender_pref} />
              <Field label="أنماط الاستشارة" value={ob.consultation_modes} span />
              <Field label="سعر الكشف بالعيادة" value={ob.price_clinic != null ? `${ob.price_clinic} ${marketCurrencyLabel()}` : null} />
              <Field label="سعر الاستشارة عن بعد" value={ob.price_online != null ? `${ob.price_online} ${marketCurrencyLabel()}` : null} />
              <Field label="سعر الزيارة المنزلية" value={ob.price_home != null ? `${ob.price_home} ${marketCurrencyLabel()}` : null} />
              <Field label="يدعم الزيارة المنزلية" value={ob.home_visit_supported ?? (Array.isArray(ob.consultation_modes) && ob.consultation_modes.includes('home'))} bool />
              <Field label="نطاق الزيارة المنزلية (كم)" value={ob.home_visit_radius_km} />
              <Field label="مدة الكشف بالعيادة (دقيقة)" value={ob.clinic_duration} />
              <Field label="مدة الاستشارة عن بعد (دقيقة)" value={ob.video_duration} />
              <Field label="رسوم مواصلات الزيارة المنزلية" value={ob.home_transport_fee} bool />
              {ob.home_transport_fee && <Field label="سعر المواصلات" value={ob.home_transport_price != null ? `${ob.home_transport_price} ${marketCurrencyLabel()}` : null} />}
              {ob.vacation_date && <Field label="إجازة حتى" value={ob.vacation_date} />}
              <Field label="نطاق التغطية (كم)" value={ob.coverage_radius_km} />
              <Field label="يقبل الدفع النقدي" value={ob.accepts_cash} bool />
              <Field label="عمولة الكاش %" value={ob.commission_cash_pct ?? ob.commission_rate} />
              <Field label="عمولة التأمين %" value={ob.commission_insurance_pct ?? ob.commission_rate} />
            </div>
          </Section>

          {hours.length > 0 && (
            <Section title="مواعيد العمل — العيادة / المنشأة" tone="teal">
              <div className="overflow-x-auto">
                <HoursTable rows={hours} />
              </div>
            </Section>
          )}

          {[['schedule_video', 'مواعيد الاستشارات الأونلاين'], ['schedule_home', 'مواعيد الزيارات المنزلية']].map(([key, title]) => {
            const rows: any[] = Array.isArray(ob[key]) ? ob[key] : [];
            if (!rows.length) return null;
            return (
              <Section key={key} title={title as string} tone="teal">
                <div className="overflow-x-auto">
                  <HoursTable rows={rows} />
                </div>
              </Section>
            );
          })}

          <Section title="التأمين" tone="teal">
            <div className="grid grid-cols-2 gap-4">
              <Field label="يقبل التأمين" value={ob.accepts_insurance} bool />
              <Field label="لديه مسؤول تأمين" value={ob.has_insurance_officer} bool />
              <Field label="تأمين — عيادة" value={ob.insurance_clinic} bool />
              <Field label="تأمين — عن بعد" value={ob.insurance_online} bool />
              <Field label="تأمين — منزلي" value={ob.insurance_home} bool />
            </div>
            {Array.isArray(ob.accepted_insurance) && ob.accepted_insurance.length > 0 && (
              <div>
                <label className="text-sm font-bold text-gray-500 block mb-2">شركات التأمين المقبولة</label>
                <div className="flex flex-wrap gap-2">
                  {ob.accepted_insurance.map((c: any, i: number) => (
                    <span key={i} className="text-xs bg-teal-50 text-teal-800 border border-teal-200 rounded px-2 py-1 font-bold">
                      {typeof c === 'object' ? (c.name_ar || c.name || c.id || JSON.stringify(c)) : String(c)}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {Array.isArray(ob.insurance_contracts) && ob.insurance_contracts.length > 0 && (
              <div>
                <label className="text-sm font-bold text-gray-500 block mb-2">عقود التأمين</label>
                <div className="space-y-1">
                  {ob.insurance_contracts.map((c: any, i: number) => (
                    <p key={i} className="text-xs text-gray-600 bg-slate-50 border border-gray-200 rounded px-3 py-2 break-all" dir="ltr">{genericValue(c)}</p>
                  ))}
                </div>
              </div>
            )}
          </Section>

          {(acc.provider_type || ob.type) === 'pharmacy' && cid ? <PharmacyOwnDeliveryAdmin accountId={String(cid)} cityCode={typeof prof.address?.city === 'string' ? prof.address.city : undefined} /> : null}

          {/* النوع-المحدد: صيدلية/معمل/أشعة/تمريض/إسعاف */}
          {(ob.enabled_categories?.length > 0 || ob.test_categories?.length > 0 || ob.pricingModel?.length > 0 ||
            ob.nursing_services?.length > 0 || ob.equipment_list?.length > 0 || rosterBlocks.length > 0 ||
            ob.rx_dispensing || ob.otc_selling || ob.has_own_delivery || ob.has_own_drivers || ob.express_delivery) && (
            <Section title="تفاصيل الخدمات الخاصة بنوع المزود" tone="teal">
              <div className="grid grid-cols-2 gap-4">
                <Field label="صرف أدوية وصفية (Rx)" value={ob.rx_dispensing} bool />
                <Field label="بيع أدوية بدون وصفة (OTC)" value={ob.otc_selling} bool />
                <Field label="توصيل خاص" value={ob.has_own_delivery} bool />
                <Field label="سائقون خاصون" value={ob.has_own_drivers} bool />
                <Field label="نمط التوصيل" value={ob.delivery_mode} />
                <Field label="أقصى نطاق توصيل (كم)" value={ob.max_delivery_radius_km} />
                <Field label="توصيل سريع" value={ob.express_delivery} bool />
                <Field label="فئات مفعّلة" value={ob.enabled_categories} span />
                <Field label="فئات التحاليل" value={ob.test_categories} span />
                <Field label="نماذج التسعير" value={ob.pricingModel} span />
                <Field label="خدمات التمريض" value={ob.nursing_services} span />
                <Field label="قائمة المعدات" value={ob.equipment_list} span />
              </div>
              {rosterBlocks.map(([title, roster]) => (
                <div key={title as string}>
                  <label className="text-sm font-bold text-gray-500 block mb-2">{title} ({(roster as any[]).length})</label>
                  <div className="space-y-1">
                    {(roster as any[]).map((m: any, i: number) => (
                      <p key={i} className="text-xs text-gray-600 bg-slate-50 border border-gray-200 rounded px-3 py-2 break-all" dir="ltr">{genericValue(m)}</p>
                    ))}
                  </div>
                </div>
              ))}
            </Section>
          )}
        </>
      )}

      {/* ═══ 4) الحساب البنكي ═══ */}
      <Section title="الحساب البنكي" tone="slate">
        <div className="grid grid-cols-2 gap-4">
          <Field label="IBAN" value={bank.iban || ob.iban} mono />
          <Field label="اسم صاحب الحساب" value={bank.holder_name || ob.bank_account_name} />
          <Field label="اسم البنك" value={bank.bank_name} />
          <Field label="كود البنك" value={bank.bank_code} mono />
          <Field label="الرقم الضريبي (VAT)" value={bank.vat_number} mono />
          {bank.review_status && (
            <div className="space-y-1">
              <label className="text-sm font-bold text-gray-500">حالة مراجعة الحساب</label>
              <div><ReviewBadge status={bank.review_status} /></div>
            </div>
          )}
        </div>
        {bank.iban_letter_storage_id && (
          <div>
            <label className="text-sm font-bold text-gray-500 block mb-2">خطاب الآيبان</label>
            <StorageFileLink id={bank.iban_letter_storage_id} label="تحميل خطاب الآيبان" />
          </div>
        )}
      </Section>

      {/* ═══ 5) المستندات والصور ═══ */}
      <Section title="المستندات والصور المرفوعة" tone="slate">
        {(ob.profile_photo || ob.logo) && (
          <div>
            <label className="text-sm font-bold text-gray-500 block mb-2">الصورة الشخصية / الشعار</label>
            <div className="flex flex-wrap gap-3 items-start">
              {ob.profile_photo && (
                <div className="text-center">
                  <StorageImage id={ob.profile_photo} alt="الصورة الشخصية" className="h-28 w-28 object-cover rounded-full border-2 border-teal-300" />
                  <p className="text-xs text-gray-500 mt-1">الصورة الشخصية</p>
                </div>
              )}
              {ob.logo && (
                <div className="text-center">
                  <StorageImage id={ob.logo} alt="الشعار" className="h-28 w-28 object-contain rounded border border-gray-300" />
                  <p className="text-xs text-gray-500 mt-1">الشعار</p>
                </div>
              )}
            </div>
          </div>
        )}
        {docs.length === 0 && (ob.license_documents || []).length === 0 && (ob.clinic_images || []).length === 0 && !ob.profile_photo && !ob.logo && (
          <p className="text-gray-500 text-sm">لم يرفع المزود أي مستندات بعد.</p>
        )}
        {canReviewDocs && cid && (
          <div className="border border-indigo-200 bg-indigo-50/50 rounded-lg p-3 space-y-3">
            <div>
              <label className="text-sm font-bold text-gray-700 block">صيانة معالجة صورة الملف</label>
              <p className="text-xs text-gray-500 mt-1">إعادة المعالجة والاستبدال وإعادة محاولة المهام الفاشلة تضع العمل في قائمة المعالجة؛ لا تكتمل الصورة الجديدة فوراً.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={imageBusy !== null} onClick={() => void runImageAction('reprocess')} className="nabd-btn-info px-3 py-1.5 text-xs font-bold disabled:opacity-50">إعادة معالجة آخر صورة</button>
              <button type="button" disabled={imageBusy !== null} onClick={() => void runImageAction('retry')} className="nabd-btn-info-outline px-3 py-1.5 text-xs font-bold disabled:opacity-50">إعادة محاولة المهام الفاشلة</button>
              <button type="button" disabled={imageBusy !== null} onClick={() => void loadImageLogs()} className="nabd-btn-secondary px-3 py-1.5 text-xs font-bold disabled:opacity-50">{imageLogs ? 'تحديث سجل المعالجة' : 'عرض سجل المعالجة'}</button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="اختيار صورة بديلة" onChange={(e) => chooseReplacement(e.target.files?.[0] || null)} className="text-xs" />
              <button type="button" disabled={!replacement || imageBusy !== null} onClick={() => void replaceImage()} className="nabd-btn-primary px-3 py-1.5 text-xs font-bold disabled:opacity-50">استبدال الصورة</button>
              {replacement && <span className="text-xs text-gray-500">{replacement.name}</span>}
            </div>
            {imageNotice && <p className="text-xs font-bold text-emerald-700">{imageNotice}</p>}
            {imageError && <p role="alert" className="text-xs font-bold text-rose-700">{imageError}</p>}
            {imageLogs && (
              <div className="space-y-1">
                {imageLogs.length === 0 ? <p className="text-xs text-gray-500">لا توجد سجلات معالجة صور لهذا المزود.</p> : imageLogs.slice(0, 20).map((log: any, i: number) => (
                  <div key={log.id || log._id || i} className="text-xs bg-white border border-gray-200 rounded px-3 py-2 flex flex-wrap gap-2">
                    <span className={log.processing_result === 'success' ? 'font-bold text-emerald-700' : 'font-bold text-rose-700'}>{log.processing_result === 'success' ? 'ناجحة' : 'فاشلة'}</span>
                    <span className="text-gray-500">{String(log.processing_date || log.createdAt || '').slice(0, 19).replace('T', ' ')}</span>
                    <span>{log.selected_provider || ''}</span>
                    {log.failure_reason && <span className="text-rose-600">{log.failure_reason}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {docs.length > 0 && (
          <div className="space-y-2">
            <label className="text-sm font-bold text-gray-500 block">مستندات التوثيق (KYC)</label>
            {docs.map((doc: any) => (
              <div key={doc.id} className="flex items-center justify-between border border-gray-200 rounded-lg p-3 gap-3">
                <div className="flex-1">
                  <p className="font-bold text-gray-800 text-sm">{doc.doc_type}</p>
                  {doc.doc_number && <p className="text-xs text-gray-500 font-mono">{doc.doc_number}</p>}
                  {doc.issuer && <p className="text-xs text-gray-400">الجهة: {doc.issuer}</p>}
                  {doc.expiry_date && <p className="text-xs text-gray-400">ينتهي: {String(doc.expiry_date).slice(0, 10)}</p>}
                  {(docStatus[doc.id]?.note || doc.reviewer_note) && <p className="text-xs text-amber-600">ملاحظة المراجع: {docStatus[doc.id]?.note || doc.reviewer_note}</p>}
                </div>
                <StorageFileLink id={doc.storage_object_id} label="عرض المستند" />
                <ReviewBadge status={docStatus[doc.id]?.status || doc.review_status} />
                {canReviewDocs && ['pending', 'under_review', 'needs_replacement'].includes(String(docStatus[doc.id]?.status || doc.review_status)) && (
                  <div className="flex gap-2">
                    <button type="button" disabled={docBusy === doc.id} onClick={() => reviewDoc(doc.id, 'approve')}
                      className="nabd-btn-success px-3 py-1 text-xs font-bold disabled:opacity-50">قبول</button>
                    <button type="button" disabled={docBusy === doc.id} onClick={() => reviewDoc(doc.id, 'reject')}
                      className="nabd-btn-danger-outline px-3 py-1 text-xs font-bold disabled:opacity-50">رفض</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {(ob.license_documents || []).length > 0 && (
          <div>
            <label className="text-sm font-bold text-gray-500 block mb-2">مستندات الترخيص (ملف التسجيل)</label>
            <div className="flex flex-wrap gap-2">
              {(ob.license_documents || []).map((u: string, i: number) => (
                <StorageFileLink key={`ld-${i}`} id={u} label={`مستند ${i + 1}`} />
              ))}
            </div>
          </div>
        )}
        {(ob.clinic_images || []).length > 0 && (
          <div>
            <label className="text-sm font-bold text-gray-500 block mb-2">صور المنشأة / العيادة</label>
            <div className="flex flex-wrap gap-2">
              {(ob.clinic_images || []).map((u: string, i: number) => (
                <StorageImage key={`ci-${i}`} id={u} alt={`صورة ${i + 1}`} />
              ))}
            </div>
          </div>
        )}
      </Section>

      {/* ═══ 6) العقد والتوقيع ═══ */}
      <Section title="العقد والتوقيع الإلكتروني" tone="amber">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-sm font-bold text-gray-500">عقد الشراكة الموقّع</label>
          <div className="flex flex-wrap gap-2">
            {(['ar', ...(hasEnglishContract ? ['en'] : [])] as Array<'ar' | 'en'>).map((l) => (
              <span key={l} className="flex gap-1">
                <button onClick={() => openContract('download', l)} disabled={contractBusy || !cid || contractState !== 'ready'}
                  className="nabd-btn-primary disabled:opacity-50 text-xs font-bold px-3 py-2">{l === 'ar' ? 'تحميل PDF عربي' : 'تحميل PDF إنجليزي'}</button>
                <button onClick={() => openContract('view', l)} disabled={contractBusy || !cid || contractState !== 'ready'}
                  className="nabd-btn-outline disabled:opacity-50 text-xs font-bold px-3 py-2">{l === 'ar' ? 'عرض العربي' : 'عرض الإنجليزي'}</button>
              </span>
            ))}
          </div>
        </div>
        {contractState === 'loading' && <p className="text-xs text-gray-400">جاري تحميل بيانات العقد…</p>}
        {contractState === 'none' && <p className="text-xs text-red-500">لم يُوقَّع عقد لهذا المزود بعد.</p>}
        {contractState === 'error' && <p className="text-xs text-red-500">تعذر تحميل بيانات العقد.</p>}
        {contractState === 'ready' && contractMeta && (
          <div className="text-xs text-gray-600 space-y-1">
            <p>الإصدار {contractMeta.version_no ?? '—'} من العقد · نص الاتفاقية الإصدار {contractMeta.policy_version ?? '—'}{(contractMeta.versions?.length ?? 0) > 1 ? ` · ${contractMeta.versions.length} إصدارات موقّعة` : ''}</p>
            {contractMeta.signed_at && <p>وقت التوقيع: {new Date(contractMeta.signed_at).toLocaleString('ar-SA-u-ca-gregory')}</p>}
            {contractMeta.signer_name && <p>الموقّع: {contractMeta.signer_name}{contractMeta.signer_role ? ` (${contractMeta.signer_role})` : ''}</p>}
            {contractMeta.accepted_at && <p>الموافقة على النص: {new Date(contractMeta.accepted_at).toLocaleString('ar-SA-u-ca-gregory')} · IP {contractMeta.accepted_ip || '—'} · الجهاز {contractMeta.accepted_device || '—'}</p>}
            <p className="font-mono break-all">SHA-256 (عربي): {contractMeta.sha256}</p>
            {contractMeta.sha256_en && <p className="font-mono break-all">SHA-256 (English): {contractMeta.sha256_en}</p>}
            <p className="text-gray-500">المزود يطّلع على عقده دائماً من التطبيق؛ لا يوجد خيار لإخفائه.</p>
          </div>
        )}
        <div className="grid grid-cols-2 gap-4 items-end">
          <div>
            <p className="text-xs text-gray-500 mb-1">الطرف الأول: منصة نبض بلس</p>
            <p className="font-bold text-gray-700">منصة نبض بلس الصحية</p>
          </div>
          <div>
            <p className="text-xs text-gray-500 mb-1">الطرف الثاني: المزود</p>
            <p className="font-bold text-gray-800">{ob.signer_name || '—'}{ob.signer_role ? ` (${ob.signer_role})` : ''}</p>
            {ob.signature_url ? (
              <StorageImage id={ob.signature_url} alt="التوقيع" className="mt-2 max-h-28 border border-gray-300 rounded bg-white p-1" />
            ) : (
              <p className="text-red-500 text-sm mt-1">لا يوجد توقيع مرفق</p>
            )}
          </div>
        </div>
      </Section>

      {/* ═══ 7) باقي الحقول المسجلة (لا يُخفى أي حقل) ═══ */}
      {extraKeys.length > 0 && (
        <Section title="باقي الحقول المسجلة في ملف التسجيل" tone="slate">
          <div className="grid grid-cols-2 gap-4">
            {extraKeys.map(k => (
              <Field key={k} label={k} value={ob[k]} mono={typeof ob[k] === 'object' && ob[k] !== null} />
            ))}
          </div>
        </Section>
      )}
      <ConfirmDialog open={rejectFor !== null} title="سبب رفض المستند" confirmLabel="رفض" onConfirm={confirmReject} onCancel={() => { setRejectFor(null); setRejectError(''); }}>
        <p className="text-slate-600">يظهر السبب للمزود.</p>
        <textarea value={rejectText} onChange={(e) => setRejectText(e.target.value)} rows={3} aria-label="سبب رفض المستند" className="w-full rounded-lg border p-2" />
        {rejectError ? <p role="alert" className="text-sm text-rose-700">{rejectError}</p> : null}
      </ConfirmDialog>
    </div>
  );
}
