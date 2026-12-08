"use client";
import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components-next/ui-generated/components/Button";
import { SocialLoginButtons } from "./social-login-buttons";
import type { SocialButtons } from "@/lib/auth/social-config";
import { Icon } from "@/components-next/ui-generated/src/Icon";
import { authErrorKind } from "@/lib/auth/auth-errors";
import { safeNextPath } from "@/lib/auth/safe-next";
import { announceSignedIn } from "@/lib/auth/session-identity";
import { MIN_PASSWORD_LENGTH, passwordOutOfRule, registerProblem } from "@/lib/auth/password-rule";
import type { Locale } from "@/lib/i18n";
import styles from "./auth/auth.module.css";

const policyIds = {
  terms: process.env.NEXT_PUBLIC_TERMS_POLICY_ID || "terms",
  termsVersion: process.env.NEXT_PUBLIC_TERMS_POLICY_VERSION || "v1",
  privacy: process.env.NEXT_PUBLIC_PRIVACY_POLICY_ID || "privacy",
  privacyVersion: process.env.NEXT_PUBLIC_PRIVACY_POLICY_VERSION || "v1",
};

/** What a failed registration means to the person. A 5xx may come AFTER the account was created (the code could not be sent), so it never says "no account was created". */
export function registerErrorMessage(t: (key: string) => string, status: number, passwordRuleBroken = false, serverCode?: string): string {
  if (status === 400 && passwordRuleBroken) return t("errPassword");
  // The BFF's own 503: the server's policy configuration is incomplete. That is not the person's
  // connection and not a half-finished form, so it never wears the generic "incomplete" text.
  if (status === 503 && serverCode === "registration_policy_configuration_missing") return t("policyUnavailable");
  switch (authErrorKind(status)) {
    case "conflict": return t("alreadyRegistered");
    case "rateLimited": return t("rateLimited");
    case "server":
    case "unavailable": return t("incomplete");
    default: return t("invalid");
  }
}

