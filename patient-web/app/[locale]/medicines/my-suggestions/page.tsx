import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { requirePatientAccess } from "@/lib/auth/session";
import { isLocale } from "@/lib/i18n";
import { MySuggestions } from "@/components-next/pharmacy/my-suggestions";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale, namespace: "MySuggestions" });
  return { title: t("title") };
}

/** Q59: the patient's own medicine suggestions — propose a missing medicine, track the review, answer a clarification request. */
export default async function MySuggestionsPage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  await requirePatientAccess(locale);
  return <MySuggestions locale={locale} />;
}
