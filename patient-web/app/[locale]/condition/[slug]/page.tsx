import { JsonLd } from "@/components-next/json-ld";
import { localizedText } from "@/lib/i18n/localized-field";
import { medicalWebPage, medicalCondition, breadcrumbList } from "@/lib/seo/structured-data";
import { faqJsonLd } from "@/lib/seo/json-ld";
import type { Metadata } from "next";
import { localizedUrl, contentLanguageAlternates } from "@/lib/seo";
import { isLocale, locales, type Locale } from "@/lib/i18n";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { patientApiUrl } from "@/lib/api/patient-api-url";
import { readPublicEntity } from "@/lib/api/public-read";
import { formatPrice } from "@/lib/format-price";
import { getMarketConfig } from "@/lib/market/market-config";
import { CONSULT, ActionLinks } from "@/components-next/consult/consult-parts";
import { DoctorListCard } from "@/components-next/consult/doctor-list-card";
import { CardGrid, ChipSet, EntityRow, FaqList, LandingPage, LandingSection } from "@/components-next/landing/landing-kit";
import { pickText } from "@/components-next/diagnostics/diag-parts";
import { SERVICE_ICONS } from "@/components-next/ui-generated/icons/fill";

type Props = { params: Promise<{ locale: string; slug: string }> };

type ConditionAnswer = {
  entity?: {
    name_ar?: string | null;
    name_en?: string | null;
    overview_ar?: string | null;
    overview_en?: string | null;
    symptoms?: string[] | null;
  } | null;
  relationships?: {
    doctors?: Array<{ id: string; slug?: string | null; name_ar?: string | null; name_en?: string | null; specialty?: string | null }>;
    relevant_medicines?: Array<{ id?: string; sku?: string | number; slug: string; name_ar?: string | null; name_en?: string | null; active_ingredient?: string | null; price?: number | null }>;
  } | null;
};

function getCondition(code: string) {
  return readPublicEntity<ConditionAnswer>(patientApiUrl(`/entity-graph/related/condition/${encodeURIComponent(code)}`), 3600);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale)) return {};
  const data = await getCondition(slug);
  if (!data?.entity) return { robots: { index: false, follow: false } };
  const t = await getTranslations({ locale, namespace: "PublicLanding" });
  const name = localizedText({ locale, ar: data.entity.name_ar, en: data.entity.name_en }) ?? "";
  const canonical = localizedUrl(locale as Locale, `/condition/${encodeURIComponent(slug)}`);
  const desc = localizedText({ locale, ar: data.entity.overview_ar, en: data.entity.overview_en }) ?? "";
  return {
    title: t("meta.condition.title", { name }),
    description: desc.slice(0, 160),
    alternates: { canonical, languages: contentLanguageAlternates(`/condition/${encodeURIComponent(slug)}`) },
    openGraph: { title: name, description: desc, url: canonical, type: "article" },
    robots: { index: true, follow: true },
  };
}

