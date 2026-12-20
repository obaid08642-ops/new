"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { RefundPolicyTick } from "@/components-next/refund-policy/refund-policy-tick";
import { noteRefundPolicyChanged, withRefundPolicy } from "@/lib/refund-policy";
import { Button } from "@/components-next/ui-generated/components/Button";
import consult from "@/components-next/consult/consult.module.css";
import rx from "@/components-next/pharmacy/rx.module.css";
import styles from "@/components-next/diagnostics/diag.module.css";
import { diagnosticOrderNextHref } from "@/lib/diagnostics-links";
import { isTrustedCheckoutUrl } from "@/lib/api/pharmacy-payment";

/** The checkout of the tests order (canvas/CheckoutV2): the day and time, the payment method, the address for a home sample, then the order and, for a card, the payment. The flow is unchanged; this is its markup and texts. */
export function DiagnosticsCheckoutForm({
  locale,
  items,
  labId,
  initialLocation,
}: {
  locale: string;
  items: string[];
  labId: string;
  initialLocation: "home" | "facility";
}) {
  // The ordered tests leave both carts: the server's cart and the website cart in localStorage (diagnostics-cart-client.tsx).
  async function clearCart() {
    await fetch("/api/diagnostics/cart", { method: "DELETE" }).catch(() => null);
    try { localStorage.removeItem("nabd-diagnostics-cart"); } catch { /* storage unavailable */ }
  }

  const t = useTranslations("DiagWeb");
  const router = useRouter();
  const days = useMemo(() => {
    const out: Array<{ iso: string; weekday: string; date: string }> = [];
    // Gregorian by default; Hijri automatically when the device uses it.
    let calendar = "gregory";
    try {
      const deviceCal = Intl.DateTimeFormat().resolvedOptions().calendar || "";
      if (/islamic|hijri/i.test(deviceCal)) calendar = "islamic-umalqura";
    } catch {}
    const tag = `${locale}-u-ca-${calendar}`;
    const now = new Date();
    for (let i = 0; i < 7; i++) {
      const d = new Date(now);
      d.setDate(now.getDate() + i);
      out.push({
        iso: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
        weekday: new Intl.DateTimeFormat(tag, { weekday: "short" }).format(d),
        date: new Intl.DateTimeFormat(tag, { day: "numeric", month: "short" }).format(d),
      });
    }
    return out;
  }, [locale]);
  const slotLabel = (iso: string) => new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(iso));
  const [day, setDay] = useState(days[0]?.iso || "");
  // The chosen slot's ISO start, from the provider's real availability (never a fixed list).
  const [time, setTime] = useState<string | null>(null);
  const [slotState, setSlotState] = useState<{ status: "loading" | "ready" | "error"; slots: string[] }>({ status: "loading", slots: [] });
  const [slotReload, setSlotReload] = useState(0);
  // One order can mix lab and radiology lines against the same provider account: its real times are the
  // intersection of both services' free slots for the day.
  const kindsKey = useMemo(
    () => Array.from(new Set(items.map((id) => (id.startsWith("rad_") ? "radiology" : "lab")))).join(","),
    [items],
  );
  useEffect(() => {
    let cancelled = false;
    setSlotState({ status: "loading", slots: [] });
    setTime(null);
    (async () => {
      try {
        const lists = await Promise.all(kindsKey.split(",").map(async (kind) => {
          const res = await fetch(`/api/diagnostics/slots?provider=${encodeURIComponent(labId)}&kind=${kind}&date=${day}`);
          if (!res.ok) throw new Error("slots_failed");
          const data = (await res.json()) as { slots?: Array<{ start: string; available: boolean }> };
          return (data.slots ?? []).filter((s) => s.available).map((s) => s.start);
        }));
        if (cancelled) return;
        const [first, ...rest] = lists;
        const common = (first ?? []).filter((start) => rest.every((list) => list.includes(start))).sort();
        setSlotState({ status: "ready", slots: common });
      } catch {
        if (!cancelled) setSlotState({ status: "error", slots: [] });
      }
    })();
    return () => { cancelled = true; };
  }, [day, kindsKey, labId, slotReload]);
  const [method, setMethod] = useState<"cash" | "card" | "insurance">(initialLocation === "home" ? "card" : "cash");
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // the refund policy is shown before the order is made and agreed here (the backend refuses an order without it)
  const [refundAgreed, setRefundAgreed] = useState(false);

  const allowedMethods = initialLocation === "home" ? ["card", "insurance"] : ["cash", "card", "insurance"];

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!time) {
      setError(t("errPickTime"));
      return;
    }
    if (initialLocation === "home" && !address.trim()) {
      setError(t("errAddress"));
      return;
    }
    const scheduled = new Date(time);
    if (Number.isNaN(scheduled.getTime()) || scheduled.getTime() < Date.now()) {
      setError(t("errPast"));
      return;
    }
    setSaving(true);
    // a mixed lab + radiology order has no single policy hash (each service has its own): the hash is only echoed when the order is of one service
    const policyService = items.every((id) => id.startsWith("rad_")) ? "radiology" : items.some((id) => id.startsWith("rad_")) ? undefined : "lab";
    try {
      // F74: create ONE parent diagnostics order containing lab+radiology lines.
      const res = await fetch("/api/diagnostics/orders", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `web-diag-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        },
        body: JSON.stringify(withRefundPolicy({
          lines: items.map((service_id) => ({
            kind: service_id.startsWith("rad_") ? "radiology" : "lab",
            service_id: service_id.replace(/^(rad_|lab_)/, ""),
            provider_account_id: labId,
          })),
          scheduled_at: scheduled.toISOString(),
          location_type: initialLocation,
          payment_method: method,
        }, policyService)),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (policyService && noteRefundPolicyChanged(policyService, res.status, data)) return; // the policy card shows the new text and asks for the tick again
        setError((data as { message?: string })?.message || t("errOrder"));
        return;
      }
      const order = (data as { data?: { id?: string }; id?: string })?.data ?? data;
      const orderId = (order as { id?: string })?.id;
      if (!orderId) {
        setError(t("errOrder"));
        return;
      }

      // Pay once for the total (card payments only; cash/insurance are handled at the lab)
      if (method === "card") {
        const payRes = await fetch("/api/payments/intent/diagnostics", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": `web-diag-pay-${orderId}`,
          },
          body: JSON.stringify({ order_id: orderId, method: "card" }),
        });
        const payData = await payRes.json().catch(() => null);
        if (!payRes.ok) {
          setError(/payment_gateway_not_configured|payment_return_url_not_configured|payment_gateway_unavailable/i.test(String((payData as { message?: unknown } | null)?.message ?? "")) ? t("errPayDown") : t("errPay"));
          return;
        }
        const checkoutUrl = (payData as { checkout_url?: string })?.checkout_url;
        if (isTrustedCheckoutUrl(checkoutUrl)) {
          // Only an https address is followed (same rule as the pharmacy and lab pay screens); anything else falls through to the order page.
          // The order exists now, so its tests leave the cart before the page goes to the payment provider.
          await clearCart();
          window.location.href = checkoutUrl;
          return;
        }
      }

      // Cash and insurance orders: the cart is cleared now.
      await clearCart();
      router.push(diagnosticOrderNextHref(locale, order));
      router.refresh();
    } catch {
      setError(t("errOrder"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className={consult.stack} noValidate>
      <section className={rx.card} aria-labelledby="co-when">
        <h2 id="co-when" className={consult.sectionTitle}>{t("checkoutWhen")}</h2>
        <div className={consult.days} role="group" aria-label={t("checkoutDay")}>
          {days.map((d) => (
            <button key={d.iso} type="button" className={`${consult.choice} ${consult.day}`} aria-pressed={day === d.iso} onClick={() => setDay(d.iso)}>
              <span className={consult.dayMeta}>{d.weekday}</span>
              <span className={consult.dayNum}>{d.date}</span>
            </button>
          ))}
        </div>
        <div className={consult.slots} role="group" aria-label={t("checkoutTime")}>
          {slotState.status === "loading" ? <p className={styles.flowNote}>{t("loading")}</p> : null}
          {slotState.status === "error" ? (
            <p className={styles.flowNote}>
              {t("connectionFailed")}{" "}
              <button type="button" className={rx.textLink} onClick={() => setSlotReload((n) => n + 1)}>{t("retry")}</button>
            </p>
          ) : null}
          {slotState.status === "ready" && slotState.slots.length === 0 ? <p className={styles.flowNote}>{t("noTimesDay")}</p> : null}
          {slotState.slots.map((slot) => (
            <button key={slot} type="button" className={consult.choice} aria-pressed={time === slot} onClick={() => setTime(slot)}>
              <bdi>{slotLabel(slot)}</bdi>
            </button>
          ))}
        </div>
      </section>

      <section className={rx.card} aria-labelledby="co-pay">
        <h2 id="co-pay" className={consult.sectionTitle}>{t("checkoutPay")}</h2>
        <div className={consult.choices} role="group" aria-label={t("checkoutPay")}>
          {allowedMethods.map((m) => (
            <button key={m} type="button" className={consult.choice} aria-pressed={method === m} onClick={() => setMethod(m as "cash" | "card" | "insurance")}>
              {m === "cash" ? t("payCash") : m === "card" ? t("payCard") : t("payInsurance")}
            </button>
          ))}
        </div>
        {method === "card" ? <p className={styles.flowNote}>{t("payCardNote")}</p> : null}
        {method === "insurance" ? (
          <p className={styles.flowNote}>
            {t("insuranceHint")}{" "}
            <Link className={rx.textLink} href={`/${locale}/orders`}>{t("insuranceHintLink")}</Link>
          </p>
        ) : null}
      </section>

      {initialLocation === "home" ? (
        <section className={rx.card} aria-labelledby="co-address">
          <h2 id="co-address" className={consult.sectionTitle}>{t("addressTitle")}</h2>
          <label className={consult.field}>
            <span className="sr-only">{t("addressTitle")}</span>
            <textarea className={consult.control} value={address} onChange={(e) => setAddress(e.target.value)} maxLength={1000} rows={3} required />
          </label>
        </section>
      ) : null}

      {error ? <p className={consult.error} role="alert">{error}</p> : null}
      <RefundPolicyTick locale={locale} service={items.length > 0 && items.every((id) => id.startsWith("rad_")) ? "radiology" : "lab"} checked={refundAgreed} onChange={setRefundAgreed} />
      <Button type="submit" label={saving ? t("checkoutSaving") : t("checkoutConfirm")} size="lg" fullWidth loading={saving} disabled={saving || !refundAgreed} />
    </form>
  );
}
