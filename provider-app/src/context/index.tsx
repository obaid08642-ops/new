/**
 * NABDAH PLUS — All Context Providers
 * Theme · Language · Auth · Toast
 */
import React, {
 createContext, useContext, useState, useEffect,
 useCallback, useRef, ReactNode
} from 'react';
import {
 Animated, View, Text, StyleSheet, I18nManager,
 Appearance, AppState, AppStateStatus, Platform
} from 'react-native';
import * as LocalAuth from 'expo-local-authentication';
import { getTheme, type ThemeMode, type Theme, API_BASE } from '../constants';
import { I } from '../components/icons';
import { isRtlLang, langFromCode, translate, type Lang, type TKey } from '../i18n';
import { Vault, Tokens, SessionMgr, RateLimiter, Audit, SK, Validate, Biometric, buildHeaders, DeviceId } from '../security/Security';
import { mapAccountStatus } from '../utils/accountStatus';
import { apiReachable, refreshOutcome } from '../utils/session';
import { timedFetch } from '../api/timedFetch';

// ═══════════════════════════════════════
// THEME
// ═══════════════════════════════════════
interface ThemeCtxType { mode: ThemeMode; theme: Theme; toggle: () => void; set: (m: ThemeMode) => void; }
const ThemeCtx = createContext<ThemeCtxType | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
 const systemMode = (Appearance.getColorScheme() as 'light' | 'dark' | null) ?? 'light';
 const [mode, setModeState] = useState<ThemeMode>('system');
 const [systemColor, setSystemColor] = useState<'light' | 'dark'>(systemMode);

  useEffect(() => {
    Vault.get('THEME_MODE').then(saved => {
      if (saved === 'light' || saved === 'dark' || saved === 'system') setModeState(saved);
    });
    const sub = Appearance.addChangeListener(({ colorScheme }) => {
      if (colorScheme !== 'light' && colorScheme !== 'dark') return;
      setSystemColor(colorScheme);
    });
    return () => sub.remove();
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    Vault.set('THEME_MODE', next);
  }, []);

  const toggle = useCallback(() => {
    setModeState(prev => {
      const effective = prev === 'system' ? systemColor : prev;
      const next = effective === 'light' ? 'dark' : 'light';
      Vault.set('THEME_MODE', next);
      return next;
    });
  }, [systemColor]);

 const effectiveMode = mode === 'system' ? systemColor : mode;
 return (
 <ThemeCtx.Provider value={{ mode, theme: getTheme(effectiveMode), toggle, set: setMode }}>
 {children}
 </ThemeCtx.Provider>
 );
}
export const useTheme = (): ThemeCtxType => {
 const c = useContext(ThemeCtx);
 if (!c) throw new Error('useTheme outside ThemeProvider');
 return c;
};

// ═══════════════════════════════════════
// LANGUAGE
// ═══════════════════════════════════════
interface LangCtxType { lang: Lang; isRTL: boolean; toggle: () => void; set: (l: Lang) => void; t: (k: TKey, params?: Record<string, string | number>) => string; }
const LangCtx = createContext<LangCtxType | null>(null);

export function LangProvider({ children }: { children: ReactNode }) {
 const deviceCode = (() => {
   try { return String(Intl.DateTimeFormat().resolvedOptions().locale || '').split('-')[0].toLowerCase(); } catch { return ''; }
 })();
 // the device language if the app has it (Arabic or English), else English
 const deviceLang: Lang = langFromCode(deviceCode) ?? 'en';
 const [lang, setLangState] = useState<Lang>(deviceLang);

  useEffect(() => {
    Vault.get('APP_LANG').then(saved => {
      const stored = langFromCode(saved);
      if (stored) {
        setLangState(stored);
        I18nManager.forceRTL(isRtlLang(stored));
      } else {
        I18nManager.forceRTL(isRtlLang(deviceLang));
      }
    });
  }, [deviceLang]);

  const set = useCallback((l: Lang) => {
    setLangState(l);
    I18nManager.forceRTL(isRtlLang(l));
    Vault.set('APP_LANG', l);
  }, []);

 const toggle = useCallback(() => set(lang === 'ar' ? 'en' : 'ar'), [lang, set]);

 const t = useCallback((k: TKey, params?: Record<string, string | number>): string => translate(lang, k, params), [lang]);

 return (
 <LangCtx.Provider value={{ lang, isRTL: isRtlLang(lang), toggle, set, t }}>
 {children}
 </LangCtx.Provider>
 );
}
export const useLang = (): LangCtxType => {
 const c = useContext(LangCtx);
 if (!c) throw new Error('useLang outside LangProvider');
 return c;
};

