"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { RefundPolicyTick } from "@/components-next/refund-policy/refund-policy-tick";
import { CoreShell } from "@/components-next/core/core-shell";
import { StickyFooter } from "@/components-next/ui-generated/shells";
import { Button } from "@/components-next/ui-generated/components/Button";
import { Segmented, StatusChip } from "@/components-next/ui-generated/components/Controls";
import { EmptyState, Skeleton } from "@/components-next/ui-generated/components/Feedback";
import { FIcon } from "@/components-next/ui-generated/components/FIcon";
import { AddressCard } from "@/components-next/pharmacy/address-card";
import { PHARMACY_TONE } from "@/components-next/pharmacy/tones";
import { RxConsultLink } from "@/components-next/pharmacy/rx-consult-link";
import { useDeliveryAddress } from "@/components-next/pharmacy/use-delivery-address";
import { OFFER_TONES } from "@/components-next/pharmacy-offers/tones";
import { useCart } from "@/lib/context/CartContext";
import { formatNumber } from "@/lib/format-price";
import type { Locale } from "@/lib/i18n";
import { createBroadcastAttempt, type BroadcastRequest } from "@/lib/pharmacy/broadcast";
import { extractFamilyMembers, type FamilyMember } from "@/lib/api/family";
import { sendCartRequest, type SendFailure } from "@/lib/pharmacy/send-cart";
import { parseInsurancePolicy, type InsurancePolicyView } from "@/lib/pharmacy/checkout-support";
import { RxMedicineList } from "@/components-next/pharmacy/rx-medicines";
import rx from "@/components-next/pharmacy/rx.module.css";
import ov from "@/components-next/pharmacy-offers/offers.module.css";
import styles from "./checkout.module.css";
import { FILL_STOREFRONT } from "@/components-next/ui-generated/icons/glyphs/storefront";

type Fulfillment = "delivery" | "pickup";
type PaymentMode = "cash" | "insurance";
type PolicyState = { status: "idle" } | { status: "loading" } | { status: "ok"; policy: InsurancePolicyView } | { status: "none" } | { status: "error" };
type Failure = SendFailure;

/**
 * Step one of the pharmacy flow (canvas/CheckoutV2 layout): the cart of this browser becomes a request to the nearby
 * pharmacies (POST /patient/pharmacy/orders, then /submit, the two calls the mobile app makes). There is no price here:
 * the delivery fee and the final price come from the offer the patient chooses, so nothing is added up on this screen.
 * Sending is single-flight (a ref plus the disabled button) and keeps one idempotency key until the server has answered,
 * so a retry after a dropped connection cannot create a second order.
 *
 * Owner decision 39 (issues 1031, 1043), the app's flow: a cart with prescription medicines goes through rx-order first,
 * where the patient picks the prescription; the checkout then opens on that prescription (`prescription`, read by the
 * page from `?prescriptionId=`) and sends its medicines with the cart's lines and `prescription_id`. Without a picked
 * prescription such a cart cannot be sent: the screen points to rx-order, and no "active" prescription is guessed.
 *
 * Decision 30 (needs-review journeys 9, issue 1018): insurance or self-pay is chosen here, before the request goes out, and
 * the order carries it (`payment_mode`, `payment_method`); the offers page selects with it and never asks again. Insurance
 * needs the saved policy and a prescription on the order (the server refuses an insurance order without one), so it is
 * offered with a picked prescription only.
 */
export type CheckoutPrescription = { id: string; names: string[] };

