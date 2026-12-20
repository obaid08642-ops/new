import type { Metadata } from "next";
import { getMarketConfig } from "@/lib/market/market-config";
import { pickName } from "@/lib/i18n/localized";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { nurseFilterCount } from "@/lib/diagnostics-filter-count";
import { extractHomeCareService, parseHomeCareServiceId } from "@/lib/api/home-care-services";
import { getPatientHomeCareService } from "@/lib/api/home-care-services-server";
import { callPatientApi } from "@/lib/api/upstream";
import { pointFromAddresses } from "@/lib/ordering/context";
import { requirePatientAccess } from "@/lib/auth/session";
import { getDirection, isLocale } from "@/lib/i18n";
import { NURSE_NATIONALITIES, nurseAvailableOf, nurseGenderOf, nurseNationalityOf, nurseSortOf, parseNurses, type NurseGender, type NurseNationality, type NurseSort } from "@/lib/nursing/nurse";
import { servicePayFlow } from "@/lib/nursing/pay-flow";
import { ConsultPage } from "@/components-next/consult/consult-page";
import { ConsultState } from "@/components-next/consult/consult-state";
import { Hero, Notice, RowCard } from "@/components-next/consult/consult-parts";
import { Caret, NURSING, NurseFacts, RowList, serviceIcon } from "@/components-next/nursing/nursing-parts";
import { money, pickText } from "@/components-next/diagnostics/diag-parts";
import consult from "@/components-next/consult/consult.module.css";

type Props = { params: Promise<{ locale: string; serviceId: string }>; searchParams?: Promise<{ sort?: string; gender?: string; pay?: string; availability?: string; nationality?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "NursingWeb" });
  return { title: t("bookTitle"), robots: { index: false, follow: false } };
}

/**
 * The nurses who give a service (the app's service-details): a card each with facility, rating, years, availability and the price, a sort and a
 * gender filter, the prescription notice for services that need one, and "Select", which opens the nurse's page where the day, time, address and payment are chosen.
 */
