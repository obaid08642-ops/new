import { JsonLd } from "@/components-next/json-ld";
import { physician, breadcrumbList, medicalWebPage } from "@/lib/seo/structured-data";
import { faqJsonLd } from "@/lib/seo/json-ld";
import { DirectAnswer } from "@/components-next/seo/direct-answer";
import type { Metadata } from "next";
import { localizedUrl, contentLanguageAlternates } from "@/lib/seo";
import { doctorIndexDecision } from "@/lib/seo/doctor-completeness";
import { isLocale, locales, type Locale } from "@/lib/i18n";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { specialtyLabel } from "@/lib/specialties";
import { getPublicDoctorEntity } from "@/lib/api/doctors-server";
import { getPublicConfig } from "@/lib/api/public-config-server";
import { parseLateGuarantee } from "@/lib/consult/late-guarantee";
import { extractDoctors, extractEntityReviews, licenseOf, spokenLanguages } from "@/lib/api/doctors";
import { GuaranteeLine, LicenseLine } from "@/components-next/consult/differentiators";
import { formatNumber, formatYear } from "@/lib/format-price";
import { ConsultPage } from "@/components-next/consult/consult-page";
import styles from "@/components-next/consult/consult.module.css";
import { ProfileHeader, type ProfileStat } from "@/components-next/consult/profile-header";
import { ActionLinks, SectionCard } from "@/components-next/consult/consult-parts";
import { BioSection, ClinicGallery, EducationSection, ReviewList } from "@/components-next/consult/doctor-sections";
import { ButtonLink } from "@/components-next/pharmacy/button-link";
import { reviewItems } from "@/lib/consult/doctor-reviews";
import { summaryItems } from "@/lib/consult/doctor-summary";
import { DoctorSchedule, type ScheduleType } from "@/components-next/consult/doctor-schedule";
import { PublicDataUnavailableError } from "@/lib/api/public-unavailable";

type Props = { params: Promise<{ locale: string; slug: string; city?: string }> };

// F82-3: static/ISR. Public entity data only (no cookie, no header, no search parameter): the same HTML for everyone,
// generated on the first request for a path, kept for the hour of the read and regenerated in the background. A failed read
// throws (PublicDataUnavailableError), so Next keeps the last good copy (stale-if-error, #302); a missing entity is a 404.
export const revalidate = 3600;
export function generateStaticParams() {
  return [];
}

async function fetchDoctor(slug: string) {
  const res = await getPublicDoctorEntity(slug);
  if (!res || res.status >= 500) throw new PublicDataUnavailableError("doctor");
  if (!res.ok) return null;
  return await res.json().catch(() => null);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug, city } = await params;
  if (!isLocale(locale)) return {};
  const data = await fetchDoctor(slug);
  if (!data?.entity) return { robots: { index: false, follow: false } };

  const name = locale === "ar" ? (data.entity.name_ar || data.entity.name_en) : (data.entity.name_en || data.entity.name_ar);
  // A /doctor/{slug}/{city} variant shows the same doctor: it points at the doctor's own page and is
  // not indexed on its own (no duplicate page per city).
  const canonical = localizedUrl(locale as Locale, `/doctor/${encodeURIComponent(slug)}`);
  // The words come from messages for the page's locale (a locale argument keeps this free of request headers: public ISR page).
  const [c, names, shared] = await Promise.all([
    getTranslations({ locale, namespace: "ConsultWeb" }),
    getTranslations({ locale, namespace: "SpecialtyNames" }),
    getTranslations({ locale, namespace: "Shared" }),
  ]);
  const specialty = specialtyLabel(names, data.entity.specialty) ?? c("doctorMetaFallback");
  const cityName = city ? decodeURIComponent(city) : "";
  const desc = cityName
    ? c("doctorMetaDescriptionCity", { name, specialty, city: cityName, brand: shared("brand") })
    : c("doctorMetaDescription", { name, specialty, brand: shared("brand") });

  // G-6 (SEO Phase 3, item 3.5): completeness grading decides the canonical page's index flag.
  // The grading ships DISABLED (lib/seo/doctor-completeness.ts): until the reviewer signs off
  // the thresholds and the production completeness distribution is pulled, the decision is
  // always index:true — today's behaviour. The page stays reachable and bookable either way;
  // only this metadata flag can change. The city variant never uses the decision: it stays
  // noindex (duplicate control) whatever the grade.
  const indexDecision = doctorIndexDecision(extractDoctors([data.entity])[0]);

  return {
    title: city ? `${name} | ${specialty} | ${decodeURIComponent(city)}` : `${name} | ${specialty}`,
    description: desc,
    alternates: {
      canonical,
      languages: contentLanguageAlternates(`/doctor/${encodeURIComponent(slug)}`),
    },
    openGraph: { title: name, description: desc, url: canonical, type: "profile" },
    robots: city ? { index: false, follow: true } : { index: indexDecision.index, follow: true },
  };
}

