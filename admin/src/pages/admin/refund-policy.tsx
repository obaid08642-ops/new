import Head from 'next/head';
import { useEffect, useState } from 'react';
import { apiFetch } from '../../utils/api';
import { useCan } from '@/components/AdminGuard';
import { POLICY_FIELDS, consultationTableRows, invalidFields, type RefundPolicy } from '@/lib/refund-policy';

const URL = '/api/admin/admin/refund-policy';

/** Cancellation and refund policy (owner decision 26): every value is editable here and applies to new cancellations at once. */
export default function RefundPolicyPage() {
  const canEdit = useCan('finance.config.edit');
  const [policy, setPolicy] = useState<RefundPolicy | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  const load = () => apiFetch(URL).then((p: RefundPolicy) => { setPolicy(p); setFailed(false); }).catch(() => setFailed(true));
  useEffect(() => { load(); }, []);

  const save = async () => {
    if (!policy) return;
    const bad = invalidFields(policy);
    if (bad.length) { setMsg(`قيم غير صالحة: ${bad.join('، ')}`); return; }
    setSaving(true); setMsg('');
    try {
      await apiFetch(URL, { method: 'PUT', body: JSON.stringify(policy) });
      setMsg('تم الحفظ');
    } catch (e: unknown) {
      // the server names the invalid fields (400 invalid_refund_policy) or refuses the role (403): say which
      const m = e instanceof Error ? e.message : '';
      setMsg(m ? `تعذر الحفظ: ${m}` : 'تعذر الحفظ، حاول مرة أخرى');
    } finally {
      setSaving(false);
    }
  };

  if (failed) return <div className="p-8" dir="rtl"><p className="mb-3">تعذر تحميل السياسة</p><button onClick={load} className="nabd-btn-secondary px-4 py-2 font-bold">إعادة المحاولة</button></div>;
  if (!policy) return <div className="p-8" dir="rtl">جارٍ التحميل…</div>;

  const setNum = (group: 'consultation' | 'home_visit', key: string, raw: string) =>
    setPolicy({ ...policy, [group]: { ...policy[group], [key]: raw === '' ? NaN : Number(raw) } });

  return (
    <div className="p-8 max-w-3xl" dir="rtl">
      <Head><title>سياسة الإلغاء والاسترداد | نبض بلس</title></Head><h1 className="text-2xl font-bold mb-2">سياسة الإلغاء والاسترداد</h1>
      <p className="text-sm opacity-70 mb-6">تُطبَّق القيم على الإلغاءات الجديدة فور الحفظ، وتعود المبالغ إلى وسيلة الدفع الأصلية.</p>
      <p className="text-xs text-amber-700 mb-6">تنبيه: قيمتا «نسبة غياب المريض في الزيارة المنزلية» و«استرداد رسوم التوصيل قبل الشحن» تُحفظان لكن لا يقرؤهما النظام بعد، فلا أثر لتغييرهما حالياً. وطلبات الاسترداد التي يرفعها المريض من التطبيق تستخدم نوافذ ثابتة (24 ساعة = 100%، 4 ساعات = 50%).</p>
      <section className="mb-6 border rounded-lg p-4" aria-label="الجدول المعمول به الآن">
        <h2 className="font-bold mb-3">الجدول المعمول به الآن (من القيم المحفوظة)</h2>
        <table className="w-full text-sm">
          <tbody>
            {consultationTableRows(policy).map((r) => (
              <tr key={r.when} className="border-t first:border-t-0"><td className="py-1">{r.when}</td><td className="py-1 font-bold w-16">{r.refund}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs opacity-70 mt-3">قرار المالك (٩ نوفمبر): عند الإلغاء قبل أقل من ساعتين يختار المريض بين ٥٠٪ إلى وسيلة الدفع أو ١٠٠٪ رصيدًا في المحفظة، وإلغاء المزود أو غيابه استرداد كامل فورًا. خيار الرصيد وقاعدة المزود لم يُضافا إلى الخادم بعد، فلا يظهران هنا كقيم قابلة للتعديل.</p>
      </section>
      {(['consultation', 'home_visit'] as const).map((group) => (
        <section key={group} className="mb-6 border rounded-lg p-4">
          <h2 className="font-bold mb-3">{group === 'consultation' ? 'الاستشارات والمواعيد' : 'الزيارات المنزلية والتمريض'}</h2>
          {POLICY_FIELDS.filter((f) => f.group === group).map((f) => {
            const v = (policy[group] as Record<string, number>)[f.key];
            return (
              <label key={f.key} className="flex items-center justify-between gap-3 mb-2 text-sm">
                <span>{f.label}</span>
                <span className="flex items-center gap-2">
                  <input type="number" min={0} max={f.max} step="any" disabled={!canEdit} value={Number.isFinite(v) ? v : ''} onChange={(e) => setNum(group, f.key, e.target.value)} className="w-24 border rounded px-2 py-1" />
                  <span className="w-8 opacity-70">{f.unit}</span>
                </span>
              </label>
            );
          })}
        </section>
      ))}
      <section className="mb-6 border rounded-lg p-4">
        <h2 className="font-bold mb-3">الصيدلية</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!canEdit} checked={policy.pharmacy.refund_delivery_fee_before_dispatch} onChange={(e) => setPolicy({ ...policy, pharmacy: { refund_delivery_fee_before_dispatch: e.target.checked } })} />
          استرداد رسوم التوصيل عند الإلغاء قبل خروج المندوب
        </label>
      </section>
      {canEdit ? <button onClick={save} disabled={saving} className="nabd-btn-secondary px-5 py-2 font-bold">{saving ? 'جارٍ الحفظ…' : 'حفظ'}</button> : <p className="text-sm opacity-70">لا تملك صلاحية التعديل (finance.config.edit)</p>}
      {msg && <p className="mt-3 text-sm" role="status">{msg}</p>}
    </div>
  );
}
