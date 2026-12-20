import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useEffect,
  useRef,
} from 'react';
import { useColorScheme as useDeviceColorScheme } from 'react-native';
import { getLocales } from 'react-native-localize';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Colors } from '../theme';
import { LanguageManager } from '../i18n/LanguageManager';
import { pickDeviceLanguage } from '../i18n/deviceLanguage';
import { config as appConfig } from '../core/config';
import { subscribeDeepLinkLanguage, takeDeepLinkLanguage } from '../navigation/deepLinkLanguage';
import { apiFetch, hasSession } from '../utils/api';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
export type ThemeMode = 'light' | 'dark' | 'system';
export type LangCode = 'ar' | 'en' | 'ur' | 'hi' | 'bn' | 'fil';

export const LANGUAGES: {
  code: LangCode;
  label: string;
  native: string;
  flag: string;
  rtl: boolean;
}[] = [
  { code: 'ar', label: 'Arabic', /* i18n-ok: English exonym, the list's second line */ native: 'العربية', flag: 'SA', rtl: true },
  { code: 'en', label: 'English', native: 'English', flag: 'GB', rtl: false },
  { code: 'ur', label: 'Urdu', /* i18n-ok: English exonym, the list's second line */ native: 'اردو', flag: 'PK', rtl: true },
  { code: 'hi', label: 'Hindi', /* i18n-ok: English exonym, the list's second line */ native: 'हिन्दी', flag: 'IN', rtl: false },
  { code: 'bn', label: 'Bengali', /* i18n-ok: English exonym, the list's second line */ native: 'বাংলা', flag: 'BD', rtl: false },
  { code: 'fil', label: 'Filipino', native: 'Filipino', flag: 'PH', rtl: false },
];

// ---------------------------------------------------------------------------
// Storage keys
// ---------------------------------------------------------------------------
const STORAGE_THEME = '@nabdah_theme_mode';
const STORAGE_LANG = '@nabdah_language';

function detectDeviceLanguage(): LangCode {
  return pickDeviceLanguage(getLocales());
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------
interface AppContextValue {
  themeMode: ThemeMode;
  isDark: boolean;
  colors: typeof Colors.light;
  setThemeMode: (m: ThemeMode) => void;
  toggleTheme: () => void;
  lang: LangCode;
  isRTL: boolean;
  setLang: (l: LangCode) => void;
  config: any;
  refreshConfig: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const deviceScheme = useDeviceColorScheme();
  const [themeMode, setThemeModeState] = useState<ThemeMode>('system');
  const [lang, setLangState] = useState<LangCode>(() => detectDeviceLanguage());
  const [runtimeConfig, setRuntimeConfig] = useState<any>({});
  // set once a deep link chose the language, so the stored language read at start-up does not undo it
  const linkedLangApplied = useRef(false);

  const refreshConfig = useCallback(async () => {
    try {
      const res = await fetch(`${appConfig.apiBaseUrl}/config`);
      if (res.ok) {
        const data = await res.json();
        setRuntimeConfig(data);
      }
    } catch (_err) {
      // Fail silently, keep default configurations
    }
  }, []);

  // Hydrate persisted preferences and fetch remote configuration
  useEffect(() => {
    (async () => {
      try {
        const [savedTheme, savedLang] = await Promise.all([
          AsyncStorage.getItem(STORAGE_THEME),
          AsyncStorage.getItem(STORAGE_LANG),
        ]);
        if (
          savedTheme === 'light' ||
          savedTheme === 'dark' ||
          savedTheme === 'system'
        ) {
          setThemeModeState(savedTheme);
        }
        // A deep link's language (/{locale}/ prefix) wins over the saved one: apply it like the picker does
        const linked = takeDeepLinkLanguage();
        if (linked) {
          setLangRef.current(linked);
        } else if (linkedLangApplied.current) {
          /* a deep link already set the language while storage was loading */
        } else if (savedLang && LANGUAGES.some((language) => language.code === savedLang)) {
          setLangState(savedLang as LangCode);
          // Keep the i18n engine (and every DB field picker) in sync
          try { LanguageManager.getInstance().setLanguage(savedLang as LangCode, false); } catch {}
        }
      } catch (_storageErr) {
        /* keep defaults */
      }
    })();
    refreshConfig();
  }, [refreshConfig]);

  const isDark =
    themeMode === 'system' ? deviceScheme === 'dark' : themeMode === 'dark';
  const colors = isDark ? Colors.dark : Colors.light;
  const isRTL = LANGUAGES.find((l) => l.code === lang)?.rtl ?? true;

  const setThemeMode = useCallback((m: ThemeMode) => {
    setThemeModeState(m);
    AsyncStorage.setItem(STORAGE_THEME, m).catch((_err) => {
      /* handled */
    });
  }, []);

  // Toggle what the user SEES, not the stored mode: in mode 'system' on a dark device the screen is dark while the
  // mode is 'system', so flipping the stored mode ('system' is not 'dark', so the next is 'dark') changed nothing.
  const toggleTheme = useCallback(() => {
    setThemeMode(isDark ? 'light' : 'dark');
  }, [isDark, setThemeMode]);

  const setLang = useCallback((l: LangCode) => {
    setLangState(l);
    AsyncStorage.setItem(STORAGE_LANG, l).catch((_err) => {
      /* handled */
    });
    // Sync the shared i18n engine so pickDbField/currentDbLang render DB
    // content (drug names, descriptions...) in the newly selected language.
    try { LanguageManager.getInstance().setLanguage(l as any, false); } catch {}
    // The server renders notifications/e-mails from the stored users.locale (audit5 F-09): when a session exists,
    // mirror the choice there too, via PATCH /users/me — the allowlisted display-profile route whose DTO carries
    // `locale` (PATCH /users/me/profile writes health fields only; locale is not in its editable set). Fire-and-
    // forget with the same tolerance as the storage write — never block the switch, never throw; logged out it is
    // a no-op.
    void (async () => {
      try {
        if (await hasSession()) {
          await apiFetch('/users/me', { method: 'PATCH', body: JSON.stringify({ locale: l }) });
        }
      } catch { /* the local switch already happened; the server copy catches up at the next sign-in */ }
    })();
  }, []);

  // Deep links that arrive while the app runs (or after hydration) switch the language the same way.
  const setLangRef = useRef(setLang);
  setLangRef.current = setLang;
  useEffect(
    () =>
      subscribeDeepLinkLanguage(() => {
        const linked = takeDeepLinkLanguage();
        if (!linked) return;
        linkedLangApplied.current = true;
        setLangRef.current(linked);
      }),
    [],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      themeMode,
      isDark,
      colors,
      setThemeMode,
      toggleTheme,
      lang,
      isRTL,
      setLang,
      config: runtimeConfig,
      refreshConfig,
    }),
    [themeMode, isDark, colors, setThemeMode, toggleTheme, lang, isRTL, setLang, runtimeConfig, refreshConfig],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    return {
      themeMode: 'light',
      isDark: false,
      colors: Colors.light,
      setThemeMode: () => {},
      toggleTheme: () => {},
      lang: 'ar',
      isRTL: true,
      setLang: () => {},
      config: {},
      refreshConfig: async () => {},
    };
  }
  return ctx;
}

export function useThemeColors() {
  return useApp().colors;
}
