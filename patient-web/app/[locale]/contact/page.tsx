import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { TrustPage } from "@/components-next/landing/trust-page";
import { ActionLinks } from "@/components-next/consult/consult-parts";
import { isLocale } from "@/lib/i18n";
import { hubMetadata } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "HubSeo" });
  return hubMetadata(locale, "/contact", t("contact.title"), t("contact.description"));
}

/**
 * Contact (SEO Phase 4 / G-7): the routes that exist in the product — the support section, the help
 * centre and the privacy settings. No email address or phone number is published here: none is
 * published as a public contact anywhere in the platform's own surfaces (the terms name the support
 * section as the contact route), and an invented one would be a fabrication.
 */
export default async function ContactPage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("PublicLanding");

  return (
    <TrustPage locale={locale} group="contact">
      <ActionLinks
        actions={[
          { href: `/${locale}/support`, label: t("contact.supportAction") },
          { href: `/${locale}/settings/help`, label: t("contact.helpAction"), variant: "outline" },
          { href: `/${locale}/settings/privacy`, label: t("contact.privacyAction"), variant: "outline" },
        ]}
      />
    </TrustPage>
  );
}
