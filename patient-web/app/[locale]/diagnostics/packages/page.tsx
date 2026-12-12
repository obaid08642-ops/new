import { LocalizedField } from "@/components-next/ui/localized-field";
import { getMarketConfig } from "@/lib/market/market-config";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { isLabCategory } from "@/lib/lab-categories";
import { extractLabServices } from "@/lib/api/labs";
import { patientApiUrl } from "@/lib/api/patient-api-url";
import { publicReadSignal } from "@/lib/api/public-timeout";
import { isLocale } from "@/lib/i18n";
import { hubMetadata } from "@/lib/seo";
import { ConsultPage } from "@/components-next/consult/consult-page";
import { ConsultState } from "@/components-next/consult/consult-state";
import { diagArtKey } from "@/components-next/ui-generated/icons/diag-art";
import { LAB, PackageCard, SearchForm, money } from "@/components-next/diagnostics/diag-parts";
import styles from "@/components-next/diagnostics/diag.module.css";
import { pickName, pickTexts , perLocaleOf } from "@/lib/i18n/localized";

type Props = { params: Promise<{ locale: string }>; searchParams?: Promise<{ q?: string; category?: string }> };

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "HubSeo" });
  return hubMetadata(locale, "/diagnostics/packages", t("diagnostics/packages.title"), t("diagnostics/packages.description"));
}

/** The lab packages (canvas/ServiceHub, "باقات الفحوصات"): a search and a category in the URL, one package card per live package. */
export default async function LabsPackagesPage({ params, searchParams }: Props) {
  const currency = (await getMarketConfig()).currency.code;
  const { locale } = await params;
  const query = (await searchParams) ?? {};
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("LabsPackages");
  const w = await getTranslations("DiagWeb");
  const search = (query.q ?? "").trim();
  const category = (query.category ?? "").trim();
  // The packages endpoint (as the app and the hub read it), narrowed here by the name and the category in the URL.
  const response = await fetch(patientApiUrl("/labs/packages"), { signal: publicReadSignal(), headers: { Accept: "application/json" }, cache: "no-store" }).catch(() => null);
  const backHref = `/${locale}/diagnostics`;
  if (!response || !response.ok) {
    return (
      <ConsultPage locale={locale} title={t("title")} backHref={backHref}>
        <ConsultState kind="error" title={t("unavailableTitle")} body={t("unavailableBody")} retryLabel={t("retry")} />
      </ConsultPage>
    );
  }
  const all = extractLabServices(await response.json().catch(() => null)).filter((item) => !item.unavailable);
  // The codes are shown by their label in the page's language (issue 1550 walkthrough: the list showed "cardiac", "package").
  const categories = [...new Set(all.map((item) => item.category?.trim().toLowerCase()).filter(isLabCategory))];
  const needle = search.toLocaleLowerCase(locale);
  const packages = all.filter((item) =>
    (!category || item.category?.trim().toLowerCase() === category.toLowerCase()) &&
    (!needle || [item.nameAr, item.nameEn, item.descriptionAr, item.descriptionEn].some((v) => v?.toLocaleLowerCase(locale).includes(needle))));

  return (
    <ConsultPage locale={locale} title={t("title")} backHref={backHref}>
      <p className={styles.flowNote}>{t("subtitle")}</p>
      <SearchForm
        suggest={{ locale, scope: { section: "labs", types: ["lab_package"] } }}
        defaultValue={search}
        placeholder={t("searchPlaceholder")}
        label={t("searchLabel")}
        submitLabel={t("apply")}
        live
        below={
          categories.length > 0 ? (
            <div className={styles.catChips} role="radiogroup" aria-label={t("category")}>
              {[["", t("allCategories")], ...categories.map((item) => [item, t(`categoryName.${item}`)])].map(([value, label]) => (
                <label key={value || "all"} className={styles.catChip}>
                  <input type="radio" name="category" value={value} defaultChecked={category.toLowerCase() === value} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          ) : undefined
        }
      />
      {packages.length === 0 ? (
        <ConsultState kind="empty" icon="test-tube" tone={LAB.tone} title={t("emptyTitle")} body={search || category ? t("noMatch") : t("emptyBody")} />
      ) : (
        <ul className={styles.labGrid} aria-label={t("title")}>
          {packages.map((item) => (
            <li key={item.id}>
              <PackageCard
                fluid
                art={diagArtKey({ kind: "lab", names: Object.values(item.names) })}
                href={`/${locale}/diagnostics/packages/${encodeURIComponent(item.id)}`}
                title={<LocalizedField locale={locale} ar={item.names.ar} en={item.names.en} />}
                sub={pickTexts(locale, item.descriptions) ? <LocalizedField locale={locale} ar={item.descriptions.ar} en={item.descriptions.en} perLocale={perLocaleOf(item.descriptions)} /> : undefined}
                count={item.includedServices?.length ? t("tests", { count: item.includedServices.length }) : undefined}
                price={item.price !== undefined ? money(locale, item.price, currency) : undefined}
                was={item.oldPrice !== undefined && item.price !== undefined && item.oldPrice > item.price ? money(locale, item.oldPrice, currency) : undefined}
                cta={w("details")}
              />
            </li>
          ))}
        </ul>
      )}
    </ConsultPage>
  );
}
