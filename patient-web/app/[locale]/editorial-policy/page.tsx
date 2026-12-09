import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { TrustPage } from "@/components-next/landing/trust-page";
import { isLocale } from "@/lib/i18n";
import { hubMetadata } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "HubSeo" });
  return hubMetadata(locale, "/editorial-policy", t("editorial-policy.title"), t("editorial-policy.description"));
}

/** Editorial & corrections policy (SEO Phase 4 / G-7): who writes the health content, how it is reviewed, how errors are corrected. */
export default async function EditorialPolicyPage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  return <TrustPage locale={locale} group="editorial" />;
}
