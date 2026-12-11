import { FieldText, LocalizedField } from "@/components-next/ui/localized-field";
import { getMarketConfig } from "@/lib/market/market-config";
import { SUGGEST_SCOPES } from "@/lib/search/suggest";
import { StaleWhileRevalidate } from "@/components-next/nav/stale-while-revalidate";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { extractDiagnosticBookings, type DiagnosticBooking } from "@/lib/api/diagnostics";
import { getDiagnosticBookings } from "@/lib/api/diagnostics-server";
import { extractLabServices, insuranceOffered } from "@/lib/api/labs";
import { extractLabProviders } from "@/lib/api/lab-providers";
import { requirePatientAccess } from "@/lib/auth/session";
import { patientApiUrl } from "@/lib/api/patient-api-url";
import { ItemActions } from "@/components-next/ordering/add-to-basket";
import { BasketBar } from "@/components-next/ordering/basket-bar";
import { isLocale, locales } from "@/lib/i18n";
import { contextQuery, whoOf } from "@/lib/ordering/context";
import { localizedUrl } from "@/lib/seo";
import { FIcon } from "@/components-next/ui-generated/components/FIcon";
import { Icon } from "@/components-next/ui-generated/src/Icon";
import { ConsultPage } from "@/components-next/consult/consult-page";
import { ConsultState } from "@/components-next/consult/consult-state";
import { CAT_LABEL, ReferralNote, ItemCard, LabCard, LAB, PackageCard, RADIOLOGY, Rail, SearchForm, SectionHead, money, pickText } from "@/components-next/diagnostics/diag-parts";
import { ItemCatalog, type CatalogChip, type CatalogRow } from "@/components-next/diagnostics/item-catalog";
import { labRow } from "@/components-next/diagnostics/catalog-rows";
import { catalogRows, loadCatalogPage, type CatalogLoad } from "@/components-next/diagnostics/catalog-load";
import { diagArtKey, diagArtKeysOf, parseDiagArt } from "@/components-next/ui-generated/icons/diag-art";
import { DiagArt } from "@/components-next/diagnostics/diag-art";
import { diagStatus } from "@/components-next/diagnostics/status";
import { RowCard } from "@/components-next/consult/consult-parts";
import styles from "@/components-next/diagnostics/diag.module.css";
import type { Metadata } from "next";
import { diagnosticBookingHref } from "@/lib/diagnostics-links";
import { byPrice, byRating, matchesQuery, parseHubFilter, parseHubPages, MAX_HUB_PAGES as MAX_PAGES } from "@/lib/diagnostics-hub";
import { CATALOG_PAGE_SIZE, catalogSortOf, serverCategoryOf } from "@/lib/diagnostics-catalog";
import { HubFilterSheet } from "@/components-next/diagnostics/hub-filter-sheet";
import { publicReadSignal } from "@/lib/api/public-timeout";
import { pickName, pickTexts, perLocaleOf } from "@/lib/i18n/localized";
import { FILL_PRESCRIPTION } from "@/components-next/ui-generated/icons/glyphs/prescription";
import { FIconByName } from "@/components-next/icons/ficon-by-name";

type Props = { params: Promise<{ locale: string }>; searchParams?: Promise<{ kind?: string; place?: string; pay?: string; for?: string; q?: string; show?: string; sort?: string; more?: string; cat?: string; nofast?: string; sameday?: string }> };

const LIMIT_PACKAGES = 6;
const LIMIT_BOOKINGS = 3;
const MOST_REQUESTED = 6;
export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "Diagnostics" });
  const canonical = localizedUrl(locale, "/diagnostics");
  return {
    title: t("title"),
    description: t("eyebrow"),
    alternates: {
      canonical,
      languages: { ...Object.fromEntries(locales.map((l) => [l, localizedUrl(l, "/diagnostics")])), "x-default": localizedUrl("ar", "/diagnostics") },
    },
    openGraph: { type: "website", url: canonical, title: t("title"), description: t("eyebrow"), siteName: "Nabd Plus" },
    twitter: { card: "summary", title: t("title"), description: t("eyebrow") },
    robots: { index: true, follow: true },
  };
}