// ═══════════════════════════════════════
// TOAST
// ═══════════════════════════════════════
export type ToastType = 'success' | 'error' | 'warning' | 'info';
interface ToastCtxType { show: (msg: string, type?: ToastType, dur?: number) => void; }
const ToastCtx = createContext<ToastCtxType | null>(null);

function ToastItem({ msg, type, onDone }: { msg: string; type: ToastType; onDone: () => void }) {
 const { theme } = useTheme();
 const y = useRef(new Animated.Value(-100)).current;
 const op = useRef(new Animated.Value(0)).current;
 const cfg: Record<ToastType,{bg:string;icon:string}> = {
 success:{ bg:theme.success, icon:'check-circle' },
 error: { bg:theme.danger, icon:'alert-circle' },
 warning:{ bg:theme.warn, icon:'alert' },
 info: { bg:theme.info, icon:'info' },
 };
 const { bg, icon } = cfg[type];

 useEffect(() => {
 Animated.parallel([
 Animated.spring(y, { toValue:0, tension:80, friction:10, useNativeDriver:true }),
 Animated.timing(op, { toValue:1, duration:200, useNativeDriver:true }),
 ]).start();
 const t = setTimeout(() => {
 Animated.parallel([
 Animated.timing(y, { toValue:-100, duration:280, useNativeDriver:true }),
 Animated.timing(op, { toValue:0, duration:280, useNativeDriver:true }),
 ]).start(onDone);
 }, 3200);
 return () => clearTimeout(t);
 }, []);

 return (
 <Animated.View style={[tStyles.toast, { backgroundColor:bg, transform:[{translateY:y}], opacity:op }]}>
 <I name={icon} size={20} color={theme.textInv} />
 <Text style={tStyles.toastTxt} numberOfLines={2}>{msg}</Text>
 </Animated.View>
 );
}

export function ToastProvider({ children }: { children: ReactNode }) {
 const [item, setItem] = useState<{ msg:string; type:ToastType; id:number } | null>(null);
 const counter = useRef(0);
 const show = useCallback((msg: string, type: ToastType = 'success') => {
 counter.current++;
 setItem({ msg, type, id: counter.current });
 }, []);
 return (
 <ToastCtx.Provider value={{ show }}>
 {children}
 {item && <ToastItem key={item.id} msg={item.msg} type={item.type} onDone={() => setItem(null)} />}
 </ToastCtx.Provider>
 );
}
export const useToast = (): ToastCtxType => {
 const c = useContext(ToastCtx);
 if (!c) throw new Error('useToast outside ToastProvider');
 return c;
};

// ═══════════════════════════════════════
// AUTH
// ═══════════════════════════════════════
export type AppStateStatusType = 'checking' | 'logged_out' | 'logged_in' | 'suspended' | 'pending' | 'needs_changes' | 'rejected' | 'offline';

