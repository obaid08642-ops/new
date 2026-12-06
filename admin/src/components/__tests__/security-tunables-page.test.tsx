// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const calls: string[] = [];
const tunablesPayload = {
  read_only: true,
  tunables: [
    { key: 'otp.max_per_number_per_hour', group: 'otp', value: 5, unit: 'count', source_file: 'backend/src/common/otp-abuse.service.ts', constant: 'MAX_OTP_PER_NUMBER_PER_HOUR', env_key: null, fallback_value: 5, effective_source: 'constant' },
    { key: 'login_lock.max_lock_seconds', group: 'login_lock', value: 900, unit: 'seconds', source_file: 'backend/src/common/login-lock.service.ts', constant: 'MAX_LOCK_SECONDS', env_key: null, fallback_value: 900, effective_source: 'constant' },
    { key: 'step_up.token_ttl_seconds', group: 'step_up', value: 120, unit: 'seconds', source_file: 'backend/src/common/step-up.guard.ts', constant: 'STEP_UP_TTL', env_key: null, fallback_value: 120, effective_source: 'constant' },
    { key: 'admin_session.idle_ttl_seconds', group: 'admin_session', value: 900, unit: 'seconds', source_file: 'backend/src/modules/auth/admin-session.service.ts', constant: 'ADMIN_IDLE_TTL_SECONDS', env_key: null, fallback_value: 900, effective_source: 'constant' },
    { key: 'password_policy.breach_lookup_enabled', group: 'password_policy', value: true, unit: 'flag', source_file: 'backend/src/common/password-security.service.ts', constant: null, env_key: 'PASSWORD_BREACH_LOOKUP', fallback_value: true, effective_source: 'constant' },
  ],
};

vi.mock('next/head', () => ({ default: () => null }));
vi.mock('@simplewebauthn/browser', () => ({ startRegistration: vi.fn() }));
vi.mock('../../utils/api', () => ({
  apiFetch: vi.fn(async (path: string) => {
    calls.push(path);
    if (path === '/auth/passkey/eligibility') return { eligible: true };
    if (path === '/auth/passkey/devices') return [];
    if (path === '/api/admin/admin/devices') return [];
    if (path === '/auth/me') return { device_lock_enabled: false };
    if (path === '/api/admin/admin/security/tunables') return tunablesPayload;
    throw new Error(`unexpected path ${path}`);
  }),
}));

import AdminSecurity from '../../pages/admin/security';

let host: HTMLDivElement; let root: Root;
beforeEach(() => { calls.length = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const open = async () => { await act(async () => { root.render(<AdminSecurity />); }); await flush(); };

describe('admin security page — FP-A-40 read-only tunables', () => {
  it('loads the tunables from GET /admin/security/tunables and renders them in Arabic', async () => {
    await open();
    expect(calls).toContain('/api/admin/admin/security/tunables');
    const section = host.querySelector('[data-testid="security-tunables"]') as HTMLElement;
    expect(section).not.toBeNull();
    const text = section.textContent ?? '';
    expect(text).toContain('إعدادات الأمان الحالية — للاطلاع فقط');
    expect(text).toContain('حدود رموز التحقق (OTP)');
    expect(text).toContain('أقصى عدد رموز لرقم واحد في الساعة');
    expect(text).toContain('MAX_OTP_PER_NUMBER_PER_HOUR');
    expect(text).toContain('أقصى مدة للقفل');
    expect(text).toContain('900 ثانية');
    expect(text).toContain('صلاحية رمز التحقق الإضافي');
    expect(text).toContain('120 ثانية');
    expect(text).toContain('مهلة خمول جلسة الإدارة');
    expect(text).toContain('فحص كلمات المرور المسرّبة');
    expect(text).toContain('مفعّل');
  });

  it('the tunables section is read-only: no inputs and no buttons inside it', async () => {
    await open();
    const section = host.querySelector('[data-testid="security-tunables"]') as HTMLElement;
    expect(section.querySelectorAll('input')).toHaveLength(0);
    expect(section.querySelectorAll('button')).toHaveLength(0);
    expect(section.querySelectorAll('select, textarea')).toHaveLength(0);
  });

  it('the page still renders when the tunables endpoint fails (section stays hidden)', async () => {
    const { apiFetch } = await import('../../utils/api');
    (apiFetch as any).mockImplementation(async (path: string) => {
      if (path === '/auth/passkey/eligibility') return { eligible: true };
      if (path === '/auth/passkey/devices') return [];
      if (path === '/api/admin/admin/devices') return [];
      if (path === '/auth/me') return { device_lock_enabled: false };
      throw new Error('HTTP 403');
    });
    await open();
    expect(host.querySelector('[data-testid="security-tunables"]')).toBeNull();
    expect(host.textContent).toContain('الأمان — مفاتيح الدخول (Passkey)');
  });
});
