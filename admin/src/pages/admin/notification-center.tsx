import Head from 'next/head';
import { useState, useEffect } from 'react';
import { apiFetch } from '../../utils/api';
import { dateLocale } from '../../utils/dates';
import { DataTable, type LooseRow } from '@/components/DataTable';
import { useCan } from '@/components/AdminGuard';

const SEGMENTS = [  { value: 'all', label: 'جميع المستخدمين' },
  { value: 'patients', label: 'المرضى فقط' },
  { value: 'providers', label: 'مزودو الخدمة' },
  { value: 'role:pharmacy', label: 'الصيدليات' },
  { value: 'role:doctor', label: 'الأطباء' },
  { value: 'role:lab', label: 'المختبرات' },
  { value: 'role:radiology', label: 'مراكز الأشعة' },
  { value: 'role:nurse', label: 'التمريض' },
  { value: 'role:hospital', label: 'المستشفيات والعيادات' },
  { value: 'role:driver', label: 'السائقون' },
];

/** One row of email-usage.providers (backend MailService.providerState). */
interface MailProviderRow {
  provider: string; configured: boolean; primary: boolean;
  daily_used: number; monthly_used: number; daily_quota: number | null; monthly_quota: number | null;
  daily_left: number | null; monthly_left: number | null; last_error: string | null;
}