export function CheckoutScreen({ locale, prescription = null }: { locale: Locale; prescription?: CheckoutPrescription | null }) {
  const t = useTranslations("PharmacyCheckout");
  const oc = useTranslations("OrderContext");
  const flow = useTranslations("PharmacyFlow");
  const legal = useTranslations("LegalLinks");
  const router = useRouter();
  const { items, ready, clearCart, hasRxItems } = useCart();
  const rxNames = prescription?.names ?? [];
  const active = ready && (items.length > 0 || rxNames.length > 0);
  const address = useDeliveryAddress(active);

  const [fulfillment, setFulfillment] = useState<Fulfillment>("delivery");
  // audit5 F-05: who the order is FOR — the diagnostics ordering member list (GET /family/members); "" is the patient themself
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [memberId, setMemberId] = useState("");
  useEffect(() => {
    let live = true;
    void fetch("/api/patient/family/members", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => { if (live) setMembers(response.ok ? extractFamilyMembers(await response.json().catch(() => null)).filter((m) => m.role !== "owner") : []); })
      .catch(() => { if (live) setMembers([]); });
    return () => { live = false; };
  }, []);
  const [mode, setMode] = useState<PaymentMode>("cash");
  const [policy, setPolicy] = useState<PolicyState>({ status: "idle" });
  const [sending, setSending] = useState(false);
  // the refund policy is shown before the request is sent and agreed here (the backend refuses an order without it)
  const [refundAgreed, setRefundAgreed] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const attempt = useRef(createBroadcastAttempt());

  // the saved insurance, read once, only when the patient asks for the insurance path (asked again after a failed read)
  const policyAsked = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    if (!active || mode !== "insurance" || policyAsked.current) return;
    policyAsked.current = true;
    setPolicy({ status: "loading" });
    void fetch("/api/patient/insurance/my-policy", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        if (!mounted.current) return;
        if (!response.ok) {
          policyAsked.current = false;
          return setPolicy({ status: "error" });
        }
        const parsed = parseInsurancePolicy(await response.json().catch(() => null));
        setPolicy(parsed ? { status: "ok", policy: parsed } : { status: "none" });
      })
      .catch(() => {
        policyAsked.current = false;
        if (mounted.current) setPolicy({ status: "error" });
      });
  }, [active, mode]);

  const prescriptionOk = !hasRxItems || prescription !== null;
  const payMode: PaymentMode = prescription ? mode : "cash";
  const insuranceOk = payMode === "cash" || policy.status === "ok";
  const canSend = active && address.status === "ready" && prescriptionOk && insuranceOk && refundAgreed && !sending;

  async function send() {
    if (!canSend || address.status !== "ready") return;
    const request: BroadcastRequest = {
      kind: "cart",
      lines: items.map((item) => ({ name: item.name, qty: item.qty, sku: item.id })),
      paymentMode: payMode,
      fulfillment,
      ...(prescription ? { prescriptionId: prescription.id, rxNames } : {}),
      ...(memberId ? { familyMemberId: memberId } : {}),
    };
    setSending(true);
    setFailure(null);
    // one send at a time, one idempotency key per request until the server has answered (see createBroadcastAttempt);
    // the cart is cleared only when the backend confirmed the order, and stays exactly as it was on every failure
    const outcome = await sendCartRequest(attempt.current, request, address.address, clearCart);
    if (outcome.status === "busy") return;
    if (outcome.status === "sent") {
      router.push(`/${locale}/pharmacy/broadcast-status?orderId=${encodeURIComponent(outcome.orderId)}`);
      return; // the button stays disabled until the page changes
    }
    setSending(false);
    setFailure(outcome.failure);
  }

  const sendButton = <Button label={sending ? t("sending") : t("send")} size="lg" fullWidth disabled={!canSend} loading={sending} onClick={() => void send()} />;
  const count = items.reduce((sum, item) => sum + item.qty, 0) + rxNames.length;

  let body;
  if (!ready) {
    body = (
      <div role="status" aria-busy="true">
        <span className={rx.srOnly}>{t("loading")}</span>
        <Skeleton variant="block" />
      </div>
    );
  } else if (!active) {
    body = (
      <div className={rx.state}>
        <EmptyState
          icon="pill"
          tone={PHARMACY_TONE}
          title={t("emptyTitle")}
          body={t("emptyBody")}
          actionLabel={t("browse")}
          onAction={() => router.push(`/${locale}/c`)}
          secondaryActionLabel={t("openCart")}
          onSecondaryAction={() => router.push(`/${locale}/cart`)}
        />
      </div>
    );
  } else {
    body = (
      <>
        <section className={rx.card} aria-labelledby="checkout-request">
          <div className={rx.cardRow}>
            <FIcon icon="storefront" glyph={FILL_STOREFRONT} tone={PHARMACY_TONE} size={44} />
            <div className={rx.cardBody}>
              <h2 className={rx.h2} id="checkout-request">{t("requestTitle")}</h2>
              <span className={rx.cardLabel}>{t("requestLead")}</span>
            </div>
          </div>
          {items.length ? <ul className={styles.items} aria-label={t("itemsLabel")}>
            {items.map((item) => (
              <li className={styles.item} key={item.id}>
                <span className={styles.itemName} dir="auto">{item.name}</span>
                <span className={styles.itemQty}>{t("lineQty", { qty: item.qty })}</span>
                {item.rx ? <span className={styles.itemChip}><StatusChip label={t("needsRx")} tone={OFFER_TONES.warn} /></span> : null}
              </li>
            ))}
          </ul> : null}
        </section>

        {prescription ? (
          <>
            <RxMedicineList label={t("rxFromPrescription")} items={rxNames.map((name) => ({ name, lines: [] }))} />
            <p className={`${ov.notice} ${ov.noticeOk}`} role="status">{t("rxAttached")}</p>
          </>
        ) : hasRxItems ? <PrescriptionNotice locale={locale} lines={items} /> : null}

        <section className={styles.group} aria-labelledby="checkout-fulfil">
          <h2 className={styles.legend} id="checkout-fulfil">{t("fulfilLegend")}</h2>
          <div className={styles.segmented}>
            <Segmented
              label={t("fulfilLegend")}
              value={fulfillment}
              onChange={(value) => setFulfillment(value === "pickup" ? "pickup" : "delivery")}
              options={[{ value: "delivery", label: t("fulfilDelivery") }, { value: "pickup", label: t("fulfilPickup") }]}
              disabled={sending}
            />
          </div>
          {/* the app's pickup note: the address card stays, because pickup still finds the pharmacies near the patient */}
          {fulfillment === "pickup" ? <p className={rx.note}>{t("pickupNote")}</p> : null}
          <AddressCard locale={locale} state={address} />
        </section>

        {members.length > 0 ? (
          <section className={styles.group} aria-labelledby="checkout-who">
            <h2 className={styles.legend} id="checkout-who">{oc("forLabel")}</h2>
            <div className={styles.segmented}>
              <Segmented
                label={oc("forLabel")}
                value={memberId}
                onChange={setMemberId}
                options={[{ value: "", label: oc("forMe") }, ...members.map((m) => ({ value: m.id, label: m.displayName ?? m.relation ?? oc("forLabel") }))]}
                disabled={sending}
              />
            </div>
          </section>
        ) : null}

        <section className={styles.group} aria-labelledby="checkout-pay">
          <h2 className={styles.legend} id="checkout-pay">{t("payLegend")}</h2>
          <div className={styles.segmented}>
            <Segmented
              label={t("payLegend")}
              value={payMode}
              onChange={(value) => setMode(value === "insurance" ? "insurance" : "cash")}
              options={[{ value: "cash", label: t("payDirect") }, { value: "insurance", label: t("payInsurance"), disabled: !prescription }]}
              disabled={sending}
            />
          </div>
          {payMode === "insurance" ? <InsuranceCard state={policy} locale={locale} /> : null}
          <p className={rx.note}>{prescription ? t("payNote") : t("payInsuranceNeedsRx")}</p>
        </section>

        <section className={rx.card} aria-label={t("summaryTitle")}>
          <dl className={styles.rows}>
            <div className={styles.row}><dt>{t("summaryItems")}</dt><dd>{formatNumber(locale, count)}</dd></div>
            <div className={styles.row}><dt>{t("summaryDelivery")}</dt><dd>{t("summaryDeliveryValue")}</dd></div>
            <hr className={styles.rowDivider} />
            <div className={`${styles.row} ${styles.rowTotal}`}><dt>{t("summaryTotal")}</dt><dd>{t("summaryTotalValue")}</dd></div>
          </dl>
        </section>

        <p className={rx.note}>{t("sendNote")}</p>
        {/* D-38: the cancellation and refund policy is one tap away before the order is sent */}
        <Link className={rx.textLink} href={`/${locale}/refund-policy`}>{legal("refundPolicy")}</Link>

        {failure ? (
          <div className={rx.error} role="alert">
            {failure === "session" ? flow("sessionEnded") : failure === "forbidden" ? t("errorForbidden") : failure === "network" ? t("errorNetwork") : failure === "server" ? t("errorServer") : t("errorSend")}
            {failure === "session" ? <div className={rx.errorActions}><Link className={rx.textLink} href={`/${locale}/login`}>{flow("signIn")}</Link></div> : null}
          </div>
        ) : null}

        <RefundPolicyTick locale={locale} service="pharmacy" checked={refundAgreed} onChange={setRefundAgreed} />
        <div className={rx.deskActions}>{sendButton}</div>
      </>
    );
  }

  return (
    <CoreShell
      locale={locale}
      title={t("title")}
      backHref={`/${locale}/cart`}
      hideTabs
      width="narrow"
      footer={active ? <StickyFooter label={t("title")}><div className={rx.bar}>{sendButton}</div></StickyFooter> : undefined}
    >
      <div className={rx.page}>
        <div className={rx.head}><h1 className={rx.title}>{t("title")}</h1></div>
        {body}
      </div>
    </CoreShell>
  );
}