interface User {
 id: string; name: string; displayName: string;
 email: string; phone: string; providerType: string;
 status: string; avatar?: string; isOnline: boolean;
 subId?: string; role?: string; permissions?: string[];
 emailVerified?: boolean;
}
interface AuthCtxType {
 user: User | null; isLoading: boolean; isLoggedIn: boolean; appState: AppStateStatusType;
 login: (id: string, pass: string) => Promise<{ ok: boolean; err?: string }>;
 bioLogin: () => Promise<{ ok: boolean; err?: string }>;
 enableBiometric: () => Promise<boolean>;
 logout: () => Promise<void>;
 updateUser: (d: Partial<User>) => void;
 toggleOnline: () => void;
 refreshSession: () => Promise<void>;
}
const AuthCtx = createContext<AuthCtxType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [appState, setAppState] = useState<AppStateStatusType>('checking');
  const { t, lang } = useLang();
  const { show } = useToast();

  useEffect(() => { refreshSession(); }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s: AppStateStatus) => {
      if (s === 'active' && user) refreshSession();
    });
    return () => sub.remove();
  }, [user]);

  const refreshSession = async () => {
    try {
      // The app's own API decides "offline" (it used to be a HEAD to https://1.1.1.1). A signed-in provider without a
      // connection sees the offline screen; a visitor without a connection sees the welcome screen.
      const reachable = await apiReachable(API_BASE);
      if (!reachable) {
        setAppState((await Tokens.getRefresh()) ? 'offline' : 'logged_out');
        setLoading(false);
        return;
      }
      const isBio = await Vault.get(SK.BIOENABLED);
      if (isBio === 'true') {
        const refresh = await Tokens.getRefresh();
        if (refresh) {
          // Do not silently refresh; leave appState as 'logged_out' to prompt biometric
          setAppState('logged_out');
          setLoading(false);
          return;
        }
      }
      const outcome = await refreshDetailed();
      // A server that does not answer is not a reason to sign the provider out: keep the session and offer a retry.
      if (outcome === 'unreachable') { setAppState('offline'); return; }
      if (outcome !== 'ok') { await logout(); return; }
    } catch (e) {
      if (__DEV__) console.warn('[Auth] refreshSession error', e);
      setAppState('logged_out');
    } finally {
      setLoading(false);
    }
  };

  const mapBackendResponseToUser = (data: any): User => ({
    id: data.provider_id,
    name: data.profile?.display_name_en || data.profile?.display_name_ar || data.account?.email || 'Nabd Provider',
    displayName: data.profile?.display_name_en || data.profile?.display_name_ar || data.account?.email || 'Nabd Provider',
    email: data.account?.email || '',
    // Needs-review issue 1175: the server says whether the email is verified; having an email does not.
    emailVerified: data.account?.email_verified === true,
    phone: data.profile?.phones?.[0]?.number || '',
    providerType: data.provider_type,
    status: data.profile_status,
    // Availability is operational state, not a profile default; it is updated only by the availability endpoint.
    isOnline: false,
    subId: data.provider_id.substring(0, 8).toUpperCase(),
    role: data.role,
    permissions: data.permissions
  });

  const checkAppStatus = (status: string) => {
    // server statuses: pending_admin_approval, under_review, needs_changes, rejected, suspended, approved (see utils/accountStatus)
    const next = mapAccountStatus(status);
    setAppState(next);
    return next === 'logged_in';
  };

  const refreshDetailed = async (): Promise<'ok' | 'blocked' | 'denied' | 'unreachable'> => {
    const refresh = await Tokens.getRefresh();
    const sessionId = await Tokens.getSessionId();
    if (!refresh || !sessionId) return 'denied';
    let res: Response | null = null;
    try {
      const deviceId = await DeviceId.get();
      const headers = await buildHeaders(false);
      const customIp = await Vault.get(SK.CUSTOM_API_IP);
      const baseUrl = customIp ? `http://${customIp}:8002/api/v1` : API_BASE;
      res = await timedFetch(`${baseUrl}/provider/auth/refresh`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ refresh_token: refresh, session_id: sessionId, device_identifier: deviceId })
      });
    } catch {
      return 'unreachable';
    }
    const outcome = refreshOutcome(res);
    if (outcome !== 'ok') return outcome;
    try {
      const data = await res.json();
      await Tokens.save(data.access_token, data.refresh_token, sessionId, data.provider_id, data.provider_type);
      const u = mapBackendResponseToUser(data);
      setUser(u);
      if (!checkAppStatus(u.status)) return 'blocked';
      await syncOnline(u.providerType);
      return 'ok';
    } catch {
      return 'unreachable';
    }
  };
  const tryRefresh = async (): Promise<boolean> => (await refreshDetailed()) === 'ok';

  // A2-6: the patient instant-consult broadcast reads the doctor_instant_availability collection, whose only
  // writer is PUT /doctors/me/instant-availability — a route no client called, so a doctor who switched
  // "online" here (the provideravailability store, for order routing) could never be matched for an instant
  // consultation. A doctor's online switch now drives BOTH stores: the toggle writes both, and sign-in /
  // session refresh re-aligns the consult store with the ops switch. Other provider types have no consult
  // store (the backend route is doctors-only), so they are skipped. Best-effort: a failed write is retried
  // by the next toggle or sign-in; the ops switch stays the one the UI shows.
  const syncInstantConsult = async (available: boolean, providerType?: string) => {
    const pt = providerType ?? user?.providerType;
    if (pt !== 'doctor' && pt !== 'physician') return;
    try {
      const headers = await buildHeaders(true);
      await timedFetch(`${API_BASE}/doctors/me/instant-availability`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ available }),
      });
    } catch { /* aligned again on the next toggle or sign-in */ }
  };

  // The server holds the provider's online switch; the app used to start from "offline" whatever it said.
  const syncOnline = async (providerType?: string) => {
    try {
      const headers = await buildHeaders(true);
      const res = await timedFetch(`${API_BASE}/provider/ops/availability/instant`, { method: 'GET', headers });
      if (!res.ok) return;
      const data = await res.json();
      updateUser({ isOnline: data?.instant_available === true });
      await syncInstantConsult(data?.instant_available === true, providerType);
    } catch { /* the switch keeps its last known value */ }
  };

  const login = async (identifier: string, password: string): Promise<{ ok: boolean; err?: string }> => {
    const key = `login_${identifier}`;
    if (!RateLimiter.check(key, 5, 15 * 60 * 1000)) {
      const min = Math.ceil(RateLimiter.remaining(key) / 60000);
      return { ok: false, err: `محاولات كثيرة جداً. حاول بعد ${min} دقيقة.` };
    }
    try {
      const deviceId = await DeviceId.get();
      const headers = await buildHeaders(false);
      const customIp = await Vault.get(SK.CUSTOM_API_IP);
      const baseUrl = customIp ? `http://${customIp}:8002/api/v1` : API_BASE;
      const res = await timedFetch(`${baseUrl}/provider/auth/login`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: identifier, password, meta: { device_identifier: deviceId } })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'فشل تسجيل الدخول');
      
      await Tokens.save(data.access_token, data.refresh_token, data.session_id, data.provider_id, data.provider_type);
      const u = mapBackendResponseToUser(data);
      setUser(u);
      if (!checkAppStatus(u.status)) return { ok: false, err: mapAccountStatus(u.status) === 'suspended' ? 'الحساب موقوف' : 'الحساب غير معتمد بعد' };
      RateLimiter.reset(key);
      Audit.log('login', true, { provider: u.providerType });
      await syncOnline(u.providerType);
      return { ok: true };
    } catch (e: any) {
      Audit.log('login_fail', false, { identifier });
      return { ok: false, err: e?.message || t('serverErr') };
    }
  };

  const enableBiometric = async () => {
    const bioAvailable = await Biometric.isAvailable();
    if (!bioAvailable) return false;
    const { success } = await LocalAuth.authenticateAsync({ promptMessage: 'Enable Biometric Login' });
    if (success) {
      await Vault.set(SK.BIOENABLED, 'true');
      Audit.log('biometric_enabled', true);
      return true;
    }
    return false;
  };

  const bioLogin = async (): Promise<{ ok: boolean; err?: string }> => {
    try {
      const refresh = await Tokens.getRefresh();
      const bioEnabled = await Vault.get(SK.BIOENABLED);
      if (!refresh || bioEnabled !== 'true') {
        return { ok: false, err: 'يرجى تسجيل الدخول وإعداد البصمة أولاً' };
      }
      
      const { success } = await LocalAuth.authenticateAsync({ promptMessage: 'Unlock Nabd+' });
      if (!success) return { ok: false, err: 'فشل التحقق من البصمة' };

      const ok = await tryRefresh();
      if (ok) {
        Audit.log('biometric_login', true);
        return { ok: true };
      }
      return { ok: false, err: 'فشل تحديث الجلسة. يرجى تسجيل الدخول مرة أخرى.' };
    } catch (e: any) {
      return { ok: false, err: t('serverErr') };
    }
  };

  const logout = async () => {
    try {
      const sessionId = await Tokens.getSessionId();
      if (sessionId) {
        const headers = await buildHeaders(false);
        await timedFetch(`${API_BASE}/provider/auth/logout`, { method: 'POST', headers, body: JSON.stringify({ session_id: sessionId }) });
      }
    } catch (e) {}
    Audit.log('logout', true);
    SessionMgr.stop();
    await Tokens.clear();
    setAppState('logged_out');
    setUser(null);
  };

 const updateUser = (data: Partial<User>) => {
 setUser(prev => {
 if (!prev) return null;
 const next = { ...prev, ...data };
 return next;
 });
 };

  const toggleOnline = async () => {
  const next = !user?.isOnline;
  // Optimistic update
  updateUser({ isOnline: next });
  Audit.log('toggle_online', next);
  try {
  const headers = await buildHeaders(true);
  const res = await timedFetch(`${API_BASE}/provider/ops/availability/toggle-instant`, {
 method: 'POST',
 headers,
 body: JSON.stringify({ available: next }),
 });
 if (!res.ok) throw new Error('Toggle failed');
 const data = await res.json();
 updateUser({ isOnline: data.instant_available });
 await syncInstantConsult(data.instant_available === true);
 } catch (err) {
 // Revert optimistic update on failure
 updateUser({ isOnline: !next });
 show('حدث خطأ في تحديث الحالة', 'error');
 }
 };

 return (
 <AuthCtx.Provider value={{
  user,
   isLoading: loading,
   isLoggedIn: !!user && appState === 'logged_in',
   appState,
   login,
   bioLogin,
   enableBiometric,
   logout,
   updateUser,
   toggleOnline,
   refreshSession,
  }}>
 {children}
 </AuthCtx.Provider>
 );
}
export const useAuth = (): AuthCtxType => {
 const c = useContext(AuthCtx);
 if (!c) throw new Error('useAuth outside AuthProvider');
 return c;
};

// ═══════════════════════════════════════
// ROOT PROVIDER
// ═══════════════════════════════════════
export function RootProvider({ children }: { children: ReactNode }) {
 return (
 <ThemeProvider>
 <LangProvider>
 <ToastProvider>
 <AuthProvider>{children}</AuthProvider>
 </ToastProvider>
 </LangProvider>
 </ThemeProvider>
 );
}

// ─── Toast styles ─────────────────────────────────────────────────────────────
const tStyles = StyleSheet.create({
 toast: {
 position: 'absolute', top: 55, left: 16, right: 16, zIndex: 9999,
 flexDirection: 'row', alignItems: 'center', gap: 12,
 borderRadius: 16, paddingHorizontal: 16, paddingVertical: 14,
 shadowColor: '#000', shadowOffset:{width:0,height:6},
 shadowOpacity:0.35, shadowRadius:10, elevation:12,
 },
 toastTxt: { flex:1, color:'#FFF', fontSize:15, fontWeight:'500', lineHeight:20 },
});