type Domain = { domain: "labs" | "radiology"; ok: boolean; bookings: DiagnosticBooking[] };

/** The hub (canvas/ServiceHub): search, the two kinds, the place and payment filters, the quick links, packages and tests or radiology scans, and the patient's own requests when signed in. */
export default async function DiagnosticsPage({ params, searchParams }: Props) {
  const currency = (await getMarketConfig()).currency.code;
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const query = (await searchParams) ?? {};
  const who = whoOf(query.for); // another family member (the patient by default), kept on the links into the ordering steps
  const kind = query.kind === "radiology" ? "radiology" : "labs";
  const parsed = parseHubFilter(query);
  const filter = parsed;
  const pages = parseHubPages(query.more);
  const cat = parseDiagArt(query.cat, kind === "radiology" ? "radiology" : "lab");
  const place = query.place === "facility" ? "facility" : "home";
  // The tests list is the same full list as /labs until the patient picks a place (CAT-1): only an explicit ?place= filters it
  const placeExplicit = query.place === "facility" || query.place === "home";
  // Decision 30 (owner 2026-10-14, question 5): insurance or self-pay first; self-pay is the default.
  const wantedPay = query.pay === "insurance" ? "insurance" : "self_pay";
  // the filter sheet's two toggles (fasting_required / turnaround_hours of the catalogue)
  const noFast = query.nofast === "1";
  const sameDay = query.sameday === "1";
  const t = await getTranslations("DiagWeb");
  const d = await getTranslations("Diagnostics");
  const o = await getTranslations("OrderingFlow");
  const rtl = locale === "ar" || locale === "ur";

  // The patient's own requests (a signed-in patient only); the public catalogue below needs no session.
  let token: string | null = null;
  try {
    token = await requirePatientAccess(locale);
  } catch {
    token = null;
  }
  let domains: Domain[] = [];
  if (token) {
    const [labsResponse, radiologyResponse] = await Promise.all([getDiagnosticBookings(token, "labs"), getDiagnosticBookings(token, "radiology")]);
    const toDomain = async (domain: "labs" | "radiology", response: Response): Promise<Domain> => ({ domain, ok: response.ok, bookings: response.ok ? extractDiagnosticBookings(await response.json().catch(() => null)) : [] });
    domains = await Promise.all([toDomain("labs", labsResponse), toDomain("radiology", radiologyResponse)]);
  }

  // The full list is paged by the SERVER (page / limit / category / search / sort on the catalogue endpoints): the open steps are the first
  // `pages` pages; "Most requested" is the first six rows in the server's own popularity order (no search, sort or category).
  const listKind = kind === "radiology" ? "radiology" : "lab";
  const sortFlag = catalogSortOf(filter.sort);
  const serverCategory = serverCategoryOf(listKind, cat);
  const wantsTests = !(listKind === "lab" && filter.show === "packages");
  const pageNumbers = Array.from({ length: pages }, (_, i) => i + 1);
  const [pageLoads, stripLoad, labsForPay, pkgsRes] = await Promise.all([
    wantsTests ? Promise.all(pageNumbers.map((n) => loadCatalogPage({ kind: listKind, page: n, search: filter.q || undefined, sort: sortFlag, category: serverCategory }))) : Promise.resolve([] as CatalogLoad[]),
    wantsTests && !filter.q ? loadCatalogPage({ kind: listKind, page: 1, limit: MOST_REQUESTED }) : Promise.resolve(null),
    // the radiology view still needs to know whether any lab takes insurance (the payment choice of the order)
    listKind === "radiology" && wantedPay === "insurance" ? loadCatalogPage({ kind: "lab", page: 1 }) : Promise.resolve(null),
    fetch(patientApiUrl("/labs/packages"), { signal: publicReadSignal(), headers: { Accept: "application/json" }, cache: "no-store" }).catch(() => null),
  ]);
  // the approved labs strip (GET /providers?type=lab, public); a failed read leaves the strip out
  const providersRes = kind === "labs" ? await fetch(patientApiUrl("/providers?type=lab"), { signal: publicReadSignal(), headers: { Accept: "application/json" }, next: { revalidate: 300 } }).catch(() => null) : null;
  const providerRows = providersRes && providersRes.ok ? extractLabProviders(await providersRes.json().catch(() => null)) : [];
  const approvedLabs = (filter.sort === "rating" ? byRating(providerRows) : providerRows).filter((lab) => matchesQuery(filter.q, lab.nameAr, lab.nameEn)).slice(0, 8);
  const packages = pkgsRes && pkgsRes.ok ? extractLabServices(await pkgsRes.json().catch(() => null)) : [];
  // the pages that arrived, in order (a failed later page ends the list there); the first page failing is a failed catalogue
  const okLoads: CatalogLoad[] = [];
  for (const load of pageLoads) { if (!load.ok) break; okLoads.push(load); }
  const catalogFailed = wantsTests && okLoads.length === 0;
  const lastLoad = okLoads[okLoads.length - 1];
  // Nothing takes insurance: the choice is not offered (no empty list behind it) and a pay=insurance link falls back to self-pay.
  const labsLoaded = listKind === "lab" ? okLoads.flatMap((l) => l.labs) : labsForPay?.labs ?? [];
  const anyInsurance = insuranceOffered([...labsLoaded.filter((s) => s.isPackage !== true), ...packages]);
  const pay = wantedPay === "insurance" && anyInsurance ? "insurance" : "self_pay";

  const href = (over: Partial<{ kind: string; place: string; pay: string; show: string; sort: string; more: number; cat: string }>) => {
    const next = { kind, place, pay, show: filter.show ?? "", sort: filter.sort ?? "", more: 1, cat: cat === "all" ? "" : cat, ...over };
    const params = new URLSearchParams();
    if (filter.q) params.set("q", filter.q);
    if (next.show && next.kind === "labs") params.set("show", next.show);
    if (next.sort) params.set("sort", next.sort);
    if (next.kind !== "labs") params.set("kind", next.kind);
    if (next.place !== "home" || placeExplicit || over.place !== undefined) params.set("place", next.place);
    if (next.pay !== "self_pay") params.set("pay", next.pay);
    if (noFast) params.set("nofast", "1");
    if (sameDay) params.set("sameday", "1");
    if (next.cat && next.kind === kind) params.set("cat", next.cat);
    if (next.more > 1) params.set("more", String(next.more));
    const qs = params.toString();
    return `/${locale}/diagnostics${qs ? `?${qs}` : ""}`;
  };

  const ordered = <T extends { price?: number }>(rows: T[]) => (filter.sort === "price" ? byPrice(rows) : rows);
  const named = (x: { nameAr?: string; nameEn?: string }) => matchesQuery(filter.q, x.nameAr, x.nameEn);
  const pays = (x: (typeof packages)[number]) => pay === "insurance" ? x.insuranceAvailable === true : x.cashAvailable !== false;
  const fittingPackages = filter.show === "tests" ? [] : ordered(packages.filter((p) => !p.unavailable && pays(p) && named(p)));
  const shownPackages = fittingPackages.slice(0, LIMIT_PACKAGES);

  const orderPlace: "home" | "facility" = place === "facility" ? "facility" : "home";
  const orderPay = pay === "insurance" ? "insurance" : "cash";
  const itemHref = (id: string, itemKind: "lab" | "radiology", facilityOnly = false) => `/${locale}/labs/${encodeURIComponent(id)}${contextQuery({ kind: itemKind, place: facilityOnly ? "facility" : orderPlace, pay: orderPay, who })}`;
  const orderHref = (itemKind: "lab" | "radiology") => `/${locale}/labs/basket${contextQuery({ kind: itemKind, place: orderPlace, pay: orderPay, who })}`;
  const rowCtx = { locale, currency, tr: (key: Parameters<typeof t>[0], values?: Record<string, string | number>) => t(key, values), itemHref };
  const order = { place: orderPlace, pay: (pay === "insurance" ? "insurance" : "self_pay") as "insurance" | "self_pay" };
  // The "Packages" chip (labs) opens the packages as cards of the same kind; a chip while it is open is a full navigation back to the tests.
  const packagesOpen = listKind === "lab" && filter.show === "packages";
  const chipsOf = (chipKind: "lab" | "radiology"): CatalogChip[] => [
    { key: "all", label: t("catAll"), href: href({ cat: "", show: "" }), nav: packagesOpen },
    ...diagArtKeysOf(chipKind).map((key) => ({ key, label: t(CAT_LABEL[key]), href: href({ cat: key, show: "" }), nav: packagesOpen })),
    ...(chipKind === "lab" ? [{ key: "packages" as const, label: t("catPackages"), href: href({ cat: "", show: "packages" }), nav: true }] : []),
  ];
  const listOrder = { place: placeExplicit ? orderPlace : ("all" as const), pay: order.pay, noFasting: noFast, sameDay };
  const listRows: CatalogRow[] = catalogRows(listKind, okLoads, listOrder, rowCtx);
  // the packages chip: every package that fits as the same card (fasting / result time only when the package carries them), no paging
  const packageRows: CatalogRow[] = fittingPackages.map((pkg) => labRow(pkg, rowCtx));
  const popularRows: CatalogRow[] = stripLoad?.ok ? catalogRows(listKind, [stripLoad], listOrder, rowCtx) : [];
  const catalogProps = {
    rows: listRows, page: okLoads.length, hasMore: lastLoad?.hasMore ?? false, cat,
    query: { locale, q: filter.q || undefined, sort: filter.sort, place: listOrder.place, pay: order.pay, extra: { ...(noFast ? { nofast: "1" } : {}), ...(sameDay ? { sameday: "1" } : {}) } },
    moreHref: href({ more: Math.min(pages + 1, MAX_PAGES) }), moreLabel: t("showMore"), chipsLabel: t("catLabel"), errorLabel: t("catalogErrorBody"),
  };
  const strip = (rows: CatalogRow[], itemKind: "lab" | "radiology", id: string) => (
    <section className={styles.stack} aria-labelledby={id}>
      <SectionHead id={id} title={t("mostRequested")} />
      <ul className={styles.itemRail} aria-label={t("mostRequested")}>
        {rows.map((row) => (
          <ItemCard key={row.id} href={row.href} title={<FieldText text={row.title} mark={row.titleMark} />} tags={row.tags} note={row.note} meta={row.meta} rating={row.rating} price={row.price} art={row.art} imageUrl={row.imageUrl} offer={row.offer} actions={<ItemActions kind={itemKind} line={row.line} orderHref={orderHref(itemKind)} disabled={row.offer?.none === true} />} />
        ))}
      </ul>
    </section>
  );
  const caret = <Icon name={rtl ? "caret-left" : "caret-right"} size={20} tone="currentColor" />;
  const mine = domains.filter((entry) => entry.bookings.length > 0);

  return (
    <ConsultPage locale={locale} title={t("hubTitle")} backHref={`/${locale}`} resultsHref={`/${locale}/orders`}>
      <StaleWhileRevalidate />
      {/* Two big tabs first (labs / radiology), then the search row: [search][filter button][prescription icon button]. */}
      <nav className={styles.kinds} aria-label={t("kindLabel")}>
        <Link href={href({ kind: "labs" })} replace className={styles.kind} aria-current={kind === "labs" ? "page" : undefined}>
          <FIconByName icon={LAB.icon} tone={LAB.tone} size={40} />
          <span className={styles.kindTitle}>{t("kindLabs")}</span>
        </Link>
        <Link href={href({ kind: "radiology" })} replace className={styles.kind} aria-current={kind === "radiology" ? "page" : undefined}>
          <FIconByName icon={RADIOLOGY.icon} tone={RADIOLOGY.tone} size={40} />
          <span className={styles.kindTitle}>{t("kindRadiology")}</span>
        </Link>
      </nav>

      {/* The search filters the lists of the chosen kind in place (the app does; radiology has no search page), the URL keeps it. */}
      <SearchForm
        suggest={{ locale, scope: kind === "labs" ? SUGGEST_SCOPES.labs : SUGGEST_SCOPES.radiology }}
        action={`/${locale}/diagnostics`}
        defaultValue={filter.q}
        placeholder={kind === "labs" ? t("searchLabs") : t("searchRadiology")}
        label={t("searchLabel")}
        submitLabel={t("search")}
        tools={
          <>
            <HubFilterSheet
              locale={locale}
              kind={kind}
              q={filter.q}
              cat={cat}
              values={{ place: placeExplicit ? place : "all", pay: kind === "labs" ? pay : "self_pay", sort: filter.sort ?? "", noFast, sameDay }}
              showPay={kind === "labs" && anyInsurance}
              count={(placeExplicit ? 1 : 0) + (kind === "labs" && pay === "insurance" ? 1 : 0) + (filter.sort ? 1 : 0) + (noFast ? 1 : 0) + (sameDay ? 1 : 0)}
              resultCount={packagesOpen ? packageRows.length : listRows.length}
              resultMore={packagesOpen ? false : catalogProps.hasMore}
            />
            {/* "Have a doctor's order?": what the old full-width row opened */}
            <Link href={`/${locale}/medical-orders`} className={styles.rxButton} aria-label={o("orderTitle")}>
              <FIcon icon="prescription" glyph={FILL_PRESCRIPTION} tone={LAB.tone} size={36} />
            </Link>
          </>
        }
        below={
          <>
            {kind !== "labs" ? <input type="hidden" name="kind" value={kind} /> : null}
            {place !== "home" || placeExplicit ? <input type="hidden" name="place" value={place} /> : null}
            {pay !== "self_pay" ? <input type="hidden" name="pay" value={pay} /> : null}
            {filter.show && kind === "labs" ? <input type="hidden" name="show" value={filter.show} /> : null}
            {filter.sort ? <input type="hidden" name="sort" value={filter.sort} /> : null}
            {noFast ? <input type="hidden" name="nofast" value="1" /> : null}
            {sameDay ? <input type="hidden" name="sameday" value="1" /> : null}
          </>
        }
      />

      {kind === "labs" && approvedLabs.length > 0 ? (
        <section className={styles.stack} aria-labelledby="hub-approved-labs">
          <SectionHead id="hub-approved-labs" title={t("approvedLabs")} href={`/${locale}/diagnostics/labs`} linkLabel={t("labsAll")} />
          <ul className={styles.labGrid} aria-label={t("approvedLabs")}>
            {approvedLabs.map((lab) => (
              <LabCard
                key={lab.id}
                href={`/${locale}/diagnostics/labs/${encodeURIComponent(lab.id)}`}
                title={<LocalizedField locale={locale} ar={lab.nameAr} en={lab.nameEn} />}
                sub={lab.rating !== undefined ? t("labRating", { n: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(lab.rating) }) : undefined}
                tags={lab.homeVisit ? [{ label: t("labHomeTag"), tone: LAB.tone }] : []}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {catalogFailed ? (
        <ConsultState kind="error" title={t("catalogErrorTitle")} body={t("catalogErrorBody")} retryLabel={t("retry")} />
      ) : kind === "labs" ? (
        <>
          {!packagesOpen && shownPackages.length > 0 ? (
            <section className={styles.stack} aria-labelledby="hub-packages">
              <SectionHead id="hub-packages" title={t("packagesTitle")} href={`/${locale}/diagnostics/packages`} linkLabel={t("packagesAll")} />
              <Rail label={t("packagesTitle")}>
                {shownPackages.map((pkg) => {
                  const name = pickName(locale, pkg.names) ?? "";
                  return (
                    <PackageCard
                      key={pkg.id}
                      art={diagArtKey({ kind: "lab", names: Object.values(pkg.names) })}
                      href={itemHref(pkg.id, "lab")}
                      title={name}
                      sub={pickTexts(locale, pkg.descriptions) ? <LocalizedField locale={locale} ar={pkg.descriptions.ar} en={pkg.descriptions.en} perLocale={perLocaleOf(pkg.descriptions)} /> : undefined}
                      count={pkg.includedServices?.length ? t("packageCount", { count: pkg.includedServices.length }) : undefined}
                      price={pkg.price !== undefined ? money(locale, pkg.price, currency) : undefined}
                      was={pkg.oldPrice !== undefined && pkg.price !== undefined && pkg.oldPrice > pkg.price ? money(locale, pkg.oldPrice, currency) : undefined}
                      cta={t("details")}
                    />
                  );
                })}
              </Rail>
            </section>
          ) : null}

          {popularRows.length > 0 ? strip(popularRows, "lab", "hub-popular-tests") : null}

          <section className={styles.stack} aria-labelledby="hub-tests">
            <SectionHead id="hub-tests" title={t("allTestsTitle")} />
            {!packagesOpen && listRows.length === 0 && cat === "all" && !catalogProps.hasMore ? (
              <ConsultState kind="empty" icon="test-tube" tone={LAB.tone} title={t("noTestsTitle")} body={t("noTestsBody")} />
            ) : (
              <ItemCatalog key={`lab|${filter.q}|${filter.sort ?? ""}|${orderPlace}|${order.pay}|${pages}|${noFast}|${sameDay}|${packagesOpen}`} {...catalogProps} packageRows={packagesOpen ? packageRows : undefined} kind="lab" chips={chipsOf("lab")} orderHref={orderHref("lab")} listLabel={t("allTestsTitle")} emptyTitle={t("noTestsTitle")} emptyBody={t("noTestsBody")} />
            )}
          </section>
        </>
      ) : (
        <section className={styles.stack} aria-labelledby="hub-scans">
          <ReferralNote>{t("referralNote")}</ReferralNote>
          {popularRows.length > 0 ? strip(popularRows, "radiology", "hub-popular-scans") : null}
          <SectionHead id="hub-scans" title={t("allScansTitle")} />
          {listRows.length === 0 && cat === "all" && !catalogProps.hasMore ? (
            <ConsultState kind="empty" icon="scan" tone={RADIOLOGY.tone} title={t("noScansTitle")} body={t("noScansBody")} />
          ) : (
            <ItemCatalog key={`radiology|${filter.q}|${filter.sort ?? ""}|${orderPlace}|${order.pay}|${pages}|${noFast}|${sameDay}`} {...catalogProps} kind="radiology" chips={chipsOf("radiology")} orderHref={orderHref("radiology")} listLabel={t("allScansTitle")} emptyTitle={t("noScansTitle")} emptyBody={t("noScansBody")} />
          )}
        </section>
      )}

      {mine.map(({ domain, bookings }) => (
        <section className={styles.stack} key={domain} aria-labelledby={`hub-${domain}`}>
          <SectionHead id={`hub-${domain}`} title={d(`${domain}.title`)} href={`/${locale}/orders`} linkLabel={t("allRequests")} />
          {bookings.slice(0, LIMIT_BOOKINGS).map((booking) => {
            const label = domain === "labs" ? d("labs.label") : pickName(locale, booking.scanNames) ?? d("radiology.label");
            const status = diagStatus(booking.state);
            return (
              <RowCard
                key={booking.id}
                href={diagnosticBookingHref(locale, domain, booking.id)}
                icon={domain === "labs" ? LAB.icon : RADIOLOGY.icon}
                tone={domain === "labs" ? LAB.tone : RADIOLOGY.tone}
                art={<DiagArt art={diagArtKey({ kind: domain === "labs" ? "lab" : "radiology", names: Object.values((domain === "labs" ? booking.testNames : booking.scanNames) ?? {}) })} size={48} />}
                title={label}
                sub={status.key === "unknown" ? d("statusUnavailable") : t(`status_${status.key}`)}
                caret={caret}
              />
            );
          })}
        </section>
      ))}
      <BasketBar locale={locale} kind={kind === "radiology" ? "radiology" : "lab"} place={orderPlace} pay={orderPay} who={who} />
    </ConsultPage>
  );
}
