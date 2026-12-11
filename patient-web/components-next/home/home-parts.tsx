import Link from "next/link";
import { NavLink } from "@/components-next/nav/nav-link";
import { SoftLinks } from "@/components-next/nav/soft-links";
import { CatalogImage } from "@/components-next/pharmacy/catalog-image";
import { getTranslations } from "next-intl/server";
import { DoctorCard } from "@/components-next/ui-generated/components/Cards";
import { FIcon } from "@/components-next/ui-generated/components/FIcon";
import { ListItem, SectionHeader, ServiceTile } from "@/components-next/ui-generated/components/Surfaces";
import { SERVICE_ICONS } from "@/components-next/ui-generated/icons/fill";
import type { FillIconName, ServiceName, ServiceTone } from "@/components-next/ui-generated/icons/fill";
import { NabdMark } from "@/components-next/nabd-mark";
import { HeroSearch } from "./hero-search";
import { doctorDisplayName, type DoctorRow } from "@/lib/api/doctors";
import { curatedHref } from "@/lib/curated";
import { formatNextSlot } from "@/lib/format-slot";
import { allowedImageUrl } from "@/lib/image-hosts";
import { specialtyLabel, type SpecialtySlug } from "@/lib/specialties";
import type { HomeSection } from "@/lib/api/public-config-server";
import type { Locale } from "@/lib/i18n";
import type { RecordRow, ReminderCard as ReminderCardData } from "@/lib/api/dashboard-extras";
import { NONE_DISABLED, isPathHidden, visibleItems, type DisabledModules } from "@/lib/modules";
import styles from "./home.module.css";
import { FILL_SPARKLE } from "@/components-next/ui-generated/icons/glyphs/sparkle";
import { FIconByName } from "@/components-next/icons/ficon-by-name";

type T = Awaited<ReturnType<typeof getTranslations>>;

/** Service tones that are also CSS colour names, taken from the handoff service map (the colours stay in the tokens). */
const TONE = { care: SERVICE_ICONS.nursing.tone, rx: SERVICE_ICONS.pharmacy.tone, food: SERVICE_ICONS.nutrition.tone } as const;

