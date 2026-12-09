import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LandingPage, LandingSection } from "@/components-next/landing/landing-kit";
import type { Locale } from "@/lib/i18n";
import styles from "./landing.module.css";
import rx from "@/components-next/pharmacy/rx.module.css";

/**
 * The trust & transparency pages (SEO Phase 4 / G-7): About, Contact, Data sources, Methodology and
 * Editorial policy. One frame for all five, the same shape as the other public landings: the page title,
 * a one-line intro, titled sections read from the page's own message group, an optional named list
 * (the data sources), any page-specific actions (the contact routes), and the trust navigation that
 * links the five pages and the legal documents to each other. All of it is server markup from
 * `messages/*.json` (`PublicLanding` groups), so the pages stay static and every word is translated.
 *
 * Copy rule for these pages: a statement appears only when the platform's own published texts or
 * code evidence it (the terms of use, the privacy policy, the catalogue governance and the official
 * source files). The operator is named exactly as the terms name it; registration values are not
 * stated here because they are not published in the repo (owner action, SEO spec Phase 4).
 */

export type TrustGroup = "about" | "contact" | "dataSources" | "methodology" | "editorial";

const TRUST_LINKS: Array<{ path: string; group: TrustGroup }> = [
  { path: "/about", group: "about" },
  { path: "/contact", group: "contact" },
  { path: "/data-sources", group: "dataSources" },
  { path: "/methodology", group: "methodology" },
  { path: "/editorial-policy", group: "editorial" },
];

export async function TrustPage({ locale, group, children }: { locale: Locale; group: TrustGroup; children?: React.ReactNode }) {
  const t = await getTranslations({ locale, namespace: "PublicLanding" });

  const sections: Array<{ title: string; body: string }> = [];
  for (let i = 1; t.has(`${group}.s${i}Title`); i += 1) {
    sections.push({ title: t(`${group}.s${i}Title`), body: t(`${group}.s${i}Body`) });
  }
  const items: Array<{ name: string; body: string }> = [];
  for (let i = 1; t.has(`${group}.item${i}Name`); i += 1) {
    items.push({ name: t(`${group}.item${i}Name`), body: t(`${group}.item${i}Body`) });
  }
  const legalLinks: Array<{ path: string; label: string }> = [
    { path: "/terms", label: t("legal.terms") },
    { path: "/privacy", label: t("legal.privacy") },
    { path: "/refund-policy", label: t("legal.refund") },
  ];

  return (
    <LandingPage locale={locale} title={t(`${group}.title`)} intro={t(`${group}.intro`)}>
      {sections.map((section, i) => (
        <LandingSection key={section.title} id={`${group}-s${i + 1}`} title={section.title}>
          <p className={styles.legalText}>{section.body}</p>
        </LandingSection>
      ))}
      {items.length > 0 ? (
        <LandingSection id={`${group}-items`} title={t(`${group}.itemsTitle`)}>
          <ul className={styles.faq}>
            {items.map((item) => (
              <li key={item.name} className={`${rx.card} ${styles.legal}`}>
                <h3 className={styles.cardTitle}>{item.name}</h3>
                <p className={styles.legalText}>{item.body}</p>
              </li>
            ))}
          </ul>
        </LandingSection>
      ) : null}
      {children}
      <LandingSection id="trust-more" title={t("trust.moreTitle")}>
        <ul className={styles.legalBullets}>
          {TRUST_LINKS.filter((link) => link.group !== group).map((link) => (
            <li key={link.path}>
              <Link href={`/${locale}${link.path}`}>{t(`${link.group}.title`)}</Link>
            </li>
          ))}
          {legalLinks.map((link) => (
            <li key={link.path}>
              <Link href={`/${locale}${link.path}`}>{link.label}</Link>
            </li>
          ))}
        </ul>
      </LandingSection>
    </LandingPage>
  );
}