export default async function DoctorCanonicalPage({ params }: Props) {
  const { locale, slug, city } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);

  const data = await fetchDoctor(slug);
  if (!data?.entity) notFound();

  const c = await getTranslations("ConsultWeb");
  const names = await getTranslations("SpecialtyNames");
  const seo = await getTranslations("SeoAnswer");
  const doctor = data.entity;
  const relationships = data.relationships || {};
  const facility = relationships.facility;

  const doctorName = locale === "ar" ? (doctor.name_ar || doctor.name_en) : (doctor.name_en || doctor.name_ar);
  const facilityName = facility ? (locale === "ar" ? (facility.name_ar || facility.name_en) : (facility.name_en || facility.name_ar)) : null;
  const cityName = city ? decodeURIComponent(city) : null;
  const doctorPath = `/doctor/${slug}${city ? `/${encodeURIComponent(city)}` : ""}`;

  const stats: ProfileStat[] = [];
  if (doctor.experience_years) stats.push({ value: formatNumber(locale, Number(doctor.experience_years)), label: c("statYears") });
  const doctorsT = await getTranslations("Doctors");
  const specialtyName = specialtyLabel(names, doctor.specialty);
  // the new public payload fields (photo, gallery, about, languages, education, rating, first page of reviews) read through the same mapper as the full profile
  const profile = extractDoctors([doctor])[0];
  const summary = summaryItems({ locale, specialty: specialtyName || undefined, rating: profile?.rating, reviews: profile?.reviews, waitText: () => "" });
  const spoken = spokenLanguages(locale, profile?.languages);
  const educationRows = (profile?.education ?? []).map((e) => [e.degree, e.institution, e.year !== undefined ? formatYear(locale, e.year) : undefined].filter(Boolean).join(" · "));
  const entityReviews = extractEntityReviews(doctor);
  const reviews = reviewItems(entityReviews.items, locale, { anonymous: doctorsT("reviewerAnonymous"), subLabels: {} });
  const MODE_KEYS = { clinic: "modeClinic", video: "modeVideo", home: "modeHome" } as const;
  const modes = (Array.isArray(doctor.consultation_modes) ? doctor.consultation_modes : [])
    .filter((m: string): m is keyof typeof MODE_KEYS => m in MODE_KEYS)
    .map((m: keyof typeof MODE_KEYS) => seo(MODE_KEYS[m]));
  // AEO: who the doctor is and how to book, from the profile's own fields only.
  const directAnswer = [
    specialtyName ? seo("doctorWho", { name: doctorName, specialty: specialtyName }) : null,
    facilityName ? seo("doctorFacility", { facility: facilityName }) : null,
    doctor.city ? seo("doctorCity", { city: doctor.city }) : null,
    modes.length ? seo("doctorModes", { modes: new Intl.ListFormat(locale, { type: "conjunction" }).format(modes) }) : null,
    seo("doctorBook"),
  ];
  const guarantee = parseLateGuarantee(await getPublicConfig().catch(() => null));
  // the entity record carries the licence only when the server sends `license` / `scfhs_license_no` on it; otherwise the line stays hidden
  const license = licenseOf(doctor.license, doctor.scfhs_license_no);
  // the visit types the entity record offers (clinic first, as the booking page opens), in the order the booking page lists them
  const scheduleTypes = (["clinic", "video", "home"] as const).filter((type): type is ScheduleType => Array.isArray(doctor.consultation_modes) && doctor.consultation_modes.includes(type));
  const insurers: string[] = Array.isArray(relationships.accepted_insurance) ? relationships.accepted_insurance : [];
  // AEO (Phase 8.3): FAQPage + visible FAQ built only from this page's own fields — where the doctor
  // practises, the consultation types offered, the insurance the record lists, and how booking works.
  // The city variant is a noindex duplicate of this page, so the FAQ lives on the canonical page only.
  const faqT = await getTranslations("SeoFaq");
  const listFmt = new Intl.ListFormat(locale, { type: "conjunction" });
  const faqs: Array<{ q: string; a: string }> = city
    ? []
    : [
        ...(facilityName || doctor.city
          ? [{ q: faqT("doctorWhereQ", { name: doctorName }), a: [facilityName ? seo("doctorFacility", { facility: facilityName }) : null, doctor.city ? seo("doctorCity", { city: doctor.city }) : null].filter(Boolean).join(" ") }]
          : []),
        ...(modes.length ? [{ q: faqT("doctorModesQ", { name: doctorName }), a: seo("doctorModes", { modes: listFmt.format(modes) }) }] : []),
        ...(insurers.length ? [{ q: faqT("doctorInsuranceQ", { name: doctorName }), a: faqT("doctorInsuranceA", { name: doctorName, list: listFmt.format(insurers) }) }] : []),
        { q: faqT("doctorBookQ", { name: doctorName }), a: seo("doctorBook") },
      ];

  return (
    <ConsultPage locale={locale} title={doctorName} backHref={`/${locale}/consultations/doctors`}>
      <JsonLd
        data={[
          medicalWebPage({ title: doctorName, locale: locale as Locale, path: `/doctor/${slug}`, speakable: true }),
          physician({
            name: doctorName,
            path: doctorPath,
            locale: locale as Locale,
            specialty: doctor.specialty || null,
            city: cityName,
            ratingValue: doctor.rating_avg ?? doctor.rating ?? null,
            reviewCount: doctor.reviews_count ?? null,
            // the profile's own visit fees (entity-graph sends them only when really priced)
            fees: [doctor.price_clinic, doctor.price_online, doctor.price_home],
          }),
          breadcrumbList([
            { name: "Nabd Plus", locale: locale as Locale, path: "/" }, // i18n-ok: brand name in structured data
            { name: doctor.specialty || (await getTranslations("PublicLanding"))("ld.crumbDoctors"), locale: locale as Locale, path: "/consultations/doctors" },
            { name: doctorName, locale: locale as Locale, path: doctorPath },
          ]),
          ...(faqs.length ? [faqJsonLd(faqs)] : []),
        ]}
      />
      <DirectAnswer sentences={directAnswer} />
      <ProfileHeader photoSrc={profile?.photo} photoAlt={profile?.photo ? doctorsT("doctorPhotoAlt", { name: doctorName }) : undefined} largePhoto={Boolean(profile?.photo)} summary={summary} summaryLabel={doctorsT("summaryLabel")} line={[specialtyLabel(names, doctor.specialty), facilityName].filter(Boolean).join(" · ") || undefined} stats={stats} />
      <LicenseLine text={license ? doctorsT("licenseLine", { number: license.number }) : null} verifiedLabel={license?.verified ? doctorsT("licenseVerified") : undefined} />
      <GuaranteeLine text={guarantee ? doctorsT("guaranteeLine", { minutes: guarantee.minutes, points: guarantee.points }) : null} />
      {scheduleTypes.length > 0 && doctor.id ? (
        <SectionCard id="doctor-appointments" title={doctorsT("slotsTitle")}>
          <DoctorSchedule
            doctorId={String(doctor.id)}
            locale={locale}
            types={scheduleTypes.map((type) => ({ value: type, label: doctorsT(`service_${type}`) }))}
            initialType={scheduleTypes[0]}
            labels={{ daysLabel: doctorsT("scheduleDaysLabel"), timesLabel: doctorsT("scheduleTimesLabel"), typesLabel: doctorsT("serviceTypeLabel"), today: doctorsT("scheduleToday"), tomorrow: doctorsT("scheduleTomorrow"), loading: doctorsT("scheduleLoading"), empty: doctorsT("scheduleEmpty"), noDays: doctorsT("scheduleNoDays"), error: doctorsT("scheduleError"), retry: doctorsT("scheduleRetry") }}
          />
        </SectionCard>
      ) : null}
      {insurers.length > 0 ? (
        <SectionCard id="doctor-insurance" title={c("acceptedInsurance")}>
          <div className={styles.chips}>{insurers.map((ins) => <span key={ins} className={styles.tag}>{ins}</span>)}</div>
          <p className={styles.body}>{c("insuranceDisplayOnly")}</p>
        </SectionCard>
      ) : null}
      <ClinicGallery id="clinic-photos-title" title={doctorsT("clinicPhotosTitle")} photos={profile?.clinicPhotos} openLabel={(n) => doctorsT("clinicPhotoOpen", { n })} altLabel={(n) => doctorsT("clinicPhotoAlt", { n })} />
      <BioSection id="bio-title" title={doctorsT("bioTitle")} bio={profile?.bio} />
      {spoken ? <SectionCard id="info-title" title={doctorsT("infoTitle")}><p className={styles.body}>{doctorsT("languagesLabel")}: {spoken}</p></SectionCard> : null}
      <EducationSection id="education-title" title={doctorsT("educationTitle")} rows={educationRows} />
      {reviews.length > 0 ? (
        <SectionCard id="reviews-title" title={doctorsT("reviewsTitle")}>
          <ReviewList items={reviews} scoreLabel={(score) => c("ratingOutOf", { value: formatNumber(locale, score) })} />
          {doctor.id ? <ButtonLink href={`/${locale}/consultations/doctors/${encodeURIComponent(String(doctor.id))}/reviews`} label={doctorsT("reviewsSeeAll")} variant="outline" /> : null}
        </SectionCard>
      ) : null}
      {faqs.length > 0 ? (
        <SectionCard id="doctor-faq" title={faqT("title")}>
          <div>
            {faqs.map((f, i) => (
              <details key={i} className={styles.faq}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </SectionCard>
      ) : null}
      <ActionLinks actions={[{ href: `/${locale}/consultations/doctors/${doctor.id || slug}`, label: c("actionBookConsultation") }]} />
    </ConsultPage>
  );
}