export function RegisterForm({ locale, social = {} }: { locale: Locale; social?: SocialButtons }) {
  const t = useTranslations("Register");
  const router = useRouter();
  const [form, setForm] = useState({ name: "", identifier: "", password: "", confirm: "" });
  const [agreed, setAgreed] = useState(false);
  const [show, setShow] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [messageOk, setMessageOk] = useState(false); // progress/success text is not drawn as an error
  const [isGuest, setIsGuest] = useState(false);

  useEffect(() => {
    fetch("/api/auth/session", { credentials: "same-origin" })
      .then((r) => r.json().catch(() => null))
      .then((d) => { if (d?.authenticated && d?.user?.is_guest) setIsGuest(true); })
      .catch(() => null);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setMessageOk(false);
    const consents = [
      { policy_id: policyIds.terms, version: policyIds.termsVersion },
      { policy_id: policyIds.privacy, version: policyIds.privacyVersion },
    ];
    const problem = registerProblem(form, agreed);
    if (problem) { setMessage(t(problem)); return; }
    setBusy(true);
    try {
      // Guest with a phone identifier converts (zero-loss merge server-side)
      // instead of opening a second account that orphans guest history.
      const looksPhone = /^[+\d][\d\s-]{6,19}$/.test(form.identifier.trim());
      if (isGuest && looksPhone) {
        setMessageOk(true);
        setMessage(t("converting"));
        const response = await fetch("/api/auth/convert-guest", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ full_name: form.name.trim(), phone: form.identifier.trim(), password: form.password }),
        });
        if (!response.ok) {
          setMessageOk(false);
          setMessage(registerErrorMessage(t, response.status));
          return;
        }
        setMessageOk(true);
        setMessage(t("converted"));
        announceSignedIn(); // the guest account is now a patient: the cart follows
        router.push(`/${locale}`);
        return;
      }
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: form.name.trim(), identifier: form.identifier.trim(), password: form.password, locale, consents }),
      });
      if (!response.ok) {
        setMessageOk(false);
        const rejected: unknown = await response.json().catch(() => null);
        const body = rejected as { message?: unknown; code?: unknown } | null;
        const code = typeof body?.code === "string" ? body.code : typeof body?.message === "string" ? body.message : null;
        // The BFF surfaces the backend's own error codes now (W-12): name the password rule that broke.
        if (code === "password_compromised") { setMessage(t("errPasswordCompromised")); return; }
        if (code === "password_too_long") { setMessage(t("errPasswordLong")); return; }
        if (code === "password_too_short") { setMessage(t("errPassword")); return; }
        // The proxy answers 400 invalid_registration when the password is outside its length rule.
        // PACK C: merged with the mopup4-auth half — the server code is also passed through
        // to registerErrorMessage (its 4th parameter); MAX_PASSWORD_LENGTH is not used here
        // (the byte-based passwordOutOfRule from W-12 is the rule check).
        const passwordRule = body?.message === "invalid_registration" && passwordOutOfRule(form.password);
        setMessage(registerErrorMessage(t, response.status, passwordRule, code ?? undefined));
        return;
      }
      // The account exists even when the code could not be sent (issue 434): the code page then says so and offers resend.
      const result: unknown = await response.json().catch(() => null);
      const sent = !(result && typeof result === "object" && (result as { otp_sent?: unknown }).otp_sent === false);
      setMessageOk(true);
      setMessage(t("success"));
      // Carry a return destination through the code screen, like the sign-in form does.
      const next = safeNextPath(new URLSearchParams(window.location.search).get("next"));
      const otpQuery = [sent ? "" : "sent=0", next ? `next=${encodeURIComponent(next)}` : ""].filter(Boolean).join("&");
      router.push(`/${locale}/otp${otpQuery ? `?${otpQuery}` : ""}`);
    } catch {
      setMessageOk(false);
      setMessage(t("unavailable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className={styles.heading}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.subtitle}>{t("body")}</p>
      </div>
      <form className={styles.form} onSubmit={submit} aria-busy={busy}>
        <label className={styles.field}>
          <span className={styles.label}>{t("name")}</span>
          <span className={styles.control}><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" /></span>
        </label>
        <label className={styles.field}>
          <span className={styles.label}>{t("identifier")}</span>
          <span className={styles.control}><input required dir="ltr" value={form.identifier} onChange={(e) => setForm({ ...form, identifier: e.target.value })} autoComplete="username" /></span>
          <span className={styles.hint}>{t("hintIdentifier")}</span>
        </label>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="register-password">{t("password")}</label>
          <span className={styles.control}>
            <input id="register-password" required minLength={MIN_PASSWORD_LENGTH} type={show ? "text" : "password"} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />
            <button type="button" className={styles.eye} onClick={() => setShow((v) => !v)} aria-label={show ? t("hidePassword") : t("showPassword")}>
              <Icon name={show ? "eye-slash" : "eye"} size={20} tone="currentColor" />
            </button>
          </span>
          <span className={styles.hint}>{t("hintPassword")}</span>
        </div>
        <label className={styles.field}>
          <span className={styles.label}>{t("confirm")}</span>
          <span className={styles.control}><input required type={show ? "text" : "password"} value={form.confirm} aria-invalid={form.confirm.length > 0 && form.confirm !== form.password || undefined} onChange={(e) => setForm({ ...form, confirm: e.target.value })} autoComplete="new-password" /></span>
          {form.confirm.length > 0 && form.confirm !== form.password ? <span className={styles.error} role="alert">{t("errMismatch")}</span> : null}
        </label>
        <label className={styles.consent}>
          <input type="checkbox" className={styles.checkbox} checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>
            {t.rich("agree", {
              terms: (chunks) => <Link href={`/${locale}/terms`}>{chunks}</Link>,
              privacy: (chunks) => <Link href={`/${locale}/privacy`}>{chunks}</Link>,
            })}
          </span>
        </label>
        {message ? <p className={messageOk ? styles.note : styles.error} role={messageOk ? "status" : "alert"}>{message}</p> : null}
        {isGuest ? <p className={styles.note} role="note">{t("guestNote")}</p> : null}
        <div className={styles.actions}>
          <Button type="submit" variant="primary" size="lg" fullWidth label={busy ? t("busy") : t("submit")} loading={busy} />
          <SocialLoginButtons locale={locale} social={social} variant="register" />
          <p className={styles.foot}><Link className={styles.link} href={`/${locale}/login`}>{t("login")}</Link></p>
        </div>
      </form>
    </>
  );
}
