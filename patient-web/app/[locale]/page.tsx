import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { JsonLd } from "@/components-next/json-ld";
import { HomeShell } from "@/components-next/home/home-shell";
import { AiCard, CuratedSections, DoctorsSection, HeroCard, ServiceGrid } from "@/components-next/home/home-parts";
import { HomeQuickTiles } from "@/components-next/pharmacy/home-quick-tiles";
import styles from "@/components-next/home/home.module.css";
import { isLocale, locales } from "@/lib/i18n";
import { defaultOgImage, localizedUrl, siteOrigin } from "@/lib/seo";
import { getPublicDoctors } from "@/lib/api/doctors-server";
import { extractDoctors } from "@/lib/api/doctors";
import { isOutage } from "@/lib/api/outage";
import { readHomeContent, readPublicConfig, isWebMaintenance, selectHomeSections } from "@/lib/api/public-config-server";
import { PublicDataUnavailableError } from "@/lib/api/public-unavailable";
import { getDisabledModules } from "@/lib/api/public-config-server";
import { isPathHidden } from "@/lib/modules";
import { getSharedMarketConfig } from "@/lib/market/market-shared";
import { catalogueDataset } from "@/lib/seo/structured-data";

type Props = { params: Promise<{ locale: string }> };

// F82-3: the public Home is static/ISR: the same HTML for everyone (no cookie, no header, no search parameter is read; who is
// signed in is decided in the browser, see components-next/home/home-identity.tsx). It is generated on the first request
// (no build-time render: the build needs no backend) and regenerated in the background at most once a minute; the reads
// it is made of use the same 60 s window (lib/api/public-config-server.ts, doctors-server.ts).
export const revalidate = 60;
export function generateStaticParams() {
  return [];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "Metadata" });
  const canonical = localizedUrl(locale);
  const title = t("portalTitle");
  const description = t("publicDescription");
  return {
    title,
    description,
    alternates: {
      canonical,
      languages: {
        ...Object.fromEntries(locales.map((supportedLocale) => [supportedLocale, localizedUrl(supportedLocale)])),
        "x-default": localizedUrl("ar"),
      },
    },
    openGraph: { type: "website", url: canonical, title, description, siteName: t("siteTitle"), images: [{ url: defaultOgImage(), width: 1200, height: 630, alt: title }] },
    twitter: { card: "summary_large_image", title, description, images: [defaultOgImage()] },
    robots: { index: true, follow: true },
  };
}

export default async function LandingPage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) return null;
  setRequestLocale(locale);

  const t = await getTranslations({ locale, namespace: "HomeWeb" });
  const home = await getTranslations({ locale, namespace: "Home" });
  const metadata = await getTranslations({ locale, namespace: "Metadata" });
  const browse = await getTranslations({ locale, namespace: "PharmacyBrowse" });
  const url = localizedUrl(locale);
  const specialties = await getTranslations({ locale, namespace: "SpecialtyNames" });

  // Doctors, the public config and the market are the page's data. The market read is the shared,
  // credential-free one (lib/market/market-shared.ts): this page is cached HTML for everyone, so a
  // visitor's country choice/account must never be resolved into it - personal resolution is for the
  // dynamic pages (dashboard, settings) via lib/market/market-config.ts. A FAILURE of the doctors read or the config (no answer, or a 5xx) throws: Next then keeps the
  // last good copy of this page (stale-if-error, #302), and with no copy the nonce server answers with the unavailable page
  // (503, with a retry; owner decision 2026-10-06). The market read never throws (it falls back to the launch-market defaults),
  // so it cannot put the page into the error state. Caching an error or an empty page would replace the good copy. An empty
  // answer or a missing optional part (the curated sections) still just hides.
  const disabled = await getDisabledModules();
  const [doctorsResponse, config, content, market] = await Promise.all([
    getPublicDoctors().catch(() => null),
    readPublicConfig(),
    readHomeContent(),
    getSharedMarketConfig(),
  ]);
  if (isOutage(doctorsResponse) || config.failed) throw new PublicDataUnavailableError("home");
  const doctors = extractDoctors(await doctorsResponse?.json().catch(() => null)).slice(0, 4);

  // R6-5: web honours the admin maintenance flag; home renders curated sections.
  const maintenance = isWebMaintenance(config.data, locale);
  if (maintenance.maintenance) {
    return (
      <HomeShell locale={locale} surface="home">
        <div className={styles.page}>
          <section className={styles.hero}>
            <h1 className={styles.title}>{t("maintenanceTitle")}</h1>
            <p className={styles.eyebrow}>{maintenance.message || t("maintenanceBody")}</p>
          </section>
        </div>
      </HomeShell>
    );
  }
  const homeSections = selectHomeSections(content.data);

  return (
    <HomeShell locale={locale} surface="home">
      <JsonLd
        data={[
          {
            "@context": "https://schema.org",
            "@type": "WebSite",
            name: metadata("siteTitle"),
            url: siteOrigin(),
            inLanguage: locale,
            potentialAction: {
              "@type": "SearchAction",
              target: `${siteOrigin()}/${locale}/search?q={search_term_string}`,
              "query-input": "required name=search_term_string",
            },
          },
          {
            "@context": "https://schema.org",
            "@type": "MedicalOrganization",
            name: metadata("siteTitle"),
            url: siteOrigin(),
            logo: `${siteOrigin()}/icon.png`,
          },
          {
            "@context": "https://schema.org",
            "@type": "MedicalWebPage",
            name: metadata("portalTitle"),
            url,
            inLanguage: locale,
            isPartOf: { "@type": "WebSite", url: siteOrigin() },
          },
          // seo.md 6.3: the public catalogue is a genuine dataset — it is really distributed
          // (merchant feed + the public AI-catalog API named in /.well-known/ai-catalog.json).
          catalogueDataset({
            name: metadata("catalogueDatasetName"),
            description: metadata("catalogueDatasetDescription"),
            locale,
            path: "/c",
            distributions: [
              { format: "application/xml", url: `${siteOrigin()}/feeds/google-merchant/${locale}` },
              { format: "application/json", url: `${(process.env.NEXT_PUBLIC_API_URL || "https://api.nabd.plus").replace(/\/$/, "")}/api/v1/public/ai-catalog/products` },
            ],
          }),
        ]}
      />
      <div className={styles.page}>
        <div className={styles.heroGrid} data-aside="false">
          <HeroCard locale={locale} t={t} eyebrow={home("heroBadge")} title={home("heroTitle")} headingId="home-title" />
        </div>
        <ServiceGrid locale={locale} t={t} disabled={disabled} />
        <HomeQuickTiles locale={locale} disabled={disabled} labels={{ shortcuts: browse("hubShortcuts"), reminders: browse("hubReminders"), orders: browse("hubOrders") }} />
        <AiCard locale={locale} t={t} disabled={disabled} />
        <CuratedSections sections={homeSections} locale={locale} t={t} disabled={disabled} />
        <DoctorsSection doctors={isPathHidden(`/${locale}/consultations`, disabled) ? [] : doctors} locale={locale} t={t} specialties={specialties} timezone={market.timezone} />
      </div>
    </HomeShell>
  );
}
