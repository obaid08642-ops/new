import { readSessionHintFromDocument } from "@/lib/auth/session-hint";
import type { Locale } from "@/lib/i18n";

/**
 * audit6 W-15: the language the patient picks on the web must also reach the server, the F-09 fix
 * for the website. Both choosers (the header selector and the settings radio list) only navigated,
 * so `users.preferred_lang` stayed at the registration language and notifications/e-mails kept
 * rendering in it. Choosing a language now also PATCHes the display profile (PATCH /users/me —
 * UpdateDisplayDto.locale → users.preferred_lang; the health-profile route /users/me/profile has
 * no locale field and would silently strip it).
 *
 * Fire-and-forget, exactly like the app's setLang sync: only with a signed-in session (the session
 * hint is the web's own proof), never blocking or failing the navigation — a failed write just
 * leaves the server where it was, and the next choice tries again.
 */
export function syncProfileLocale(locale: Locale): void {
  try {
    if (readSessionHintFromDocument()?.kind !== "user") return;
    void fetch("/api/patient/users/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ locale }),
      credentials: "same-origin",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* the sync never breaks the language switch itself */
  }
}
