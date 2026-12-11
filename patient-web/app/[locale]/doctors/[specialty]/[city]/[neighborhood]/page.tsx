import { JsonLd } from "@/components-next/json-ld";
import { getSharedMarketConfig } from "@/lib/market/market-shared";
import { medicalWebPage, breadcrumbList } from "@/lib/seo/structured-data";
import type { Metadata } from "next";
import { localizedUrl, contentLanguageAlternates } from "@/lib/seo";
import { isLocale, locales, type Locale } from "@/lib/i18n";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { readPublicEntity } from "@/lib/api/public-read";
import { patientApiUrl } from "@/lib/api/patient-api-url";
import { readSegment, type ExploreResult } from "@/lib/api/entity-explore";
import { CONSULT } from "@/components-next/consult/consult-parts";
import { DoctorListCard } from "@/components-next/consult/doctor-list-card";
import { CardGrid, EntityRow, LandingPage, LandingSection } from "@/components-next/landing/landing-kit";
import { pickText } from "@/components-next/diagnostics/diag-parts";

type Props = { params: Promise<{ locale: string; specialty: string; city: string; neighborhood: string }> };

// F82-3: static/ISR. Public entity data only (no cookie, no header, no search parameter): the same HTML for everyone,
// generated on the first request for a path, kept for the hour of the read and regenerated in the background. A failed read
// throws (lib/api/public-read.ts), so Next keeps the last good copy (stale-if-error, #302); a missing entity is a 404.
export const revalidate = 3600;
export function generateStaticParams() {
  return [];
}

async function fetchDoctorsByNeighborhood(specialty: string, city: string, neighborhood: string) {
  const district = readSegment(neighborhood);
  // The explore endpoint filters BOTH the facilities and the doctors by district on the server (W-10);
  // there is no whole-city fallback in either list. Through the shared upstream layer (internal API
  // base via readPublicEntity/patientApiUrl), like every other SSR read (audit6 W-30).
  const json = await readPublicEntity<ExploreResult>(
    patientApiUrl(`/entity-graph/explore?specialty=${encodeURIComponent(specialty)}&city=${encodeURIComponent(city)}&district=${encodeURIComponent(district)}`),
    3600,
  );
  if (!json) return null;
  return { ...json, facilities: json.facilities ?? [], neighborhood: district };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, specialty, city, neighborhood } = await params;
  if (!isLocale(locale)) return {};
  const data = await fetchDoctorsByNeighborhood(specialty, city, neighborhood);

  if (!data || (data.total_doctors === 0 && data.total_facilities === 0)) {
    return { robots: { index: false, follow: false } };
  }

  const t = await getTranslations({ locale, namespace: "PublicLanding" });
  const vars = { specialty: readSegment(specialty), city: readSegment(city), neighborhood: readSegment(neighborhood) };

  const canonical = localizedUrl(
    locale as Locale,
    `/doctors/${encodeURIComponent(specialty)}/${encodeURIComponent(city)}/${encodeURIComponent(neighborhood)}`,
  );
  const title = t("meta.doctorsNeighborhood.title", vars);
  const desc = t("meta.doctorsNeighborhood.description", vars);

  return {
    title,
    description: desc,
    alternates: {
      canonical,
      languages: contentLanguageAlternates(`/doctors/${encodeURIComponent(specialty)}/${encodeURIComponent(city)}/${encodeURIComponent(neighborhood)}`),
    },
    openGraph: { title, description: desc, url: canonical, type: "website" },
    robots: { index: true, follow: true },
  };
}

export default async function DoctorsSpecialtyCityNeighborhoodPage({ params }: Props) {
  const currency = (await getSharedMarketConfig()).currency.code;
  const { locale, specialty, city, neighborhood } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);

  const data = await fetchDoctorsByNeighborhood(specialty, city, neighborhood);
  if (!data || (data.total_doctors === 0 && data.total_facilities === 0)) {
    notFound();
  }

  const t = await getTranslations("PublicLanding");
  const doctors = data.doctors ?? [];
  const facilities = data.facilities ?? [];
  const decSpec = readSegment(specialty);
  const decCity = readSegment(city);
  const decNeigh = readSegment(neighborhood);
  const vars = { specialty: decSpec, city: decCity, neighborhood: decNeigh };
  const pageTitle = t("doctorsNeighborhood.title", vars);

  return (
    <LandingPage locale={locale} title={pageTitle} intro={t("doctorsNeighborhood.intro", vars)} backHref={`/${locale}/doctors/${specialty}/${city}`}>
      <JsonLd
        data={[
          medicalWebPage({
            title: pageTitle,
            path: `/doctors/${specialty}/${city}/${neighborhood}`,
            locale: locale as Locale,
          }),
          breadcrumbList([
            { name: "Nabd Plus", locale: locale as Locale, path: "/" }, // i18n-ok: structured data is kept exactly as published (SEO)
            { name: decSpec, locale: locale as Locale, path: `/consultations/specialties` },
            { name: decCity, locale: locale as Locale, path: `/doctors/${specialty}/${city}` },
            { name: decNeigh, locale: locale as Locale, path: `/doctors/${specialty}/${city}/${neighborhood}` },
          ]),
        ]}
      />

      {doctors.length > 0 ? (
        <LandingSection id="doctors" title={t("doctorsNeighborhood.doctors")}>
          <CardGrid label={t("doctorsNeighborhood.doctors")}>
            {doctors.map((doc) => (
              <li key={doc.id}>
                <DoctorListCard
                  currency={currency}
                  locale={locale}
                  href={`/${locale}/doctor/${doc.slug || doc.id}`}
                  name={pickText(locale, doc.name_ar ?? undefined, doc.name_en ?? undefined) ?? ""}
                  specialty={doc.specialty ?? undefined}
                  place={doc.district ?? doc.city ?? undefined}
                  modes={[]}
                  bookLabel={t("doctorsCity.book")}
                />
              </li>
            ))}
          </CardGrid>
        </LandingSection>
      ) : null}

      {facilities.length > 0 ? (
        <LandingSection id="facilities" title={t("doctorsNeighborhood.facilities")}>
          <CardGrid label={t("doctorsNeighborhood.facilities")}>
            {facilities.map((fac) => (
              <li key={fac.id}>
                <EntityRow
                  locale={locale}
                  href={`/${locale}/facility/${fac.slug || fac.id}`}
                  icon="hospital"
                  tone={CONSULT.tone}
                  title={pickText(locale, fac.name_ar ?? undefined, fac.name_en ?? undefined) ?? ""}
                  sub={[fac.district, fac.city].filter(Boolean).join(", ") || undefined}
                />
              </li>
            ))}
          </CardGrid>
        </LandingSection>
      ) : null}
    </LandingPage>
  );
}