export default async function ConditionCanonicalPage({ params }: Props) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const currency = (await getMarketConfig()).currency.code;
  const data = await getCondition(slug);
  if (!data?.entity) notFound();
  const t = await getTranslations("PublicLanding");
  const cond = data.entity;
  const rels = data.relationships ?? {};
  const title = pickText(locale, cond.name_ar ?? undefined, cond.name_en ?? undefined) ?? "";
  const overview = pickText(locale, cond.overview_ar ?? undefined, cond.overview_en ?? undefined);
  const symptoms = cond.symptoms ?? [];
  const doctors = rels.doctors ?? [];
  const medicines = rels.relevant_medicines ?? [];
  // AEO (Phase 8.3): FAQPage + visible FAQ from this page's own content only — the condition's own
  // overview and symptom list, and the names of the doctors and medicines the page itself lists.
  // No question is emitted for a section the page does not render.
  const faqT = await getTranslations("SeoFaq");
  const listFmt = new Intl.ListFormat(locale, { type: "conjunction" });
  const doctorNames = doctors.map((d) => pickText(locale, d.name_ar ?? undefined, d.name_en ?? undefined) ?? "").filter(Boolean);
  const medicineNames = medicines.map((m) => localizedText({ locale, ar: m.name_ar, en: m.name_en }) ?? "").filter(Boolean);
  const faqs: Array<{ q: string; a: string }> = [
    ...(overview ? [{ q: faqT("conditionWhatQ", { name: title }), a: overview }] : []),
    ...(symptoms.length ? [{ q: faqT("conditionSymptomsQ", { name: title }), a: listFmt.format(symptoms) }] : []),
    ...(doctorNames.length ? [{ q: faqT("conditionDoctorsQ", { name: title }), a: faqT("conditionDoctorsA", { name: title, list: listFmt.format(doctorNames) }) }] : []),
    ...(medicineNames.length ? [{ q: faqT("conditionMedicinesQ", { name: title }), a: faqT("conditionMedicinesA", { name: title, list: listFmt.format(medicineNames) }) }] : []),
  ];

  return (
    <LandingPage locale={locale} title={title} intro={overview} introIsAnswer backHref={`/${locale}`}>
      {/* // i18n-ok: structured data is kept exactly as published (SEO) */}
      <JsonLd data={[medicalWebPage({ title, locale: locale as Locale, path: `/condition/${slug}`, speakable: Boolean(overview) }), medicalCondition({ name: title, path: `/condition/${slug}`, locale: locale as Locale, symptoms: cond.symptoms ?? undefined, overview }), breadcrumbList([{ name: "Nabd Plus", locale: locale as Locale, path: "/" }, { name: title, locale: locale as Locale, path: `/condition/${slug}` }]), ...(faqs.length ? [faqJsonLd(faqs)] : [])]} />

      {symptoms.length ? (
        <LandingSection id="symptoms" title={t("condition.symptoms")}>
          <ChipSet label={t("condition.symptoms")} items={symptoms} tone={CONSULT.tone} />
        </LandingSection>
      ) : null}

      {doctors.length ? (
        <LandingSection id="doctors" title={t("condition.doctors")}>
          <CardGrid label={t("condition.doctors")}>
            {doctors.map((d) => (
              <li key={d.id}>
                <DoctorListCard
                  locale={locale}
                  currency={currency}
                  href={`/${locale}/doctor/${d.slug || d.id}`}
                  name={pickText(locale, d.name_ar ?? undefined, d.name_en ?? undefined) ?? ""}
                  specialty={d.specialty ?? undefined}
                  modes={[]}
                  bookLabel={t("doctorsCity.book")}
                />
              </li>
            ))}
          </CardGrid>
        </LandingSection>
      ) : null}

      {medicines.length ? (
        <LandingSection id="medicines" title={t("condition.medicines")}>
          <CardGrid label={t("condition.medicines")}>
            {medicines.map((m) => (
              <li key={m.sku ?? m.id ?? m.slug}>
                <EntityRow
                  locale={locale}
                  href={`/${locale}/p/${encodeURIComponent(m.slug)}`}
                  icon={SERVICE_ICONS.pharmacy.icon}
                  tone={SERVICE_ICONS.pharmacy.tone}
                  title={localizedText({ locale, ar: m.name_ar, en: m.name_en }) ?? ""}
                  sub={[m.active_ingredient, m.price ? formatPrice(locale, m.price, currency).text : ""].filter(Boolean).join(" · ") || undefined}
                />
              </li>
            ))}
          </CardGrid>
        </LandingSection>
      ) : null}

      {faqs.length ? (
        <LandingSection id="faq" title={faqT("title")}>
          <FaqList label={faqT("title")} items={faqs} />
        </LandingSection>
      ) : null}

      <ActionLinks actions={[{ href: `/${locale}/consultations/doctors`, label: t("condition.book") }]} />
    </LandingPage>
  );
}
