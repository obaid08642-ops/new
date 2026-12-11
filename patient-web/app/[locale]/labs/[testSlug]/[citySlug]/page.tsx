import { JsonLd } from "@/components-next/json-ld";
import { medicalWebPage, breadcrumbList, labTest, service as serviceLd } from "@/lib/seo/structured-data";
import { faqJsonLd } from "@/lib/seo/json-ld";
import type { Metadata } from "next";
import { contentLanguageAlternates, localizedUrl } from "@/lib/seo";
import { isLocale, locales, type Locale } from "@/lib/i18n";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { readPublicEntity } from "@/lib/api/public-read";
import { patientApiUrl } from "@/lib/api/patient-api-url";
import { readSegment, type ExploreResult } from "@/lib/api/entity-explore";
import { findCatalogItem } from "@/lib/api/catalog-lookup";
import { DirectAnswer } from "@/components-next/seo/direct-answer";
import { CardGrid, FaqList, LandingEmpty, LandingPage, LandingSection, ServiceCard } from "@/components-next/landing/landing-kit";
import { LAB, pickText } from "@/components-next/diagnostics/diag-parts";

type Props = { params: Promise<{ locale: string; testSlug: string; citySlug: string }> };


async function fetchLabTestData(testSlug: string, citySlug: string, locale: string) {
  // Only a real, reviewed lab test has a page; its name comes from the catalogue.
  const test = await findCatalogItem("lab", testSlug);
  if (!test) return null;
  const json = await readPublicEntity<ExploreResult>(
    patientApiUrl(`/entity-graph/explore?city=${encodeURIComponent(readSegment(citySlug))}`),
    3600,
  );
  if (!json) return null;
  return {
    facilities: json.facilities ?? [],
    city: readSegment(citySlug),
    test: pickText(locale as Locale, test.name_ar, test.name_en) ?? readSegment(testSlug),
    // the catalogue row's own base price, when it carries one (never a default)
    price: typeof test.price === "number" && test.price > 0 ? test.price : null,
  };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, testSlug, citySlug } = await params;
  if (!isLocale(locale)) return {};
  const data = await fetchLabTestData(testSlug, citySlug, locale);
  if (!data) return { robots: { index: false, follow: false } };
  const hasFacilities = data.facilities.length > 0;
  const t = await getTranslations({ locale, namespace: "PublicLanding" });
  const vars = { test: data.test, city: readSegment(citySlug) };

  if (!hasFacilities) {
    // an empty city page is thin content: it stays reachable but is not indexed
    const canonical = localizedUrl(locale as Locale, `/labs/${encodeURIComponent(testSlug)}/${encodeURIComponent(citySlug)}`);
    return {
      title: t("meta.labsEmpty.title", vars),
      description: t("meta.labsEmpty.description", vars),
      alternates: { canonical, languages: contentLanguageAlternates(`/labs/${encodeURIComponent(testSlug)}/${encodeURIComponent(citySlug)}`) },
      robots: { index: false, follow: true },
    };
  }

  const canonical = localizedUrl(
    locale as Locale,
    `/labs/${encodeURIComponent(testSlug)}/${encodeURIComponent(citySlug)}`,
  );
  const title = t("meta.labs.title", vars);
  const desc = t("meta.labs.description", vars);

  return {
    title,
    description: desc,
    alternates: {
      canonical,
      languages: contentLanguageAlternates(`/labs/${encodeURIComponent(testSlug)}/${encodeURIComponent(citySlug)}`),
    },
    openGraph: { title, description: desc, url: canonical, type: "website" },
    robots: { index: true, follow: true },
  };
}

export default async function LabTestCityPage({ params }: Props) {
  const { locale, testSlug, citySlug } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);

  const data = await fetchLabTestData(testSlug, citySlug, locale);
  if (!data) notFound();
  const hasFacilities = data.facilities.length > 0;

  const t = await getTranslations("PublicLanding");
  const seo = await getTranslations("SeoAnswer");
  const decTest = data.test;
  const decCity = readSegment(citySlug);
  const vars = { test: decTest, city: decCity };
  const facilities = data.facilities;
  const pageTitle = t("labs.title", vars);
  // AEO (Phase 8.3): the indexable state of this page is exactly "facilities exist in this city" —
  // the FAQ exists only in that state and names only the facilities the page itself lists.
  const faqT = await getTranslations("SeoFaq");
  const facilityNames = facilities.map((fac) => pickText(locale, fac.name_ar ?? undefined, fac.name_en ?? undefined) ?? "").filter(Boolean);
  const faqs: Array<{ q: string; a: string }> =
    hasFacilities && facilityNames.length
      ? [{ q: faqT("labWhereQ", vars), a: faqT("labWhereA", { ...vars, list: new Intl.ListFormat(locale, { type: "conjunction" }).format(facilityNames) }) }]
      : [];

  return (
    <LandingPage locale={locale} title={pageTitle} intro={t("labs.intro", vars)} backHref={`/${locale}/diagnostics/labs`}>
      {/* // i18n-ok: structured data is kept exactly as published (SEO) */}
      <JsonLd
        data={[
          medicalWebPage({
            title: pageTitle,
            path: `/labs/${testSlug}/${citySlug}`,
            locale: locale as Locale,
            speakable: true,
          }),
          breadcrumbList([
            { name: "Nabd Plus", locale: locale as Locale, path: "/" },
            { name: t("ld.crumbDiagnostics"), locale: locale as Locale, path: "/diagnostics/labs" },
            { name: decTest, locale: locale as Locale, path: `/labs/${testSlug}` },
            { name: decCity, locale: locale as Locale, path: `/labs/${testSlug}/${citySlug}` },
          ]),
          labTest({
            name: decTest,
            path: `/labs/${testSlug}/${citySlug}`,
            locale: locale as Locale,
            // i18n-ok: structured data is kept exactly as published (SEO)
            description: t("ld.labTest", { test: decTest, city: decCity }),
          }),
          // the priced node (offers is a Service property, not a MedicalTest one): the
          // catalogue base price of this test, only when the row carries one
          serviceLd({
            name: decTest, path: `/labs/${testSlug}/${citySlug}`, locale: locale as Locale,
            provider: "Nabd Plus", serviceType: "Laboratory test", city: decCity,
            offers: data.price ? { low: data.price, high: data.price, currency: "SAR", count: 1 } : null,
          }),
          ...(faqs.length ? [faqJsonLd(faqs)] : []),
        ]}
      />

      <DirectAnswer sentences={[seo("labWho", { test: decTest, city: decCity })]} />
      {!hasFacilities ? (
        <LandingEmpty icon={LAB.icon} tone={LAB.tone} title={t("labs.emptyTitle", vars)} body={t("labs.emptyBody", vars)} actionLabel={t("labs.register")} actionHref={`/${locale}/provider-info`} />
      ) : (
        <LandingSection id="partners" title={t("labs.partners")}>
          <CardGrid label={t("labs.partners")}>
            {facilities.map((fac) => (
              <li key={fac.id}>
                <ServiceCard
                  icon={LAB.icon}
                  tone={LAB.tone}
                  title={pickText(locale, fac.name_ar ?? undefined, fac.name_en ?? undefined) ?? ""}
                  sub={fac.city ?? undefined}
                  actionHref={`/${locale}/diagnostics/labs`}
                  actionLabel={t("labs.book")}
                />
              </li>
            ))}
          </CardGrid>
        </LandingSection>
      )}
      {faqs.length ? (
        <LandingSection id="faq" title={faqT("title")}>
          <FaqList label={faqT("title")} items={faqs} />
        </LandingSection>
      ) : null}
    </LandingPage>
  );
}
