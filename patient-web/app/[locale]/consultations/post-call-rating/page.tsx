import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { requirePatientAccess } from "@/lib/auth/session";
import { callPatientApi } from "@/lib/api/upstream";
import { isLocale } from "@/lib/i18n";
import { PostCallRatingForm } from "@/components-next/post-call-rating-form";
import { ConsultPage } from "@/components-next/consult/consult-page";
import { ConsultState } from "@/components-next/consult/consult-state";
import { Hero } from "@/components-next/consult/consult-parts";

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ appointmentId?: string }> };

/** Rate a finished consultation: five stars and an optional comment, sent with the appointment it is about. */
export default async function PostCallRatingPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const token = await requirePatientAccess(locale);
  const { appointmentId = "" } = await searchParams;
  const t = await getTranslations("PostCallRating");
  const c = await getTranslations("ConsultWeb");
  const rs = await getTranslations("RouteState");
  // The form used to render for ANY appointmentId — including none and other people's
  // (audit6 W-36): the appointment must exist for this patient before the form is offered.
  // Whether it is in a rateable state stays the backend's call at submit time.
  const appointment = appointmentId
    ? await callPatientApi(`/care/appointments/${encodeURIComponent(appointmentId)}`, { cache: "no-store" }, token).catch(() => null)
    : null;
  if (!appointment?.ok) {
    return (
      <ConsultPage locale={locale} title={t("title")} backHref={`/${locale}/appointments`}>
        <Hero icon="star" tone="amber" title={t("title")} sub={t("subtitle")} />
        <ConsultState kind="error" title={t("error")} retryLabel={rs("retry")} />
      </ConsultPage>
    );
  }
  return (
    <ConsultPage locale={locale} title={t("title")} backHref={appointmentId ? `/${locale}/appointments/${encodeURIComponent(appointmentId)}` : `/${locale}/appointments`}>
      <Hero icon="star" tone="amber" title={t("title")} sub={t("subtitle")} />
      <PostCallRatingForm
        locale={locale}
        appointmentId={appointmentId}
        labels={{ rating: c("ratingGroup"), star: c("ratingStar"), comment: t("comment"), commentPh: t("commentPh"), submit: t("submit"), submitting: t("submitting"), thanks: t("thanks"), error: t("error"), tagsTitle: t("tagsTitle"), tags: { excellent: t("tags.excellent"), fast: t("tags.fast"), professional: t("tags.professional"), clean: t("tags.clean"), helpful: t("tags.helpful"), recommend: t("tags.recommend") } }}
      />
    </ConsultPage>
  );
}
