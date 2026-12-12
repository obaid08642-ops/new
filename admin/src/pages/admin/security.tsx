import React, { useEffect, useState } from 'react';
import Head from 'next/head';
import { startRegistration, type PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { apiFetch } from '../../utils/api';
import { adminFetch } from '../../lib/admin-client';

interface SecurityTunable {
  key: string;
  group: string;
  value: number | boolean;
  unit: string;
  source_file: string;
  constant: string | null;
  env_key: string | null;
  fallback_value: number | boolean | null;
  effective_source: string;
}

const TUNABLE_GROUP_LABELS_AR: Record<string, string> = {
  otp: 'حدود رموز التحقق (OTP)',
  login_lock: 'قفل تسجيل الدخول',
  step_up: 'التحقق الإضافي (Step-up)',
  admin_session: 'جلسة الإدارة',
  password_policy: 'سياسة كلمة المرور',
};

const TUNABLE_LABELS_AR: Record<string, string> = {
  'otp.max_per_number_per_hour': 'أقصى عدد رموز لرقم واحد في الساعة',
  'otp.max_numbers_per_ip_per_hour': 'أقصى عدد أرقام مختلفة من عنوان IP واحد في الساعة',
  'otp.window_seconds': 'نافذة عدّ رموز التحقق',
  'login_lock.window_seconds': 'نافذة عدّ محاولات الدخول الفاشلة',
  'login_lock.ip_threshold': 'محاولات فاشلة من عنوان IP واحد قبل القفل',
  'login_lock.global_threshold': 'محاولات فاشلة من كل العناوين قبل القفل',
  'login_lock.first_lock_seconds': 'مدة القفل الأولى (تتضاعف بعدها)',
  'login_lock.max_lock_seconds': 'أقصى مدة للقفل',
  'step_up.token_ttl_seconds': 'صلاحية رمز التحقق الإضافي',
  'step_up.challenge_ttl_seconds': 'صلاحية تحدّي مفتاح الأمان للتحقق الإضافي',
  'admin_session.idle_ttl_seconds': 'مهلة خمول جلسة الإدارة',
  'password_policy.min_length': 'الحد الأدنى لطول كلمة المرور',
  'password_policy.max_length_bytes': 'الحد الأقصى لحجم كلمة المرور',
  'password_policy.breach_lookup_enabled': 'فحص كلمات المرور المسرّبة',
  'password_policy.breach_shard_cache_ms': 'مدة الاحتفاظ بنتائج فحص التسرّب',
  'password_policy.breach_fetch_timeout_ms': 'مهلة طلب فحص التسرّب',
};

const TUNABLE_UNIT_LABELS_AR: Record<string, string> = {
  seconds: 'ثانية',
  milliseconds: 'مللي ثانية',
  count: '',
  characters: 'حرفاً',
  bytes: 'بايت',
  flag: '',
};

function formatTunableValue(tunable: SecurityTunable): string {
  if (typeof tunable.value === 'boolean') return tunable.value ? 'مفعّل' : 'معطّل';
  const unit = TUNABLE_UNIT_LABELS_AR[tunable.unit] || '';
  return unit ? `${tunable.value} ${unit}` : String(tunable.value);
}

interface PasskeyDevice {
  credential_id: string;
  device_name: string;
  created_at?: string;
  last_used_at?: string;
}

/**
 * Admin security settings — enroll/manage Passkey (WebAuthn) devices for the
 * designated admin account. Enrollment is server-gated: only the designated
 * admin email with role admin/super_admin can call these endpoints.
 * Cross-device enrollment (old Mac ↔ iPhone) works via the browser's QR /
 * hybrid transport: choose "Use a phone or tablet" in the WebAuthn prompt.
 */
export default function AdminSecurity() {
  const [devices, setDevices] = useState<PasskeyDevice[]>([]);
  const [boundDevices, setBoundDevices] = useState<any[]>([]);
  const [deviceLock, setDeviceLock] = useState<boolean | null>(null);
  const [eligible, setEligible] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [deviceName, setDeviceName] = useState('');
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [tunables, setTunables] = useState<SecurityTunable[] | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      // F48: hide the passkey section for accounts that may not enroll
      // (no 403 flash — the devices call would reject for them).
      const elig: any = await apiFetch('/auth/passkey/eligibility').catch(() => null);
      if (elig && elig.eligible === false) { setEligible(false); return; }
      setEligible(true);
      const list = await apiFetch('/auth/passkey/devices');
      setDevices(Array.isArray(list) ? list : []);
    } catch (e: any) {
      setMessage({ type: 'err', text: 'تعذر تحميل الأجهزة المسجلة' });
    }
    try {
      // FP-A-40: read-only security tunables (no editing in this phase).
      const tun: any = await apiFetch('/api/admin/admin/security/tunables').catch(() => null);
      setTunables(Array.isArray(tun?.tunables) ? tun.tunables : null);
    } catch { /* tunables section is optional */ }
    try {
      const bound: any = await apiFetch('/api/admin/admin/devices');
      setBoundDevices(Array.isArray(bound) ? bound : []);
      const me: any = await apiFetch('/auth/me').catch(() => null);
      setDeviceLock(me?.device_lock_enabled === true);
    } catch { /* device binding optional */ }
    finally {
      setLoading(false);
    }
  };

  const toggleLock = async (enabled: boolean) => {
    if (enabled && !window.confirm('سيُقفل الدخول للإدارة على هذا المتصفح فقط (مربوط بالجهاز لا بالإنترنت — تغيير الـ IP لا يؤثر). متابعة؟')) return;
    setBusy(true);
    try {
      const r: any = await apiFetch('/api/admin/admin/devices/lock', { method: 'POST', body: JSON.stringify({ enabled }) });
      setDeviceLock(r?.device_lock_enabled === enabled ? enabled : null);
      setMessage({ type: 'ok', text: enabled ? 'تم تفعيل القفل — تأكد أن هذا المتصفح ظاهر في الأجهزة المسجلة أدناه، وإلا سجّله عبر طلب تسجيل جهاز جديد.' : 'تم إيقاف القفل.' });
      await load();
    } catch (e: any) {
      setMessage({ type: 'err', text: 'تعذر تغيير القفل' });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { load(); }, []);

  const enroll = async () => {
    setBusy(true);
    setMessage(null);
    try {
      // SEC-1: enrol/remove demand a fresh passkey step-up once a credential
      // exists; adminFetch runs that ceremony on the 403 and retries once.
      const options = await adminFetch<PublicKeyCredentialCreationOptionsJSON>('/auth/passkey/enroll/options', { method: 'POST' });
      // Opens Face ID / Touch ID / passcode — or QR for cross-device enrollment
      const attestation = await startRegistration({ optionsJSON: options });
      await adminFetch('/auth/passkey/enroll/verify', {
        method: 'POST',
        body: JSON.stringify({ response: attestation, device_name: deviceName.trim() || 'جهاز جديد' }),
      });
      setMessage({ type: 'ok', text: 'تم تسجيل الجهاز بنجاح — سيُطلب مفتاح الأمان عند كل دخول من الآن.' });
      setDeviceName('');
      await load();
    } catch (e: any) {
      setMessage({
        type: 'err',
        text: e?.name === 'NotAllowedError' ? 'تم إلغاء التسجيل أو انتهت المهلة' : 'فشل تسجيل الجهاز',
      });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (credentialId: string) => {
    if (!window.confirm('حذف هذا المفتاح؟ لن يتمكن هذا الجهاز من الدخول بعد الآن.')) return;
    setBusy(true);
    try {
      await adminFetch(`/auth/passkey/devices/${encodeURIComponent(credentialId)}`, { method: 'DELETE' });
      setMessage({ type: 'ok', text: 'تم حذف المفتاح.' });
      await load();
    } catch (e: any) {
      setMessage({ type: 'err', text: e?.message?.includes('last') ? 'لا يمكن حذف آخر مفتاح — سجّل جهازاً آخر أولاً.' : 'تعذر حذف المفتاح' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Head><title>الأمان ومفاتيح الدخول | نبض بلس</title></Head>
      <div dir="rtl" data-theme="dark" style={{ padding: 24, maxWidth: 720, margin: '0 auto', color: 'var(--nabd-color-text-primary)' }}>
        <h1 style={{ fontSize: 24, fontWeight: 800, marginBottom: 8 }}>الأمان — مفاتيح الدخول (Passkey)</h1>
        <p style={{ color: 'var(--nabd-color-text-secondary)', fontSize: 14, lineHeight: 1.9, marginBottom: 24 }}>
          المصادقة الثنائية الإجبارية للوحة التحكم: كلمة المرور ثم تأكيد بالبصمة (Face ID / Touch ID / رمز القفل).
          سجّل أجهزتك المصرّح لها هنا. لجهاز لا يحمل بصمة (مثل Mac قديم): اختر «استخدام هاتف أو جهاز لوحي»
          في نافذة التسجيل وامسح رمز QR بكاميرا الآيفون ثم أكّد بالـ Face ID.
        </p>

        {eligible === false ? (
          <div style={{ padding: 16, borderRadius: 12, fontSize: 14, textAlign: 'center', color: 'var(--nabd-color-text-secondary)', background: 'var(--nabd-color-glass-scrim)', border: '1px solid var(--nabd-color-border-subtle)' }}>
            مفاتيح الدخول (Passkey) غير متاحة لهذا الحساب.
          </div>
        ) : (
        <>
        {message && (
          <div style={{
            marginBottom: 16, padding: 12, borderRadius: 12, fontSize: 14, textAlign: 'center',
            background: message.type === 'ok' ? 'var(--nabd-color-status-success-bg)' : 'var(--nabd-color-status-danger-bg)',
            border: `1px solid ${message.type === 'ok' ? 'color-mix(in srgb, var(--nabd-color-status-success-fill) 35%, transparent)' : 'color-mix(in srgb, var(--nabd-color-status-danger-fg) 35%, transparent)'}`,
            color: message.type === 'ok' ? 'var(--nabd-color-status-success-fg)' : 'var(--nabd-color-status-danger-fg)',
          }}>
            {message.text}
          </div>
        )}

        <div style={{
          borderRadius: 16, padding: 20, marginBottom: 24,
          background: 'var(--nabd-color-glass-scrim)', border: '1px solid var(--nabd-color-border-subtle)',
        }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}>تسجيل جهاز جديد</h2>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <input
              value={deviceName} onChange={(e) => setDeviceName(e.target.value)}
              placeholder="اسم الجهاز (مثال: iPhone 15 / MacBook)"
              style={{
                flex: 1, minWidth: 220, padding: '12px 14px', borderRadius: 10,
                border: '1px solid var(--nabd-color-border-subtle)', background: 'var(--nabd-color-glass-scrim)',
                color: 'var(--nabd-color-text-primary)', fontSize: 14, outline: 'none',
              }}
            />
            <button
              onClick={enroll} disabled={busy}
              style={{
                padding: '12px 22px', borderRadius: 10, border: 'none', cursor: 'pointer',
                background: 'linear-gradient(135deg, var(--nabd-color-action-primary-gradient-from), var(--nabd-color-action-primary-gradient-to))', color: 'var(--nabd-color-action-primary-fg)',
                fontWeight: 800, fontSize: 14, opacity: busy ? 0.6 : 1,
              }}
            >
              {busy ? 'بانتظار البصمة...' : 'تسجيل بمفتاح أمان'}
            </button>
          </div>
        </div>

        <div style={{
          borderRadius: 16, padding: 20,
          background: 'var(--nabd-color-glass-scrim)', border: '1px solid var(--nabd-color-border-subtle)',
        }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}>الأجهزة المسجلة</h2>
          {loading ? (
            <p style={{ color: 'var(--nabd-color-text-secondary)', fontSize: 14 }}>جاري التحميل...</p>
          ) : devices.length === 0 ? (
            <p style={{ color: 'var(--nabd-color-text-secondary)', fontSize: 14, lineHeight: 1.8 }}>
              لا توجد أجهزة مسجلة بعد. سجّل جهازك الأول — بعدها يصبح مفتاح الأمان إجبارياً عند كل تسجيل دخول.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              {devices.map((d) => (
                <div key={d.credential_id} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                  padding: '12px 14px', borderRadius: 10, background: 'var(--nabd-color-glass-scrim)',
                  border: '1px solid var(--nabd-color-border-hairline)',
                }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{d.device_name || 'جهاز'}</div>
                    <div style={{ color: 'var(--nabd-color-text-tertiary)', fontSize: 12, marginTop: 4 }}>
                      سُجّل: {d.created_at ? new Date(d.created_at).toLocaleString('ar-u-ca-gregory') : '—'}
                      {' · '}آخر استخدام: {d.last_used_at ? new Date(d.last_used_at).toLocaleString('ar-u-ca-gregory') : '—'}
                    </div>
                  </div>
                  <button
                    onClick={() => remove(d.credential_id)} disabled={busy}
                    style={{
                      padding: '8px 16px', borderRadius: 8, cursor: 'pointer', fontSize: 13,
                      border: '1px solid color-mix(in srgb, var(--nabd-color-status-danger-fg) 40%, transparent)', background: 'var(--nabd-color-status-danger-bg)',
                      color: 'var(--nabd-color-status-danger-fg)', fontWeight: 700,
                    }}
                  >
                    حذف
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <div style={{
          borderRadius: 16, padding: 20, marginBottom: 24,
          background: 'var(--nabd-color-glass-scrim)', border: '1px solid var(--nabd-color-border-subtle)',
        }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>القفل على هذا الجهاز فقط</h2>
          <p style={{ color: 'var(--nabd-color-text-secondary)', fontSize: 13, lineHeight: 1.9, marginBottom: 12 }}>
            مربوط بالمتصفح (بصمة جهاز) لا بعنوان الإنترنت — تغيير الـ IP أو الشبكة لا يؤثر.
            عند التفعيل يُسجَّل هذا المتصفح تلقائياً وأي جهاز آخر يُرفض حتى لو امتلك كلمة المرور.
          </p>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: deviceLock ? 'var(--nabd-color-status-success-fg)' : 'var(--nabd-color-text-secondary)', fontWeight: 700 }}>
              الحالة: {deviceLock === null ? '…' : deviceLock ? 'مفعّل' : 'معطّل'}
            </span>
            <button
              onClick={() => void toggleLock(!deviceLock)} disabled={busy || deviceLock === null}
              style={{ padding: '8px 18px', borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 700,
                background: deviceLock ? 'var(--nabd-color-status-danger-bg)' : 'var(--nabd-color-status-success-bg)',
                color: deviceLock ? 'var(--nabd-color-status-danger-fg)' : 'var(--nabd-color-status-success-fg)', border: '1px solid currentColor' }}
            >
              {deviceLock ? 'إيقاف القفل' : 'تفعيل القفل على هذا المتصفح'}
            </button>
          </div>
          {boundDevices.length > 0 && (
            <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
              {boundDevices.map((d: any, i: number) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--nabd-color-text-secondary)' }}>
                  <span>{d.name || 'متصفح'} · {d.ua || ''}</span>
                  <span>آخر ظهور: {d.last_seen_at ? new Date(d.last_seen_at).toLocaleString('ar-u-ca-gregory') : '—'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        </>
        )}

        {tunables && tunables.length > 0 && (
          <div data-testid="security-tunables" style={{
            borderRadius: 16, padding: 20, marginTop: 24,
            background: 'var(--nabd-color-glass-scrim)', border: '1px solid var(--nabd-color-border-subtle)',
          }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>إعدادات الأمان الحالية — للاطلاع فقط</h2>
            <p style={{ color: 'var(--nabd-color-text-secondary)', fontSize: 13, lineHeight: 1.9, marginBottom: 14 }}>
              هذه القيم هي المفعّلة فعلياً في الخدمة الآن، وتُقرأ من ثوابت الخدمات المالكة لها. لا يمكن تعديلها من هذه الصفحة.
            </p>
            {Object.entries(TUNABLE_GROUP_LABELS_AR).map(([group, groupLabel]) => {
              const rows = tunables.filter((x) => x.group === group);
              if (rows.length === 0) return null;
              return (
                <div key={group} style={{ marginBottom: 16 }}>
                  <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>{groupLabel}</h3>
                  <div style={{ display: 'grid', gap: 8 }}>
                    {rows.map((x) => (
                      <div key={x.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13 }}>
                        <span style={{ color: 'var(--nabd-color-text-secondary)' }}>
                          {TUNABLE_LABELS_AR[x.key] || x.key}
                          <span style={{ color: 'var(--nabd-color-text-tertiary)', fontSize: 11 }}>
                            {' · '}{x.constant || x.env_key || ''}
                          </span>
                        </span>
                        <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{formatTunableValue(x)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
