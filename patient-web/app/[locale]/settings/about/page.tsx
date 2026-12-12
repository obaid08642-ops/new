import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { callPatientApi } from "@/lib/api/upstream";
import { extractRecord } from "@/lib/api/profile";
import { readCancellationPolicy } from "@/lib/consult/cancellation-policy";
import { policyLines } from "@/components-next/consult/policy-lines";
import { isLocale } from "@/lib/i18n";
import { readLegalPolicy } from "@/lib/api/legal-policy";
import { readLegalMarketChoice } from "@/lib/legal/legal-market";
import { INLINE_POLICIES, PAGE_POLICIES, parsePolicyList } from "@/lib/legal/policy-list";
import { parseLegal } from "@/lib/legal/parse-legal";
import { ConsultPage } from "@/components-next/consult/consult-page";
import { BulletList, Hero, SectionCard } from "@/components-next/consult/consult-parts";
import { Group, NavRows } from "@/components-next/settings/settings-kit";
import { Icon } from "@/components-next/ui-generated/src/Icon";
import { SERVICE_ICONS } from "@/components-next/ui-generated/icons/fill";
import styles from "@/components-next/settings/settings.module.css";
import rx from "@/components-next/pharmacy/rx.module.css";
import forms from "@/components-next/consult/consult.module.css";

type Props = { params: Promise<{ locale: string }> };

const count = (record: Record<string, unknown> | null, key: string): number | undefined => {
  const value = record?.[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
};

/**
 * `/settings/about` (merge map section 3): what the app is, the links to the legal pages (the public `/terms` and `/privacy`
 * stay as they are) and the cancellation and refund rules, written from the numbers the server publishes in
 * GET /system-config/public (decision 26). A number the server does not send is not written, and nothing here states hours
 * or days of its own.
 */
export default async function SettingsAboutPage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("SettingsWeb");
  const c = await getTranslations("ConsultWeb");
  const legal = await getTranslations("LegalLinks");
  const response = await callPatientApi("/system-config/public");
  const config = response.ok ? extractRecord(await response.json().catch(() => null)) : null;
  const cancel = extractRecord({ data: config?.cancellation_policy ?? null });
  const returns = extractRecord({ data: config?.returns_policy ?? null });
  const fullHours = count(cancel, "full_hours");
  const refundMin = count(returns, "wallet_refund_days_min");
  const refundMax = count(returns, "wallet_refund_days_max");
  const unusedDays = count(returns, "unused_days");
  const rules: string[] = [];
  // issue 781: the same three tiers the booking and cancellation pages show, from the server's numbers (full refund, the
  // half tier with its percent, then none); the old "late fee" line is gone because the server applies the half tier instead
  // The published documents (GET /legal/policies, public): the four with a page of their own show their version, any other
  // document opens in place. A failed list leaves the four links as they were.
  const listResponse = await callPatientApi("/legal/policies", { cache: "no-store" }).catch(() => null);
  const documents = listResponse?.ok ? parsePolicyList(await listResponse.json().catch(() => null), locale) : [];
  const versionOf = (key: string) => documents.find((item) => item.key === key)?.version ?? undefined;
  const versionSub = (key: string) => { const v = versionOf(key); return v ? t("aboutVersion", { version: v }) : undefined; };
  const market = await readLegalMarketChoice();
  const extras = await Promise.all(
    [
      ...INLINE_POLICIES.map((key) => documents.find((item) => item.key === key) ?? { key, title: key === "refund_policy" ? legal("refundPolicy") : legal("telehealthConsent"), version: null }),
      ...documents.filter((item) => !(PAGE_POLICIES as readonly string[]).includes(item.key)),
    ].map(async (item) => {
      const text = await readLegalPolicy(item.key, locale, market).catch(() => null);
      return { ...item, blocks: text?.content ? parseLegal(text.content) : null };
    }),
  );
  const textLang = locale === "ar" ? "ar" : "en";
  const policy = readCancellationPolicy(config);
  if (policy) rules.push(...policyLines(c, policy));
  else if (fullHours !== undefined) rules.push(t("ruleCancelFull", { hours: fullHours }));
  if (refundMin !== undefined && refundMax !== undefined) rules.push(t("ruleRefundDays", { min: refundMin, max: refundMax }));
  if (unusedDays !== undefined) rules.push(t("ruleReturnDays", { days: unusedDays }));

  return (
    <ConsultPage locale={locale} title={t("aboutTitle")} backHref={`/${locale}/settings`}>
      <Hero icon="heartbeat" tone={SERVICE_ICONS.health.tone} title={t("aboutName")} sub={t("aboutLead")} />
      <Group id="legal" title={t("aboutLegal")}>
        <NavRows
          locale={locale}
          label={t("aboutLegal")}
          rows={[
            { href: `/${locale}/terms`, icon: "file-text", tone: "violet", title: t("aboutTerms"), sub: versionSub("patient_terms") },
            { href: `/${locale}/privacy`, icon: "shield-check", tone: "violet", title: t("aboutPrivacy"), sub: versionSub("privacy_policy") },
          ]}
        />
      </Group>
      {extras.length > 0 ? (
        <Group id="documents" title={t("aboutDocuments")}>
          <div className={rx.card}>
            {extras.map((doc) => (
              <details key={doc.key} id={doc.key} className={styles.faq} data-testid={`about-doc-${doc.key}`}>
                <summary><span>{doc.title}{doc.version ? <> · <bdi>{t("aboutVersion", { version: doc.version })}</bdi></> : null}</span><Icon name="caret-down" size={16} tone="secondary" /></summary>
                {doc.blocks ? (
                  <div lang={textLang} dir={textLang === "ar" ? "rtl" : "ltr"}>
                    {doc.blocks.map((block, index) => block.kind === "heading" ? <h3 key={index}>{block.text}</h3> : <p key={index} className={styles.faqAnswer}>{block.kind === "bullet" ? `• ${block.text}` : block.text}</p>)}
                  </div>
                ) : <p className={styles.faqAnswer}>{t("aboutDocumentFailed")}</p>}
              </details>
            ))}
          </div>
        </Group>
      ) : null}
      <SectionCard id="rules" title={t("aboutRules")}>
        {rules.length > 0 ? <BulletList items={rules} label={t("aboutRules")} /> : <p className={`${forms.body} ${forms.muted}`}>{t("aboutRulesUnavailable")}</p>}
      </SectionCard>
    </ConsultPage>
  );
}
