import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { getOptionalPatientAccessToken } from "@/lib/auth/session";
import { signInHref } from "@/lib/services/guest";
import { GuestAction } from "@/components-next/guest/guest-service";
import { isLocale } from "@/lib/i18n";
import { callPatientApi } from "@/lib/api/upstream";
import { parseUrgentHelp } from "@/lib/api/urgent-help";
import { ConsultPage } from "@/components-next/consult/consult-page";
import { ConsultState } from "@/components-next/consult/consult-state";
import { ActionLinks, Hero, Notice } from "@/components-next/consult/consult-parts";
import { SERVICE_ICONS } from "@/components-next/ui-generated/icons/fill";
import { ShareLocation } from "@/components-next/emergency/share-location";
import { CallLink } from "@/components-next/emergency/call-link";
import { getMarketConfig } from "@/lib/market/market-config";

type Props = { params: Promise<{ locale: string }> };
const URGENT = SERVICE_ICONS.emergency;

/**
 * The one urgent-help screen (owner decision 14, 2026-10-10; same content as the app's /emergency): a calm page with a `tel:`
 * button whose number is the one the admin set (GET /mental-health/urgent-help, public, key `mental_health_urgent_help`).
 * No number is written in the code: without one there is no button and the page says so. "Send my location to my family"
 * (decision 14) shares the position with the patient's own emergency contacts. No ambulance, no dispatch, no crisis handling.
 * The old /emergency/sos, /sos-active and /tracking routes redirect here.
 * Issue 1550: the number never sits behind the sign-in. A guest gets the same call button (the read is public and carries no
 * credential); only sending the location, which goes to the patient's own contacts, asks for the sign-in and comes back here.
 */
export default async function EmergencyPage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const signedIn = Boolean(await getOptionalPatientAccessToken());
  const t = await getTranslations("Emergency");
  const g = await getTranslations("GuestServices");
  const rs = await getTranslations("RouteState");

  // A network error is the same in-page error as a bad status (the call, not the page, failed); the share action stays.
  const response = await callPatientApi("/mental-health/urgent-help").catch(() => null);
  const help = response?.ok ? parseUrgentHelp(await response.json().catch(() => null)) : null;
  const failed = !response?.ok;
  const emergencyNumber = (await getMarketConfig()).emergency_numbers.ambulance;

  return (
    <ConsultPage locale={locale} title={t("title")} backHref={signedIn ? `/${locale}/dashboard` : `/${locale}`}>
      <CallLink dial={emergencyNumber} label={t("callEmergency", { number: emergencyNumber })} />
      <Hero icon={URGENT.icon} tone={URGENT.tone} title={t("title")} sub={t("intro")} />
      {failed ? (
        <ConsultState kind="error" title={t("loadError")} retryLabel={rs("retry")} />
      ) : help ? (
        <ActionLinks actions={[{ href: `tel:${help.dial}`, label: t("call", { number: `⁦${help.phone}⁩` }), variant: "outline", external: true }]} />
      ) : (
        <Notice warn>{t("unavailable")}</Notice>
      )}
      {signedIn ? (
        <ShareLocation />
      ) : (
        <GuestAction id="emergency-sign-in" title={t("share")} body={g("emergency.shareBody")} label={g("emergency.shareAction")} href={signInHref(locale, `/${locale}/emergency`)} />
      )}
      <Notice>{t("note")}</Notice>
    </ConsultPage>
  );
}