export default function NotificationCenterPage() {
  // The e-mail usage card reads analytics-suite/email-usage, which needs analytics.read.
  const canAnalytics = useCan('analytics.read');
  const [stats, setStats] = useState<any>(null);
  const [emailUsage, setEmailUsage] = useState<any>(null);
  const [segmentCounts, setSegmentCounts] = useState<any>(null);
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  // form
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [segment, setSegment] = useState('all');
  const [singleUser, setSingleUser] = useState('');
  const [deepLink, setDeepLink] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [asCampaign, setAsCampaign] = useState(false);

  // P6.x-7: notification templates (6 languages) + preview + test send.
  const TEMPLATE_LANGS = ['ar', 'en', 'ur', 'hi', 'bn', 'tl'];
  const [templates, setTemplates] = useState<any[]>([]);
  const [tplKey, setTplKey] = useState('');
  const [tplTitle, setTplTitle] = useState<Record<string, string>>({});
  const [tplBody, setTplBody] = useState<Record<string, string>>({});
  const [tplLang, setTplLang] = useState('ar');
  const [tplParams, setTplParams] = useState('{}');
  const [tplPreview, setTplPreview] = useState<any>(null);

  const loadTemplates = async () => {
    try {
      const rows = await apiFetch<any[]>('/api/admin/notifications/admin/templates');
      setTemplates(Array.isArray(rows) ? rows : []);
    } catch { /* templates optional */ }
  };

  const saveTemplate = async () => {
    if (!tplKey.trim()) { alert('أدخل مفتاح القالب'); return; }
    try {
      await apiFetch('/api/admin/notifications/admin/templates', {
        method: 'POST', body: JSON.stringify({ key: tplKey.trim(), title: tplTitle, body: tplBody }),
      });
      setTplKey(''); setTplTitle({}); setTplBody({}); setTplPreview(null);
      await loadTemplates();
    } catch (e: any) { alert(e?.message || 'فشل الحفظ'); }
  };

  const previewTemplate = async (key: string) => {
    let params = {};
    try { params = JSON.parse(tplParams || '{}'); } catch { alert('params JSON غير صالح'); return; }
    try {
      setTplPreview(await apiFetch(`/api/admin/notifications/admin/templates/${encodeURIComponent(key)}/preview`, {
        method: 'POST', body: JSON.stringify({ lang: tplLang, params }),
      }));
    } catch (e: any) { alert(e?.message || 'فشل المعاينة'); }
  };

  const testSendTemplate = async (key: string) => {
    if (!window.confirm(`إرسال تجريبي للقالب «${key}» إلى حسابك؟`)) return;
    let params = {};
    try { params = JSON.parse(tplParams || '{}'); } catch { alert('params JSON غير صالح'); return; }
    try {
      await apiFetch(`/api/admin/notifications/admin/templates/${encodeURIComponent(key)}/test-send`, {
        method: 'POST', body: JSON.stringify({ lang: tplLang, params }),
      });
      alert('تم الإرسال التجريبي');
    } catch (e: any) { alert(e?.message || 'فشل الإرسال'); }
  };

  const load = async () => {
    setLoading(true);
    try {
      const [s, seg, c, eu] = await Promise.all([
        apiFetch('/api/admin/admin/notification-center/stats/overview').catch(() => null),
        apiFetch('/api/admin/admin/notification-center/segments').catch(() => null),
        apiFetch(`/api/admin/admin/notification-center/campaigns?page=${page}&limit=15`).catch(() => ({ data: [] })),
        canAnalytics ? apiFetch('/api/admin/admin/analytics-suite/email-usage').catch(() => null) : Promise.resolve(null),
      ]);
      setStats(s);
      setEmailUsage(eu);
      setSegmentCounts(seg);
      setCampaigns(c?.data || []);
      setTotal(c?.total || 0);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [page]);
  useEffect(() => { void loadTemplates(); }, []);

  const effectiveSegment = segment === 'single' ? `user:${singleUser.trim()}` : segment;

  const send = async () => {
    if (!title.trim() || !body.trim()) { alert('العنوان والنص مطلوبان'); return; }
    if (segment === 'single' && !singleUser.trim()) { alert('أدخل معرف المستخدم'); return; }
    // Any audience wider than one user needs an explicit confirmation (the server requires it).
    const wide = segment !== 'single';
    if (wide) {
      const label = SEGMENTS.find((x) => x.value === segment)?.label || segment;
      if (!window.confirm(`سيُرسل هذا الإشعار إلى: ${label}. هل أنت متأكد؟`)) return;
    }
    setSending(true);
    try {
      const payload: any = {
        title, body, segment: effectiveSegment, name: title,
        ...(wide ? { audience_confirmed: true } : {}),
        ...(deepLink.trim() ? { deep_link: { route: deepLink.trim() } } : {}),
      };
      if (asCampaign && scheduledAt) {
        payload.scheduled_at = new Date(scheduledAt).toISOString();
        await apiFetch('/api/admin/admin/notification-center/campaigns', { method: 'POST', body: JSON.stringify(payload) });
        alert('تمت جدولة الحملة بنجاح');
      } else {
        await apiFetch('/api/admin/admin/notification-center/broadcasts', { method: 'POST', body: JSON.stringify(payload) });
        alert('تم إرسال الإشعار بنجاح');
      }
      setTitle(''); setBody(''); setDeepLink(''); setScheduledAt('');
      load();
    } catch (e: any) {
      alert('فشل الإرسال: ' + (e?.message || 'خطأ غير معروف'));
    } finally {
      setSending(false);
    }
  };

  const sendNow = async (id: string) => {
    if (!confirm('إرسال هذه الحملة الآن؟')) return;
    try {
      await apiFetch(`/api/admin/admin/notification-center/campaigns/${id}/send`, { method: 'POST' });
    } catch (e: any) {
      alert(`فشل الإرسال: ${e?.message || ''}`);
    }
    load();
  };

  const cancel = async (id: string) => {
    if (!confirm('إلغاء هذه الحملة المجدولة؟')) return;
    try {
      await apiFetch(`/api/admin/admin/notification-center/campaigns/${id}`, { method: 'DELETE' });
    } catch (e: any) {
      alert(`فشل الإلغاء: ${e?.message || ''}`);
    }
    load();
  };

  const runRetarget = async () => {
    if (!confirm('تشغيل إعادة الاستهداف الآن؟ سيُرسل إشعارات إلى المستخدمين المطابقين.')) return;
    try {
      await apiFetch('/api/admin/admin/notification-center/retarget/run', { method: 'POST' });
      alert('تم تشغيل إعادة الاستهداف يدوياً');   // only when the server accepted it (it used to say so after a failure too)
    } catch (e: any) {
      alert(`تعذر تشغيل إعادة الاستهداف: ${e?.message || ''}`);
    }
  };

  const statusBadge = (s: string) => {
    const map: any = {
      sent: 'bg-green-100 text-green-800', scheduled: 'bg-blue-100 text-blue-800',
      sending: 'bg-yellow-100 text-yellow-800', failed: 'bg-red-100 text-red-800',
      cancelled: 'bg-gray-100 text-gray-600', draft: 'bg-purple-100 text-purple-800',
    };
    const labels: any = { sent: 'مُرسلة', scheduled: 'مجدولة', sending: 'جارٍ الإرسال', failed: 'فشلت', cancelled: 'ملغاة', draft: 'مسودة' };
    return <span className={`px-2 py-1 text-xs font-bold rounded-full ${map[s] || 'bg-gray-100'}`}>{labels[s] || s}</span>;
  };

  return (
    <div className="p-8" dir="rtl">
      <Head><title>مركز الإشعارات والحملات | نبض بلس</title></Head><h1 className="text-2xl font-bold mb-6">مركز الإشعارات والحملات</h1>

      {/* ── Stats ─────────────────────────────── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
        <div className="bg-white p-4 rounded-lg shadow border">
          <div className="text-sm text-gray-500">معدل الوصول (30 يوم)</div>
          <div className="text-2xl font-bold text-green-600">{stats?.delivery_rate != null ? `${stats.delivery_rate}%` : '—'}</div>
          <div className="text-xs text-gray-400">{stats?.delivered ?? 0} من {((stats?.delivered ?? 0) + (stats?.failed ?? 0))}</div>
        </div>
        <div className="bg-white p-4 rounded-lg shadow border">
          <div className="text-sm text-gray-500">نسبة الفتح</div>
          <div className="text-2xl font-bold text-blue-600">{stats?.open_rate != null ? `${stats.open_rate}%` : '—'}</div>
          <div className="text-xs text-gray-400">{stats?.opened ?? 0} فتح</div>
        </div>
        <div className="bg-white p-4 rounded-lg shadow border">
          <div className="text-sm text-gray-500">نسبة الضغط (CTR)</div>
          <div className="text-2xl font-bold text-purple-600">{stats?.ctr != null ? `${stats.ctr}%` : '—'}</div>
          <div className="text-xs text-gray-400">{stats?.clicked ?? 0} ضغطة</div>
        </div>
        <div className="bg-white p-4 rounded-lg shadow border">
          <div className="text-sm text-gray-500">الجمهور الكلي</div>
          <div className="text-2xl font-bold">{segmentCounts?.all ?? '—'}</div>
          <div className="text-xs text-gray-400">مرضى: {segmentCounts?.patients ?? 0} · مزودون: {segmentCounts?.providers ?? 0}</div>
        </div>
      </div>

      {/* ── Email usage (Resend / Brevo / Mailjet, monthly primary) ── */}
      <div className="bg-white p-4 rounded-lg shadow border mb-8">
        <div className="text-sm font-bold mb-2">استهلاك البريد (اليوم / الشهر)</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <div>مرسل اليوم: <b>{emailUsage?.today?.sent ?? '—'}</b>{emailUsage?.plan_limits?.daily ? ` / ${emailUsage.plan_limits.daily}` : ''}</div>
          <div>فاشل اليوم: <b className="text-rose-600">{emailUsage?.today?.failed ?? '—'}</b></div>
          <div>مرسل الشهر: <b>{emailUsage?.month?.sent ?? '—'}</b>{emailUsage?.plan_limits?.monthly ? ` / ${emailUsage.plan_limits.monthly}` : ''}</div>
          <div>فاشل الشهر: <b className="text-rose-600">{emailUsage?.month?.failed ?? '—'}</b></div>
        </div>
        <div className="text-xs text-gray-400 mt-2">حسب المزود (الشهر): {emailUsage ? Object.entries(emailUsage.month?.by_provider || {}).map(([k, v]) => `${k}: ${v}`).join(' · ') : '—'}</div>
        {/* Per provider (shared mail_quota counters, Riyadh day/month); the primary rotates every month. */}
        <table className="w-full text-xs mt-3" data-testid="mail-providers">
          <thead>
            <tr className="text-gray-500">
              <th className="text-start p-1">المزود</th>
              <th className="text-start p-1">مرسل اليوم</th>
              <th className="text-start p-1">مرسل الشهر</th>
              <th className="text-start p-1">المتبقي (اليوم / الشهر)</th>
              <th className="text-start p-1">آخر خطأ</th>
            </tr>
          </thead>
          <tbody>
            {((emailUsage?.providers || []) as MailProviderRow[]).filter((p) => p.configured).map((p) => (
              <tr key={p.provider} className="border-t" data-provider={p.provider}>
                <td className="p-1 font-bold">{p.provider}{p.primary ? ' — الأساسي هذا الشهر' : ''}</td>
                <td className="p-1">{p.daily_used} / {p.daily_quota ?? "∞"}</td>
                <td className="p-1">{p.monthly_used} / {p.monthly_quota ?? "∞"}</td>
                <td className="p-1">{p.daily_left ?? "∞"} / {p.monthly_left ?? "∞"}</td>
                <td className="p-1 text-rose-600">{p.last_error || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── Composer ──────────────────────────── */}
      <div className="bg-white p-6 rounded-lg shadow border mb-8">
        <h2 className="text-lg font-bold mb-4">إرسال إشعار جديد</h2>
        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">العنوان</label>
            <input value={title} onChange={e => setTitle(e.target.value)} className="w-full border rounded p-2" placeholder="عنوان الإشعار" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">الفئة المستهدفة</label>
            <select value={segment} onChange={e => setSegment(e.target.value)} className="w-full border rounded p-2">
              {SEGMENTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
              <option value="single">مستخدم واحد (بالمعرف)</option>
            </select>
          </div>
          {segment === 'single' && (
            <div>
              <label className="block text-sm font-medium mb-1">معرف المستخدم</label>
              <input value={singleUser} onChange={e => setSingleUser(e.target.value)} className="w-full border rounded p-2" placeholder="user_id" />
            </div>
          )}
          <div className="md:col-span-2">
            <label className="block text-sm font-medium mb-1">نص الإشعار</label>
            <textarea value={body} onChange={e => setBody(e.target.value)} rows={3} className="w-full border rounded p-2" placeholder="محتوى الرسالة..." />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Deep Link (اختياري)</label>
            <input value={deepLink} onChange={e => setDeepLink(e.target.value)} className="w-full border rounded p-2" placeholder="/pharmacy/cart" dir="ltr" />
            <p className="text-xs text-gray-400 mt-1">مسار الشاشة داخل التطبيق التي تُفتح عند الضغط على الإشعار</p>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              <input type="checkbox" checked={asCampaign} onChange={e => setAsCampaign(e.target.checked)} className="me-1" />
              جدولة كحملة لاحقة
            </label>
            {asCampaign && (
              <input type="datetime-local" value={scheduledAt} onChange={e => setScheduledAt(e.target.value)} className="w-full border rounded p-2" />
            )}
          </div>
        </div>
        <div className="flex gap-3 mt-4">
          <button onClick={send} disabled={sending} className="nabd-btn-info px-6 py-2 font-bold disabled:opacity-50">
            {sending ? 'جارٍ الإرسال...' : asCampaign && scheduledAt ? 'جدولة الحملة' : 'إرسال الآن'}
          </button>
          <button onClick={runRetarget} className="nabd-btn-warning px-4 py-2">
            تشغيل إعادة الاستهداف يدوياً
          </button>
        </div>
      </div>

      {/* ── Templates (6 languages + preview + test send) ── */}
      <div className="bg-white rounded-lg shadow border">
        <div className="p-4 border-b">
          <h2 className="text-lg font-bold">قوالب الإشعارات ({templates.length})</h2>
          <p className="text-xs text-gray-500 mt-1">6 لغات (ar/en/ur/hi/bn/tl) · متغيرات بصيغة {"{{name}}"} · المعاينة والاختبار قبل الاعتماد</p>
        </div>
        <div className="p-4 space-y-3">
          <div className="flex gap-2 flex-wrap">
            <input value={tplKey} onChange={(e) => setTplKey(e.target.value)} placeholder="مفتاح القالب (مثال: appt.reminder)" dir="ltr" className="border rounded px-3 py-2 text-sm flex-1 min-w-[200px]" />
            <select value={tplLang} onChange={(e) => setTplLang(e.target.value)} className="border rounded px-3 py-2 text-sm">
              {TEMPLATE_LANGS.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
            <input value={tplParams} onChange={(e) => setTplParams(e.target.value)} placeholder='params JSON {"name":".."}' dir="ltr" className="border rounded px-3 py-2 text-sm flex-1 min-w-[200px]" />
            <button onClick={saveTemplate} className="nabd-btn-primary px-4 py-2 text-sm font-bold">حفظ القالب</button>
          </div>
          <div className="grid md:grid-cols-2 gap-3">
            {TEMPLATE_LANGS.map((l) => (
              <div key={l} className="border rounded p-2">
                <div className="text-xs font-bold text-gray-500 mb-1" dir="ltr">{l}</div>
                <input value={tplTitle[l] || ''} onChange={(e) => setTplTitle((p) => ({ ...p, [l]: e.target.value }))} placeholder="العنوان" className="w-full border rounded px-2 py-1 text-sm mb-1" />
                <textarea value={tplBody[l] || ''} onChange={(e) => setTplBody((p) => ({ ...p, [l]: e.target.value }))} placeholder="النص" rows={2} className="w-full border rounded px-2 py-1 text-sm" />
              </div>
            ))}
          </div>
          {tplPreview && (
            <div className="border rounded p-3 bg-slate-50 text-sm">
              <div className="font-bold">{tplPreview.title}</div>
              <div className="text-gray-600 mt-1">{tplPreview.body}</div>
            </div>
          )}
          <div className="divide-y border rounded">
            {templates.map((t: any) => (
              <div key={t.key} className="p-3 flex items-center justify-between gap-3">
                <div><strong dir="ltr">{t.key}</strong><span className="text-xs text-gray-500"> · {Object.keys(t.title || {}).length}/6 عناوين · {Object.keys(t.body || {}).length}/6 نصوص</span></div>
                <div className="flex gap-2">
                  <button onClick={() => previewTemplate(t.key)} className="text-blue-600 hover:underline text-xs">معاينة</button>
                  <button onClick={() => testSendTemplate(t.key)} className="text-green-600 hover:underline text-xs">إرسال تجريبي</button>
                </div>
              </div>
            ))}
            {templates.length === 0 && <div className="p-4 text-center text-gray-400 text-sm">لا توجد قوالب بعد</div>}
          </div>
        </div>
      </div>

      {/* ── Campaigns table ───────────────────── */}
      <div className="bg-white rounded-lg shadow border">
        <div className="p-4 border-b flex justify-between items-center">
          <h2 className="text-lg font-bold">الحملات ({total})</h2>
          <div className="flex gap-2">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} className="nabd-btn-secondary px-3 py-1">السابق</button>
            <span className="px-2 py-1 text-sm">{page}</span>
            <button onClick={() => setPage(p => p + 1)} className="nabd-btn-secondary px-3 py-1">التالي</button>
          </div>
        </div>
        {loading ? (
          <div className="p-8 text-center text-gray-500">جاري التحميل...</div>
        ) : campaigns.length === 0 ? (
          <div className="p-8 text-center text-gray-400">لا توجد حملات بعد</div>
        ) : (
          <DataTable
            bare
            dense
            rows={campaigns as LooseRow[]}
            getRowKey={(c: LooseRow) => String(c.id)}
            rowClassName={() => 'hover:bg-gray-50'}
            columns={[
              { key: 'name', header: 'الحملة', render: (c: LooseRow) => (
                <>
                  <div className="font-bold">{c.name}</div>
                  <div className="text-xs text-gray-500">{c.body?.slice(0, 50)}...</div>
                  {c.deep_link?.route && <div className="text-xs text-blue-500" dir="ltr">{c.deep_link.route}</div>}
                </>
              ) },
              { key: 'segment', header: 'الفئة', render: (c: LooseRow) => SEGMENTS.find(s => s.value === c.segment)?.label || c.segment },
              { key: 'status', header: 'الحالة', render: (c: LooseRow) => statusBadge(c.status) },
              { key: 'targeted', header: 'استهدف', render: (c: LooseRow) => c.stats?.targeted ?? '—' },
              { key: 'sent', header: 'أُرسل', render: (c: LooseRow) => c.stats?.sent ?? '—' },
              { key: 'sched', header: 'الجدولة', className: 'text-xs', render: (c: LooseRow) => (c.scheduled_at ? new Date(c.scheduled_at).toLocaleString(dateLocale()) : '—') },
              { key: 'actions', header: 'إجراءات', actions: true, render: (c: LooseRow) => (
                <div className="flex gap-2">
                  {(c.status === 'draft' || c.status === 'scheduled') && (
                    <>
                      <button onClick={() => sendNow(c.id)} className="text-green-600 hover:underline text-xs">إرسال الآن</button>
                      <button onClick={() => cancel(c.id)} className="text-red-600 hover:underline text-xs">إلغاء</button>
                    </>
                  )}
                </div>
              ) },
            ]}
          />
        )}
      </div>
    </div>
  );
}
