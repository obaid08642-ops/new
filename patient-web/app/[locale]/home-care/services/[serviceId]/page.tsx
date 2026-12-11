import type { Metadata } from "next";
import { getMarketConfig } from "@/lib/market/market-config";
import { CatalogueViewBeacon } from "@/components-next/diagnostics/catalogue-view-beacon";
import { pickName, pickTexts, perLocaleOf } from "@/lib/i18n/localized";
import { LocalizedField, LocalizedList } from "@/components-next/ui/localized-field";
import { preparationField } from "@/lib/ordering/item";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components-next/json-ld";
import { DirectAnswer } from "@/components-next/seo/direct-answer";
import { breadcrumbList, medicalWebPage, nursingService, service as serviceLd, offerRange } from "@/lib/seo/structured-data";
import { faqJsonLd } from "@/lib/seo/json-ld";
import { localizedUrl, contentLanguageAlternates } from "@/lib/seo";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { extractHomeCareService, findHomeCareServiceInCatalog, parseHomeCareServiceId } from "@/lib/api/home-care-services";
import { getPublicNursingCatalog, getPublicNursingService } from "@/lib/api/nursing-catalog-server";
import { getPatientHomeCareService } from "@/lib/api/home-care-services-server";
import { getOptionalPatientAccessToken } from "@/lib/auth/session";
import { isLocale, locales } from "@/lib/i18n";
import { ConsultPage } from "@/components-next/consult/consult-page";
import { ConsultState } from "@/components-next/consult/consult-state";
import { BulletList, Facts, Hero, SectionCard, type FactRow } from "@/components-next/consult/consult-parts";
import { OffersSection } from "@/components-next/diagnostics/offers-section";
import { NURSING, ServiceChips, serviceIcon } from "@/components-next/nursing/nursing-parts";
import { money, pickText } from "@/components-next/diagnostics/diag-parts";
import consult from "@/components-next/consult/consult.module.css";
import { servicePayFlow } from "@/lib/nursing/pay-flow";
import { ButtonLink } from "@/components-next/pharmacy/button-link";

type Props = { params: Promise<{ locale: string; serviceId: string }>; searchParams?: Promise<{ pay?: string }> };

/** The public catalogue entry for this service (what crawlers and signed-out patients read). */
async function publicService(serviceId: string) {
  if (!parseHomeCareServiceId(serviceId).success) return null;
  const catalog = await getPublicNursingCatalog().catch(() => null);
  if (!catalog || !catalog.ok) return null;
  return findHomeCareServiceInCatalog(await catalog.json().catch(() => null), serviceId);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, serviceId } = await params;
  if (!isLocale(locale)) return {};
  const service = await publicService(serviceId);
  if (!service) return { robots: { index: false, follow: false } };
  const t = await getTranslations({ locale, namespace: "NursingWeb" });
  const seo = await getTranslations({ locale, namespace: "SeoAnswer" });
  const name = pickName(locale, service.names) ?? t("serviceTitle");
  const description = (pickTexts(locale, service.descriptions) ?? seo("homeCareWho", { name })).replace(/\s+/g, " ").slice(0, 160);
  const path = `/home-care/services/${encodeURIComponent(serviceId)}`;
  const canonical = localizedUrl(locale, path);
  return {
    title: `${name} | ${t("serviceTitle")}`,
    description,
    alternates: { canonical, languages: contentLanguageAlternates(path) },
    openGraph: { type: "website", url: canonical, title: name, description },
    robots: { index: true, follow: true },
  };
}

