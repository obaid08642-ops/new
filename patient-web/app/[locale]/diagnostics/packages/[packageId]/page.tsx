import { JsonLd } from "@/components-next/json-ld";
import { getMarketConfig } from "@/lib/market/market-config";
import { medicalWebPage, breadcrumbList } from "@/lib/seo/structured-data";
import type { Metadata } from "next";
import { localizedUrl, contentLanguageAlternates } from "@/lib/seo";
import { isLocale, locales } from "@/lib/i18n";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { extractLabService, extractLabServices, includedTestNames } from "@/lib/api/labs";
import { getPublicLabPackage, getPublicLabServices } from "@/lib/api/labs-server";
import { ConsultPage } from "@/components-next/consult/consult-page";
import { ActionLinks, BulletList, Facts, Hero, Notice, SectionCard, type FactRow } from "@/components-next/consult/consult-parts";
import { LAB, TagRow, hoursText, money, type Tag } from "@/components-next/diagnostics/diag-parts";
import { DIAG_TONES } from "@/components-next/diagnostics/tones";
import { pickName, pickTexts, perLocaleOf } from "@/lib/i18n/localized";
import { LocalizedField, LocalizedList } from "@/components-next/ui/localized-field";
import { preparationField } from "@/lib/ordering/item";

type Props = { params: Promise<{ locale: string; packageId: string }> };

export async function generateMetadata({ params }: { params: Promise<{ packageId: string; locale: string }> }): Promise<Metadata> {
  const { locale, packageId } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "LabsServices" });
  const canonical = localizedUrl(locale, `/diagnostics/packages/${encodeURIComponent(packageId)}`);
  return {
    title: t("title"),
    description: t("subtitle"),
    alternates: {
      canonical,
      languages: contentLanguageAlternates(canonical.replace(`/${locale}`, "")),
    },
    openGraph: { type: "website", url: canonical },
    robots: { index: true, follow: true },
  };
}

/** A lab package (canvas/ServiceHub, the package card opened): the tile, the name, the price and the facts the catalogue sent, the tests it includes, the preparation, then booking or adding it to the order. */
export default async function LabPackageDetailPage({ params }: Props) {
  const currency = (await getMarketConfig()).currency.code;
  const { locale, packageId } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("LabsPackages");
  const w = await getTranslations("DiagWeb");

  let pkg = null;
  let response;
  try {
    response = await getPublicLabPackage(packageId);
    if (response && response.status === 404) notFound();
    if (response && response.ok) {
      pkg = extractLabService(await response.json().catch(() => null));
    }
  } catch (err) {
    if (err instanceof Error && err.message === "NOT_FOUND") throw err;
  }
  if (response?.status === 404) notFound();
  if (!pkg) notFound();

  const name = pickName(locale, pkg.names);
  const description = pickTexts(locale, pkg.descriptions);
  const preparation = preparationField(locale, pkg);
  // the package stores its tests as Arabic names or codes: shown in the page's language where the lab list knows them
  const catalogue = pkg.includedServices?.length ? await Promise.resolve().then(() => getPublicLabServices()).catch(() => null) : null;
  const included = pkg.includedServices?.length ? includedTestNames(locale, pkg.includedServices, catalogue && catalogue.ok ? extractLabServices(await catalogue.json().catch(() => null)) : []) : [];
  const tags: Tag[] = [
    ...(pkg.homeVisitSupported ? [{ label: w("tagHome"), tone: LAB.tone } as Tag] : []),
    ...(pkg.fastingRequired ? [{ label: w("tagFasting"), tone: DIAG_TONES.warn } as Tag] : []),
  ];
  const rows: FactRow[] = [
    ...(pkg.price !== undefined ? [{ label: t("priceLabel"), value: <bdi>{money(locale, pkg.price, currency)}</bdi>, icon: "tag", tone: LAB.tone } as FactRow] : []),
    ...(pkg.oldPrice !== undefined && pkg.oldPrice > (pkg.price ?? 0) ? [{ label: t("previousPrice"), value: <bdi>{money(locale, pkg.oldPrice, currency)}</bdi>, icon: "tag", tone: DIAG_TONES.warn } as FactRow] : []),
    ...(pkg.includedServices?.length ? [{ label: t("testsLabel"), value: t("tests", { count: pkg.includedServices.length }), icon: "test-tube", tone: LAB.tone } as FactRow] : []),
    ...(pkg.turnaroundHours !== undefined ? [{ label: t("turnaround"), value: hoursText(locale, pkg.turnaroundHours), icon: "file-text", tone: DIAG_TONES.info } as FactRow] : []),
    ...(pkg.fastingRequired ? [{ label: t("preparation"), value: pkg.fastingHours ? t("fastingHours", { value: pkg.fastingHours }) : t("fasting"), icon: "clock-counter-clockwise", tone: DIAG_TONES.warn } as FactRow] : []),
  ];
  const addHref = `/${locale}/labs/${encodeURIComponent(packageId)}?kind=lab`;

  return (
    <ConsultPage locale={locale} title={name ?? t("title")} backHref={`/${locale}/diagnostics/packages`}>
      <JsonLd data={[medicalWebPage({ title: name ?? t("title"), description: description ?? null, locale, path: `/diagnostics/packages/${packageId}` }), breadcrumbList([{ name: t("title"), locale, path: "/diagnostics/packages" }, { name: name ?? t("title"), locale, path: `/diagnostics/packages/${packageId}` }])]} />
      <Hero icon={LAB.icon} tone={LAB.tone} title={name ? <LocalizedField locale={locale} ar={pkg.names.ar} en={pkg.names.en} /> : t("title")} sub={description ? <LocalizedField locale={locale} ar={pkg.descriptions.ar} en={pkg.descriptions.en} perLocale={perLocaleOf(pkg.descriptions)} /> : undefined}>
        <TagRow tags={tags} />
      </Hero>
      {rows.length > 0 ? <SectionCard id="pkg-facts" title={t("facts")}><Facts rows={rows} label={t("facts")} /></SectionCard> : null}
      {pkg.includedServices?.length ? <SectionCard id="pkg-included" title={t("includedTitle")}><BulletList items={included} /></SectionCard> : null}
      {preparation.items.length > 0 ? <SectionCard id="pkg-prep" title={t("preparationTitle")}><LocalizedList locale={locale} field={preparation}>{(items) => <BulletList items={items} />}</LocalizedList></SectionCard> : null}
      <Notice>{pkg.homeVisitSupported ? t("homeAvailable") : t("homeUnavailable")}</Notice>
      {/* Parity: the order item page (add to the basket, book now, providers), as the app. */}
      <ActionLinks actions={[{ href: addHref, label: w("addToOrderCta") }]} />
    </ConsultPage>
  );
}