/** The ECG line of the board, drawn once (decorative). */
function PulseLine() {
  return (
    <svg className={styles.pulse} viewBox="0 0 700 40" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path
        className={styles.pulsePath}
        d="M0 26 H300 L318 26 L330 8 L344 38 L358 4 L372 30 L384 26 H700"
        pathLength={100}
        fill="none"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** HomeWeb hero: eyebrow, title, pulse line and the search field (a plain GET form to /search, with instant suggestions). */
export function HeroCard({ locale, t, eyebrow, title, headingId }: { locale: Locale; t: T; eyebrow?: string; title: string; headingId: string }) {
  return (
    <section className={`${styles.hero} ${styles.riseInPlace}`} aria-labelledby={headingId}>
      <span className={styles.heroMark}><NabdMark size={34} /></span>
      <div className={styles.heroText}>
        {eyebrow ? <p className={styles.eyebrow}>{eyebrow}</p> : null}
        <h1 id={headingId} className={styles.title}>{title}</h1>
      </div>
      <PulseLine />
      <HeroSearch locale={locale} placeholder={t("searchPlaceholderShort")} label={t("searchLabel")} button={t("searchButton")} />
    </section>
  );
}

/** The next appointment (HomeWeb: the white card beside the hero). Rendered only for a real appointment. */
export function AppointmentCard({
  locale,
  t,
  appointment,
}: {
  locale: Locale;
  t: T;
  appointment: { id: string; doctorName: string | null; dateLabel: string | null; status: string | null };
}) {
  const date = appointment.dateLabel ? new Date(appointment.dateLabel) : null;
  const valid = date && !Number.isNaN(date.valueOf()) ? date : null;
  const day = valid ? new Intl.DateTimeFormat(locale, { day: "numeric" }).format(valid) : null;
  const month = valid ? new Intl.DateTimeFormat(locale, { month: "short" }).format(valid) : null;
  const time = valid ? new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(valid) : null;
  const meta = [time, appointment.status].filter(Boolean).join(" · ");
  return (
    <div className={`${styles.appt} ${styles.rise}`}>
      {day && month ? (
        <div className={styles.apptDate} aria-hidden="true">
          <span className={styles.apptDay}>{day}</span>
          <span className={styles.apptMonth}>{month}</span>
        </div>
      ) : null}
      <div className={styles.apptBody}>
        <span className={styles.apptLabel}>{t("nextAppointment")}</span>
        {appointment.doctorName ? <span className={styles.apptName}>{appointment.doctorName}</span> : null}
        {meta ? <span className={styles.apptMeta}>{meta}</span> : null}
      </div>
      <Link className={styles.outlineBtn} href={`/${locale}/appointments/${encodeURIComponent(appointment.id)}`}>{t("details")}</Link>
    </div>
  );
}

/** The nine services of HomeWeb, each the shared ServiceTile inside a link. */

/** `signedIn` is given by a per-request page (the dashboard); the static Home leaves it out and each link asks the session identity itself (F82-3). */
export function ServiceGrid({ locale, t, signedIn, disabled = NONE_DISABLED }: { locale: Locale; t: T; signedIn?: boolean; disabled?: DisabledModules }) {
  const base = `/${locale}`;
  const all: Array<{ name: ServiceName; label: string; href: string }> = [
    // Owner 2026-12-11: separate "استشر الآن" entry — doctors available now, patient chooses.
    { name: "consult", label: t("svcInstant"), href: `${base}/consultations/instant` },
    { name: "consult", label: t("svcConsult"), href: `${base}/consultations/doctors` },
    { name: "pharmacy", label: t("svcPharmacy"), href: `${base}/c` },
    { name: "lab", label: t("svcLabs"), href: `${base}/diagnostics` },
    { name: "nursing", label: t("svcNursing"), href: `${base}/nursing/catalog` },
    { name: "nutrition", label: t("svcNutrition"), href: `${base}/nutrition` },
    { name: "maternity", label: t("svcMaternity"), href: `${base}/maternity` },
    { name: "map", label: t("svcMap"), href: `${base}/map` },
    { name: "health", label: t("svcHealth"), href: `${base}/health` },
    { name: "emergency", label: t("svcEmergency"), href: `${base}/emergency` },
  ];
  // a switched-off module has no tile (#953)
  const items = visibleItems(all, (s) => s.href, disabled);
  return (
    <section aria-label={t("services")}>
      <ul className={`${styles.services} ${styles.rise}`}>
        {items.map((s) => (
          <li key={s.name}>
            <NavLink href={s.href} className={styles.tileLink} signedIn={signedIn}>
              <ServiceTile name={s.name} label={s.label} size="lg" />
            </NavLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The smart assistant card: two modes of the assistant and the monthly report (owner decisions 4 and 7: no skin analysis, no chat entry). */
export function AiCard({ locale, t, disabled = NONE_DISABLED }: { locale: Locale; t: T; disabled?: DisabledModules }) {
  const base = `/${locale}/ai`;
  if (isPathHidden(base, disabled)) return null;
  const tools: Array<{ icon: FillIconName; tone: ServiceTone; label: string; href: string }> = [
    { icon: "heartbeat", tone: TONE.care, label: t("aiSymptoms"), href: `${base}?mode=symptoms` },
    { icon: "translate", tone: TONE.rx, label: t("aiTranslator"), href: `${base}?mode=prescription` },
    { icon: "chart-line-up", tone: TONE.rx, label: t("aiReport"), href: `${base}/monthly-report` },
  ];
  return (
    <section className={styles.ai} aria-labelledby="home-ai-title">
      <div className={styles.aiHead}>
        <FIcon icon="sparkle" glyph={FILL_SPARKLE} tone={TONE.rx} chip="solid" size={56} />
        <div className={styles.aiText}>
          <h2 id="home-ai-title" className={styles.aiTitle}>{t("aiTitle")}</h2>
          <span className={styles.aiSub}>{t("aiSub")}</span>
        </div>
        <Link href={base} className={styles.aiStart}>{t("aiStart")}</Link>
      </div>
      <ul className={styles.aiTools}>
        {tools.map((tool) => (
          <li key={tool.href}>
            <Link href={tool.href} className={styles.aiTool}>
              <FIconByName icon={tool.icon} tone={tool.tone} chip="none" size={22} />
              <span>{tool.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const MORE: Array<{ key: string; href: string; icon: FillIconName; tone: ServiceTone }> = [
  { key: "appointments", href: "appointments", icon: "calendar-dots", tone: "blue" },
  { key: "medicines", href: "medicines", icon: "pill", tone: TONE.rx },
  { key: "orders", href: "orders", icon: "package", tone: TONE.care },
  { key: "homeCare", href: "home-care", icon: "first-aid-kit", tone: TONE.care },
  { key: "reminders", href: "health/medications?tab=all", icon: "clock-counter-clockwise", tone: TONE.rx },
  { key: "prescriptions", href: "prescriptions", icon: "prescription", tone: TONE.rx },
  { key: "family", href: "family", icon: "users-three", tone: "peach" },
  { key: "notifications", href: "notifications", icon: "bell", tone: TONE.rx },
  { key: "search", href: "search", icon: "magnifying-glass", tone: TONE.rx },
  { key: "offers", href: "offers", icon: "gift", tone: TONE.rx },
  { key: "programs", href: "programs", icon: "heart", tone: TONE.rx },
  { key: "returns", href: "returns", icon: "arrows-left-right", tone: TONE.rx },
  { key: "reports", href: "reports", icon: "file-text", tone: TONE.rx },
  { key: "loyalty", href: "loyalty", icon: "star", tone: "amber" },
  { key: "support", href: "support", icon: "headset", tone: "ink" },
  { key: "profile", href: "profile", icon: "user", tone: TONE.rx },
  { key: "settings", href: "settings", icon: "gear", tone: TONE.rx },
  { key: "articles", href: "articles", icon: "clipboard-text", tone: "ink" },
];

/** Every other patient page (the ones the service grid and the assistant card above do not already show), as the board's ListItem rows (the signed-in home; `labels` is the Dashboard namespace). */
export function AllServices({ locale, t, labels, disabled = NONE_DISABLED }: { locale: Locale; t: T; labels: T; disabled?: DisabledModules }) {
  const more = visibleItems(MORE, (m) => `/${locale}/${m.href}`, disabled);
  return (
    <section className={styles.section} aria-label={t("allServices")}>
      <SectionHeader title={t("allServices")} />
      <ul className={styles.rows}>
        {more.map((m) => (
          <li key={m.key}>
            <Link href={`/${locale}/${m.href}`} className={styles.rowLink}>
              <ListItem title={labels(m.key)} leading={{ icon: m.icon, tone: m.tone }} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Admin-curated home sections (GET /content/home): an image card per item. The admin stores a free-form `deep_link` (an app
 * route) and an image URL: the link is followed only when it is a page that exists on the web (under the page's locale), the
 * image only from the hosts next/image may load. Anything else renders the card as plain text instead of breaking the page.
 */
export function CuratedSections({ sections, locale, t, disabled = NONE_DISABLED }: { sections: HomeSection[]; locale: Locale; t: T; disabled?: DisabledModules }) {
  const ar = locale === "ar";
  const pick = (a?: string, e?: string) => (ar ? a || e : e || a) || "";
  return (
    <>
      {sections.map((section) => {
        const title = pick(section.title_ar, section.title_en);
        // a curated card that opens a switched-off module is not drawn (#953)
        const items = (section.items ?? []).filter((item) => pick(item.title_ar, item.title_en) && !isPathHidden(curatedHref(item.deep_link, locale), disabled));
        if (!items.length) return null;
        return (
          <section key={section.id || section.title_ar || title} className={styles.section} aria-label={title || t("offersTitle")}>
            {title ? <SectionHeader title={title} /> : null}
            <ul className={styles.cards}>
              {items.map((item) => {
                const label = pick(item.title_ar, item.title_en);
                const href = curatedHref(item.deep_link, locale);
                const image = allowedImageUrl(item.image_url);
                const body = (
                  <>
                    {image ? (
                      <span className={styles.cardMedia}>
                        <CatalogImage src={image} alt="" sizes="(min-width: 1024px) 300px, (min-width: 768px) 45vw, 78vw" className={styles.cardImage} />
                      </span>
                    ) : null}
                    <span className={styles.cardTitle}>{label}</span>
                  </>
                );
                return (
                  <li key={item.id || label}>
                    {href ? <Link href={href} className={styles.card}>{body}</Link> : <div className={styles.card}>{body}</div>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}

/** Real doctors from GET /care/doctors; the section is absent when there are none. `specialties` is the SpecialtyNames translator. `timezone` is the market zone the page resolved (formatNextSlot defaults to the launch zone when it is absent), so this section stays synchronous: the home-page tests render it with renderToStaticMarkup, which cannot suspend. */
export function DoctorsSection({ doctors, locale, t, specialties, timezone }: { doctors: DoctorRow[]; locale: Locale; t: T; specialties: (key: SpecialtySlug) => string; timezone?: string }) {
  const rows = doctors.flatMap((d) => { const name = doctorDisplayName(d, locale); return name ? [{ d, name }] : []; });
  if (!rows.length) return null;
  const number = new Intl.NumberFormat(locale);
  return (
    <section className={styles.section} aria-labelledby="home-doctors-title">
      <div className={styles.sectionHead}>
        <h2 id="home-doctors-title" className={styles.sectionTitle}>{t("doctorsTitle")}</h2>
        <NavLink href={`/${locale}/consultations/doctors`} className={styles.seeAll}>{t("seeAll")}</NavLink>
      </div>
      <SoftLinks className={styles.cards}>
        {rows.map(({ d, name }) => (
          <li key={d.id}>
            <DoctorCard
              name={name}
              href={`/${locale}/consultations/doctors/${encodeURIComponent(d.id)}`}
              grade={d.degree}
              specialty={specialtyLabel(specialties, d.specialty) ?? undefined}
              place={d.facility}
              rating={d.rating && d.reviews ? { value: d.rating, count: d.reviews } : undefined}
              locale={locale}
              nextSlot={formatNextSlot(d.nextSlot, locale, undefined, timezone) ?? undefined}
              price={d.price ? number.format(d.price) : undefined}
              currency={d.price ? t("currency") : undefined}
              bookLabel={t("bookNow")}
            />
          </li>
        ))}
      </SoftLinks>
    </section>
  );
}

/** The board's points card: the balance from GET /loyalty/account, opening the loyalty hub (`points` is formatted by the page; `label` and `value` come from the locale files). */
export function PointsCard({ locale, label, value }: { locale: Locale; label: string; value: string }) {
  return (
    <section className={styles.section} aria-label={label}>
      <Link href={`/${locale}/loyalty`} className={styles.rowLink}>
        <ListItem title={label} subtitle={value} leading={{ icon: "star", tone: "amber" }} />
      </Link>
    </section>
  );
}

/** The health reminder card (the app's ReminderCard): the next dose, or that today's doses are done; opens the reminders. */
export function ReminderCard({ locale, t, card }: { locale: Locale; t: T; card: ReminderCardData }) {
  const nf = new Intl.NumberFormat(locale);
  const title = card.kind === "next" ? (card.name ?? t("recordsMedications")) : t("reminderAllDone");
  const subtitle = card.kind === "next" ? card.detail : card.total > 0 ? t("reminderProgress", { taken: nf.format(card.taken), scheduled: nf.format(card.total) }) : undefined;
  return (
    <section className={styles.section} aria-label={t("healthReminder")}>
      <Link href={`/${locale}/health/medications?tab=all`} className={styles.rowLink}>
        <ListItem title={title} subtitle={subtitle} leading={{ icon: "clock-counter-clockwise", tone: TONE.rx }} />
      </Link>
    </section>
  );
}

/** "Your health records" (the app's DayRecords): rows drawn only from what the API returned today. */
export function RecordsCard({ locale, t, rows, disabled = NONE_DISABLED }: { locale: Locale; t: T; rows: RecordRow[]; disabled?: DisabledModules }) {
  const nf = new Intl.NumberFormat(locale);
  type Item = { key: string; href: string; icon: FillIconName; tone: ServiceTone; title: string; subtitle: string };
  const items = rows.flatMap((row): Item[] => {
    switch (row.key) {
      case "nutrition":
        return [{ key: row.key, href: "nutrition/daily-tracker", icon: "bowl-food", tone: TONE.food, title: t("recordsNutrition"), subtitle: [row.meals > 0 ? t("recordsMeals", { count: nf.format(row.meals) }) : "", row.waterMl > 0 ? t("recordsWater", { count: nf.format(row.waterMl) }) : ""].filter(Boolean).join(" · ") }];
      case "vitals":
        return [{ key: row.key, href: "health/vitals", icon: "heartbeat", tone: SERVICE_ICONS.health.tone, title: t("recordsVitals"), subtitle: t("recordsUpdated") }];
      case "mood":
        return [{ key: row.key, href: "mental-health/mood", icon: "brain", tone: "violet", title: t("recordsMood"), subtitle: row.loggedToday ? t("recordsMoodLogged") : t("recordsMoodNotLogged") }];
      case "maternity":
        return [{ key: row.key, href: "maternity", icon: "baby", tone: "pink", title: t("recordsMaternity"), subtitle: row.pregnant ? t("recordsPregnancy") : t("recordsCycle") }];
    }
  });
  const shown = visibleItems(items, (item) => `/${locale}/${item.href}`, disabled);
  if (shown.length === 0) return null;
  return (
    <section className={styles.section} aria-label={t("recordsTitle")}>
      <SectionHeader title={t("recordsTitle")} />
      <ul className={styles.rows}>
        {shown.map((item) => (
          <li key={item.key}>
            <Link href={`/${locale}/${item.href}`} className={styles.rowLink}>
              <ListItem title={item.title} subtitle={item.subtitle} leading={{ icon: item.icon, tone: item.tone }} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