/** One home care service (canvas/ServiceHub detail): its name, what it is, the price and duration, and whether insurance covers it. */
export default async function HomeCareServicePage({ params, searchParams }: Props) {
  const currency = (await getMarketConfig()).currency.code;
  const { locale, serviceId } = await params;
  const pay = servicePayFlow(((await searchParams) ?? {}).pay);
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("NursingWeb");
  const seo = await getTranslations("SeoAnswer");
  const w = await getTranslations("DiagWeb");
  const faqT = await getTranslations("SeoFaq");
  // issue 650: the service page is public. A signed-in patient reads the service endpoint; everyone else (and a patient whose
  // session has ended) reads the service out of the public catalog. Signing in is asked for at booking, not here.
  if (!parseHomeCareServiceId(serviceId).success) notFound();
  const back = `/${locale}/nursing/catalog`;
  const token = await getOptionalPatientAccessToken();
  let service: ReturnType<typeof extractHomeCareService> = null;
  let reachable = true;
  if (token) {
    const response = await getPatientHomeCareService(serviceId, token);
    if (response.ok) service = extractHomeCareService(await response.json().catch(() => null));
    else if (response.status === 403 || response.status === 404) notFound();
    else if (response.status !== 401) reachable = false;
  }
  if (!service && reachable) {
    // the service with what nurses offer for it (GET /home-care/services/:id, public); the older catalogue list is the fallback
    const one = await getPublicNursingService(serviceId);
    if (one && one.ok) service = extractHomeCareService(await one.json().catch(() => null));
  }
  if (!service && reachable) {
    const catalog = await getPublicNursingCatalog();
    if (!catalog || !catalog.ok) reachable = false;
    else service = findHomeCareServiceInCatalog(await catalog.json().catch(() => null), serviceId);
  }
  if (!service && !reachable) {
    return (
      <ConsultPage locale={locale} title={t("serviceTitle")} backHref={back}>
        <ConsultState kind="error" title={t("serviceUnavailableTitle")} body={t("serviceUnavailableBody")} retryLabel={t("retry")} actionLabel={t("back")} actionHref={back} />
      </ConsultPage>
    );
  }
  if (!service) notFound();
  const name = pickName(locale, service.names) ?? "";
  const description = pickTexts(locale, service.descriptions);
  const preparation = preparationField(locale, service);
  const duration = [service.durationValue, service.duration].filter(Boolean).join(" ");
  const rows: FactRow[] = [
    ...(service.price !== undefined ? [{ label: t("priceLabel"), value: money(locale, service.price, currency), icon: "tag" as const, tone: NURSING.tone }] : []),
    ...(duration ? [{ label: t("durationLabel"), value: duration, icon: "clock-counter-clockwise" as const, tone: NURSING.tone }] : []),
  ];
  // AEO (Phase 8.3): FAQPage + visible FAQ from the facts this page itself renders — the service
  // description, its preparation list, the "from" price the offers section shows, its duration,
  // and insurance availability only when the record states it. A missing fact emits no question.
  const displayName = name || t("serviceTitle");
  const faqPrice = service.offer?.fromPrice ?? (service.offer === undefined ? service.price : undefined);
  const faqs: Array<{ q: string; a: string }> = [
    { q: faqT("nursingWhatQ", { name: displayName }), a: description ?? seo("homeCareWho", { name: displayName }) },
    ...(preparation.items.length ? [{ q: faqT("nursingPrepQ", { name: displayName }), a: preparation.items.join(" ") }] : []),
    ...(faqPrice !== undefined ? [{ q: faqT("nursingPriceQ", { name: displayName }), a: w("fromPrice", { price: money(locale, faqPrice, currency) }) }] : []),
    ...(duration ? [{ q: faqT("nursingDurationQ", { name: displayName }), a: duration }] : []),
    ...(service.insuranceAvailable ? [{ q: faqT("nursingInsuranceQ", { name: displayName }), a: faqT("nursingInsuranceA", { name: displayName }) }] : []),
  ];
  return (
    <ConsultPage locale={locale} title={name || t("serviceTitle")} backHref={back}>
      <CatalogueViewBeacon vertical="nursing" serviceId={service.id} />
      <JsonLd data={[
        medicalWebPage({ title: name || t("serviceTitle"), locale, path: `/home-care/services/${serviceId}`, description: description ?? null, speakable: true }),
        nursingService({ name: name || t("serviceTitle"), locale, path: `/home-care/services/${serviceId}`, description: description ?? null }),
        // the priced node: what nurses charge for this service (AggregateOffer), or the
        // catalogue price when no offer summary exists — the same price the page renders
        serviceLd({ name: name || t("serviceTitle"), locale, path: `/home-care/services/${serviceId}`, provider: "Nabd Plus", description: description ?? null, serviceType: "Home nursing", offers: offerRange(service.offers) ?? (service.price !== undefined && service.offer === undefined ? { low: service.price, high: service.price, currency: "SAR", count: 1 } : null) }),
        breadcrumbList([{ name: t("serviceTitle"), locale, path: "/nursing/catalog" }, { name: name || t("serviceTitle"), locale, path: `/home-care/services/${serviceId}` }]),
        faqJsonLd(faqs),
      ]} />
      <Hero icon={serviceIcon(service.nameAr, service.nameEn)} tone={NURSING.tone} title={<LocalizedField locale={locale} ar={service.names.ar} en={service.names.en} />} sub={t("eyebrow")}>
        <ServiceChips insurance={service.insuranceAvailable ? t("insurance") : undefined} />
      </Hero>
      <DirectAnswer sentences={[seo("homeCareWho", { name: name || t("serviceTitle") })]} />
      {description ? (
        <SectionCard id="service-about" title={t("aboutTitle")}>
          <LocalizedField as="p" className={consult.body} locale={locale} ar={service.descriptions.ar} en={service.descriptions.en} perLocale={perLocaleOf(service.descriptions)} />
        </SectionCard>
      ) : null}
      {preparation.items.length > 0 ? (
        <SectionCard id="service-prep" title={t("prepTitle")}>
          <LocalizedList locale={locale} field={preparation}>{(items) => <BulletList items={items} />}</LocalizedList>
        </SectionCard>
      ) : null}
      {rows.length > 0 ? (
        <SectionCard id="service-facts">
          <Facts rows={rows} label={t("serviceTitle")} />
        </SectionCard>
      ) : null}
      <SectionCard id="service-faq" title={faqT("title")}>
        <div>
          {faqs.map((f, i) => (
            <details key={i} className={consult.faq}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </SectionCard>
      <OffersSection currency={currency} locale={locale} t={w} kind="nursing" serviceId={service.id} offer={service.offer} offers={service.offers} price={service.price} bookLabel={t("bookCta")} />
      {/* journeys#60 (issue 1069): the service is booked on the website too (the book page asks for sign-in) */}
      {service.offer?.providersCount === 0 ? null : <ButtonLink href={`/${locale}/home-care/services/${encodeURIComponent(serviceId)}/book${pay === "insurance" ? "?pay=insurance" : ""}`} label={t("bookCta")} fullWidth />}
    </ConsultPage>
  );
}