export default async function HomeCareBookPage({ params, searchParams }: Props) {
  const currency = (await getMarketConfig()).currency.code;
  const { locale, serviceId } = await params;
  if (!isLocale(locale) || !parseHomeCareServiceId(serviceId).success) notFound();
  setRequestLocale(locale);
  const query = (await searchParams) ?? {};
  const sort: NurseSort = nurseSortOf(query.sort);
  const gender: NurseGender = nurseGenderOf(query.gender);
  const availableNow = nurseAvailableOf(query.availability);
  const nationality: NurseNationality = nurseNationalityOf(query.nationality);
  const pay = servicePayFlow(query.pay);
  const t = await getTranslations("NursingWeb");
  const token = await requirePatientAccess(locale);
  const back = `/${locale}/home-care/services/${encodeURIComponent(serviceId)}`;
  const params2 = new URLSearchParams({ type: serviceId });
  // nearest needs the patient's point: the default address (the same read the ordering context bar makes); with none the list stays unsorted and says so
  let nearestPoint: { lat: number; lng: number } | null = null;
  if (sort === "nearest") {
    const addressesResponse = await callPatientApi("/users/me/addresses", { cache: "no-store" }, token).catch(() => null);
    nearestPoint = addressesResponse?.ok ? pointFromAddresses(await addressesResponse.json().catch(() => null)) : null;
  }
  if (sort === "nearest") {
    if (nearestPoint) { params2.set("sort", "nearest"); params2.set("lat", String(nearestPoint.lat)); params2.set("lng", String(nearestPoint.lng)); }
  } else if (sort !== "any") params2.set("sort", sort);
  if (gender !== "any") params2.set("gender", gender);
  if (availableNow) params2.set("available", "true");
  if (nationality !== "any") params2.set("nationality", nationality);
  const [serviceRes, nursesRes] = await Promise.all([
    getPatientHomeCareService(serviceId, token),
    callPatientApi(`/home-care/providers?${params2.toString()}`, { cache: "no-store" }, token),
  ]);
  if (serviceRes.status === 401) redirect(`/${locale}/login`);
  if (serviceRes.status === 403 || serviceRes.status === 404) notFound();
  const service = serviceRes.ok ? extractHomeCareService(await serviceRes.json().catch(() => null)) : null;
  if (!service || !nursesRes.ok) {
    return (
      <ConsultPage locale={locale} title={t("bookTitle")} backHref={back}>
        <ConsultState kind="error" title={t("serviceUnavailableTitle")} body={t("serviceUnavailableBody")} retryLabel={t("retry")} actionLabel={t("back")} actionHref={back} />
      </ConsultPage>
    );
  }
  const nurses = parseNurses(await nursesRes.json().catch(() => null));
  const name = pickName(locale, service.names) ?? t("serviceTitle");
  const caret = <Caret rtl={getDirection(locale) === "rtl"} />;
  const href = (over: Partial<{ sort: NurseSort; gender: NurseGender; availableNow: boolean; nationality: NurseNationality }>) => {
    const next = { sort, gender, availableNow, nationality, ...over };
    const qs = new URLSearchParams({ ...(next.sort !== "any" ? { sort: next.sort } : {}), ...(next.gender !== "any" ? { gender: next.gender } : {}), ...(next.availableNow ? { availability: "now" } : {}), ...(next.nationality !== "any" ? { nationality: next.nationality } : {}), ...(pay === "insurance" ? { pay: "insurance" } : {}) }).toString();
    return `/${locale}/home-care/services/${encodeURIComponent(serviceId)}/book${qs ? `?${qs}` : ""}`;
  };
  const profileHref = (id: string) => `/${locale}/nursing/nurses/${encodeURIComponent(id)}?${new URLSearchParams({ serviceId, ...(pay === "insurance" ? { pay: "insurance" } : {}) }).toString()}`;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const filterCount = nurseFilterCount({ sort, gender, availableNow, nationality });
  return (
    <ConsultPage locale={locale} title={t("bookTitle")} backHref={back}>
      <Hero icon={serviceIcon(service.nameAr, service.nameEn)} tone={NURSING.tone} title={name} sub={service.price !== undefined ? money(locale, service.price, currency) : t("eyebrow")} />
      {/* Injections and drips need a prescription the nurse can see (the catalogue says which services do); an unknown answer asks for it too, as the app does. */}
      {service.requiresPrescription !== false ? <Notice warn>{t("rxNotice")}</Notice> : null}
      {filterCount > 0 ? (
        <div className={consult.segLinks} role="group" aria-label={t("filtersOn", { count: filterCount })}>
          <span>{t("filtersOn", { count: filterCount })}</span>
          <Link href={href({ sort: "any", gender: "any", availableNow: false, nationality: "any" })} replace className={consult.activeFilterClear}>{t("resetFilters")}</Link>
        </div>
      ) : null}
      <nav className={consult.segLinks} aria-label={t("sortTitle")}>
        <Link href={href({ sort: "any" })} replace aria-current={sort === "any" ? "page" : undefined}>{t("sortAny")}</Link>
        <Link href={href({ sort: "nearest" })} replace aria-current={sort === "nearest" ? "page" : undefined}>{t("sortNearest")}</Link>
        <Link href={href({ sort: "rating" })} replace aria-current={sort === "rating" ? "page" : undefined}>{t("sortRating")}</Link>
      </nav>
      <nav className={consult.segLinks} aria-label={t("filterGender")}>
        {(["any", "female", "male"] as const).map((value) => (
          <Link key={value} href={href({ gender: value })} replace aria-current={gender === value ? "page" : undefined}>{t(`gender_${value}`)}</Link>
        ))}
      </nav>
      <nav className={consult.segLinks} aria-label={t("filterAvailability")}>
        <Link href={href({ availableNow: false })} replace aria-current={!availableNow ? "page" : undefined}>{t("gender_any")}</Link>
        <Link href={href({ availableNow: true })} replace aria-current={availableNow ? "page" : undefined}>{t("availableNow")}</Link>
      </nav>
      <nav className={consult.segLinks} aria-label={t("filterNationality")}>
        {(["any", ...NURSE_NATIONALITIES] as const).map((value) => (
          <Link key={value} href={href({ nationality: value })} replace aria-current={nationality === value ? "page" : undefined}>{t(`nationality_${value}`)}</Link>
        ))}
      </nav>
      {sort === "nearest" && !nearestPoint ? <Notice warn>{t("nearestNoAddress")}</Notice> : null}
      {nurses.length === 0 ? (
        <ConsultState kind="empty" icon="user-circle" tone={NURSING.tone} title={t("noNurses")} />
      ) : (
        <RowList label={t("chooseNurse")}>
          {nurses.map((nurse) => {
            const facts = [
              nurse.rating !== undefined ? t("ratingLine", { rating: number.format(nurse.rating), count: number.format(nurse.reviewCount ?? 0) }) : "",
              nurse.distanceKm !== undefined ? t("distanceLine", { km: number.format(nurse.distanceKm) }) : "",
              nurse.years !== undefined ? t("yearsLine", { count: nurse.years }) : "",
              nurse.price !== undefined ? money(locale, nurse.price, currency) : t("priceAtBooking"),
            ].filter(Boolean);
            return (
              <li key={nurse.id}>
                <RowCard
                  href={profileHref(nurse.id)}
                  icon="user-circle"
                  tone={NURSING.tone}
                  title={pickText(locale, nurse.nameAr, nurse.nameEn) ?? ""}
                  sub={nurse.facility}
                  extra={<NurseFacts facts={facts} available={nurse.availableNow === undefined ? undefined : { label: nurse.availableNow ? t("availableNow") : t("notNow"), good: nurse.availableNow }} />}
                  caret={caret}
                />
              </li>
            );
          })}
        </RowList>
      )}
    </ConsultPage>
  );
}
