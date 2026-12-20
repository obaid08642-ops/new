import { notFound, redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { callPatientApi } from "@/lib/api/upstream";
import { requirePatientAccess } from "@/lib/auth/session";
import { isLocale } from "@/lib/i18n";
import { ConsultPage } from "@/components-next/consult/consult-page";
import { SupportTicketThread } from "@/components-next/support-ticket-thread";
import { parseTicketThread } from "@/lib/support/ticket-thread";

type Props = { params: Promise<{ locale: string; id: string }> };

/** audit5 F-08: one support request's own thread (GET /support/requests/:id) with its reply box — a ticket tap no longer lands in the generic chat. */
export default async function Page({ params }: Props) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("SupportTicket");
  const token = await requirePatientAccess(locale);
  const res = await callPatientApi(`/support/requests/${encodeURIComponent(id)}`, {}, token);
  if (res.status === 401) redirect(`/${locale}/login`);
  if (res.status === 403 || res.status === 404) notFound();
  if (!res.ok) notFound();
  const ticket = parseTicketThread(await res.json().catch(() => null));
  if (!ticket) notFound();

  return (
    <ConsultPage locale={locale} title={ticket.subject || t("title")} backHref={`/${locale}/support/ticket`}>
      <SupportTicketThread ticketId={id} initial={ticket.messages} />
    </ConsultPage>
  );
}
