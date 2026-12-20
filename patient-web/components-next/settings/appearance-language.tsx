"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Radio, Segmented } from "@/components-next/ui-generated/components/Controls";
import { THEME_STORAGE_KEY, isTheme, saveThemeChoice, type Theme } from "@/app/theme";
import { localeLabels, locales, type Locale } from "@/lib/i18n";
import { syncProfileLocale } from "@/lib/i18n/sync-locale";
import { readMarketChoice, saveMarketChoice, syncAccountMarket } from "@/lib/market/market-choice";
import type { MarketClientConfig } from "@/lib/market/market-defaults-data";
import { FlushCard, Group } from "./settings-kit";
import styles from "./settings.module.css";

type Mode = Theme | "system";

/** English names of the languages, shown beside each native name as on the board (canvas/Settings). */
const ENGLISH_NAME: Record<Locale, string> = { ar: "Arabic", en: "English", ur: "Urdu", hi: "Hindi", bn: "Bengali", fil: "Filipino" };

function applyTheme(next: Mode) {
  const root = document.documentElement;
  const resolved: Theme = next === "system" ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : next;
  // Both hooks, always together (app/theme.ts explains why).
  root.setAttribute("data-theme", resolved);
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
}

/**
 * The top sections of canvas/Settings: appearance (a segmented control, kept on this device), country
 * (EG-4: Automatic = account/IP/default resolved by the backend; an explicit served country pins this
 * device and, signed in, the account) and language (a radio list inside the resolved market's locales -
 * Egypt offers ar/en only; choosing one opens this page in that language).
 */
export function AppearanceLanguage({ locale, market }: { locale: Locale; market?: MarketClientConfig }) {
  const t = useTranslations("NotificationSettings");
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("system");
  const [countryChoice, setCountryChoice] = useState<string | null>(null);

  useEffect(() => {
    let stored: string | null = null;
    try { stored = window.localStorage.getItem(THEME_STORAGE_KEY); } catch { /* private mode: follow the system */ }
    setMode(isTheme(stored) ? stored : "system");
    setCountryChoice(readMarketChoice());
  }, []);

  function chooseCountry(next: string | null) {
    setCountryChoice(next);
    saveMarketChoice(next);
    syncAccountMarket(next);
    router.refresh();
  }

  const availableMarkets = market?.available_markets?.length ? market.available_markets : [{ market_id: "SA", country: "SA" }];
  const marketLocales = locales.filter((code) => !market || market.locales.enabled.includes(code));
  const languageOptions = marketLocales.length ? marketLocales : [...locales];
  const countryName = (code: string) => {
    try { return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code; } catch { return code; }
  };

  function chooseMode(next: string) {
    const value: Mode = next === "light" || next === "dark" ? next : "system";
    setMode(value);
    applyTheme(value);
    saveThemeChoice(value);
  }

  return (
    <>
      <Group id="appearance" title={t("appearance")}>
        <Segmented
          label={t("appearance")}
          value={mode}
          onChange={chooseMode}
          options={[
            { value: "system", label: t("appearanceAuto") },
            { value: "light", label: t("appearanceLight") },
            { value: "dark", label: t("appearanceDark") },
          ]}
        />
        <p className={styles.hint}>{t("appearanceHint")}</p>
      </Group>
      <Group id="country" title={t("country")}>
        <FlushCard>
          <div role="radiogroup" aria-label={t("country")} className={styles.list}>
            <Radio
              label={t("countryAutomatic")}
              meta={market ? countryName(market.country) : undefined}
              selected={countryChoice === null}
              divider
              onChange={() => { if (countryChoice !== null) chooseCountry(null); }}
            />
            {availableMarkets.map((m, index) => (
              <Radio
                key={m.market_id}
                label={countryName(m.country)}
                meta={m.country}
                selected={countryChoice === m.market_id}
                divider={index < availableMarkets.length - 1}
                onChange={() => { if (countryChoice !== m.market_id) chooseCountry(m.market_id); }}
              />
            ))}
          </div>
        </FlushCard>
        <p className={styles.hint}>{t("countryHint")}</p>
      </Group>
      <Group id="language" title={t("language")}>
        <FlushCard>
          <div role="radiogroup" aria-label={t("language")} className={styles.list}>
            {languageOptions.map((code, index) => (
              <Radio
                key={code}
                label={localeLabels[code]}
                meta={ENGLISH_NAME[code]}
                selected={code === locale}
                divider={index < languageOptions.length - 1}
                onChange={() => { if (code !== locale) { syncProfileLocale(code); router.push(`/${code}/settings/language`); } }}
              />
            ))}
          </div>
        </FlushCard>
      </Group>
    </>
  );
}