/** A cart with prescription medicines and no picked prescription: the patient picks it in rx-order first (decision 39). */
function PrescriptionNotice({ locale, lines }: { locale: Locale; lines: ReadonlyArray<{ id: string; rx: boolean }> }) {
  const t = useTranslations("PharmacyCheckout");
  return (
    <div className={rx.banner} role="alert" data-testid="checkout-rx-choose">
      <div className={rx.bannerBody}>
        <span className={rx.bannerTitle}>{t("rxMissingTitle")}</span>
        <span className={rx.bannerText}>{t("rxChooseBody")}</span>
      </div>
      <div className={rx.bannerActions}>
        <Link className={rx.bannerAction} href={`/${locale}/pharmacy/rx-order`}>{t("rxChoose")}</Link>
        <RxConsultLink className={rx.bannerAction} locale={locale} lines={lines} label={t("rxConsult")} />
      </div>
    </div>
  );
}

/** The insurance row of canvas/CheckoutV2: who insures the patient, from the saved policy; no number is drawn. */
function InsuranceCard({ state, locale }: { state: PolicyState; locale: Locale }) {
  const pathname = usePathname();
  const t = useTranslations("PharmacyCheckout");
  if (state.status === "idle" || state.status === "loading") {
    return <section className={rx.card} aria-busy="true" aria-label={t("insuranceLoading")}><Skeleton variant="text" lines={2} /></section>;
  }
  if (state.status === "error") return <p className={rx.error} role="alert">{t("insuranceUnavailable")}</p>;
  if (state.status === "none") {
    return (
      <section className={rx.card} aria-label={t("insuranceNone")}>
        <div className={rx.cardRow}>
          <FIcon icon="shield-check" tone={OFFER_TONES.info} size={44} />
          <div className={rx.cardBody}>
            <span className={rx.cardValue}>{t("insuranceNone")}</span>
            <span className={rx.cardLabel}>{t("insuranceNoneBody")}</span>
          </div>
          <Link className={rx.cardLink} href={`/${locale}/insurance/add-policy?next=${encodeURIComponent(pathname)}`}>{t("insuranceAdd")}</Link>
        </div>
      </section>
    );
  }
  const { company, planClass } = state.policy;
  return (
    <section className={rx.card} aria-label={t("insuranceCardTitle")}>
      <div className={rx.cardRow}>
        <FIcon icon="shield-check" tone={OFFER_TONES.info} size={44} />
        <div className={rx.cardBody}>
          <span className={rx.cardValue} dir="auto">{company ?? t("insuranceCardTitle")}</span>
          {planClass ? <span className={rx.cardLabel} dir="auto">{t("insuranceClass", { class: planClass })}</span> : null}
          <span className={rx.cardLabel}>{t("insuranceBody")}</span>
        </div>
      </div>
    </section>
  );
}
