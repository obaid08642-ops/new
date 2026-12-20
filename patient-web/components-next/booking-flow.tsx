"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { specialtyLabel } from "@/lib/specialties";
import type { ReactNode } from "react";
import { doctorDisplayName, doctorPlace, priceForVisit, type DoctorRow } from "@/lib/api/doctors";
import type { Locale } from "@/lib/i18n";
import { Button } from "@/components-next/ui-generated/components/Button";
import { Input, Select } from "@/components-next/ui-generated/components/Inputs";
import { ButtonLink } from "@/components-next/pharmacy/button-link";
import { NationalIdForm } from "@/components-next/medical-reports/national-id-form";
import { readNationalIdStatus } from "@/lib/medical-reports/national-id";
import { readDependants, type DependantRow } from "@/lib/family/dependants";
import { Segmented } from "@/components-next/ui-generated/components/Controls";
import { StickyFooter } from "@/components-next/ui-generated/shells/StickyFooter";
import { ConsultPage } from "@/components-next/consult/consult-page";
import { PolicyCard } from "@/components-next/consult/policy-lines";
import { RefundPolicyTick } from "@/components-next/refund-policy/refund-policy-tick";
import { noteRefundPolicyChanged, withRefundPolicy } from "@/lib/refund-policy";
import { TelehealthConsentCard, needsTelehealthConsent } from "@/components-next/consult/telehealth-consent-card";
import type { TelehealthConsentText } from "@/lib/legal/telehealth-consent";
import { Hero, SectionCard } from "@/components-next/consult/consult-parts";
import { carriedDayIndex, preselectedSlot } from "@/lib/consult/booking-params";
import { formatPrice } from "@/lib/format-price";
import { useMarketCurrency } from "@/lib/market/market-currency";
import rx from "@/components-next/pharmacy/rx.module.css";
import styles from "@/components-next/consult/consult.module.css";

const VISIT_TYPES = ["clinic", "video", "home"] as const;
type VisitType = (typeof VISIT_TYPES)[number];

function nextDays(count: number, locale: string): Array<{ iso: string; label: string; dateNum: string; month: string }> {
  const out: Array<{ iso: string; label: string; dateNum: string; month: string }> = [];
  const today = new Date();
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" });
  const monthFmt = new Intl.DateTimeFormat(locale, { month: "short" });
  const dayFmt = new Intl.NumberFormat(locale, { useGrouping: false });
  for (let i = 0; i < count; i++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    // the calendar date the patient sees (not the UTC date of local midnight, which is the day before east of Greenwich)
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    out.push({
      iso,
      label: i === 0 ? "today" : weekday.format(d),
      dateNum: dayFmt.format(d.getDate()),
      month: monthFmt.format(d),
    });
  }
  return out;
}

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type Translate = (key: string) => string;

/**
 * The localised reason for a booking refusal, or null when the server's answer carries no
 * recognised reason (the caller then falls back to the generic failure text). The backend
 * refuses with stable codes (appointments.service / payment-policy / kill-switches), which
 * the BFF passes through bounded in `message`/`code`; the patient only ever sees the mapped
 * locale string, never the raw code (needs-review issue 1039, audit6 W-22).
 */
export function bookingRefusalMessage(t: Translate, data: unknown): string | null {
  const body = data && typeof data === "object" ? data as Record<string, unknown> : {};
  const message = typeof body.message === "string" ? body.message : "";
  const code = typeof body.code === "string" ? body.code : "";
  const hay = `${code} ${message}`;
  if (hay.includes("slot_taken") || hay.includes("slot_already_booked")) return t("slotTaken");
  if (hay.includes("NO_INSURANCE_POLICY")) return t("insuranceNotReady");
  if (hay.includes("doctor_license_expired")) return t("doctorUnavailable");
  if (hay.includes("booking_declined_by_provider")) return t("bookingDeclined");
  if (hay.includes("kill_switch_off")) return t("serviceUnavailable");
  if (/payment_method_.+_not_allowed_for_/.test(hay)) return t("paymentMethodNotAllowed");
  if (message.includes("slot_start must be in the future")) return t("slotInPast");
  return null;
}

/** A saved address with a map location, for a home visit (journeys#29). */
export type HomeAddress = { id: string; label: string; line: string; lat: number; lng: number };

export function BookingFlow({ doctorId, locale, doctor, top, policy, homeAddresses = [], consent = null, initialType, initialSlotStart, bookingFor = null, insurance = { ready: true } }: { doctorId: string; locale: string; doctor: DoctorRow | null; top?: ReactNode; policy?: { title: string; lines: string[] }; homeAddresses?: HomeAddress[]; consent?: TelehealthConsentText | null; /** The visit type the doctor page was on, when the doctor offers it. */ initialType?: string; /** The slot the doctor page carried (validated, future); preselected when still available. */ initialSlotStart?: string; /** The family member the visit is for (from the member page). */ bookingFor?: { id: string; name: string } | null; /** Whether the saved policy can back an insurance request. */ insurance?: { ready: boolean; memberId?: string; providerId?: string } }) {
  const currency = useMarketCurrency();
  const t = useTranslations("BookConsultation");
  const names = useTranslations("SpecialtyNames");
  const legal = useTranslations("LegalLinks");
  const specialty = specialtyLabel(names, doctor?.specialty);
  const router = useRouter();
  const days = useMemo(() => nextDays(30, locale), [locale]);
  // Only the visit types this doctor offers (consultation_modes → clinic / online / home) (needs-review issue 1037).
  const offered = useMemo<VisitType[]>(() => {
    if (!doctor) return [...VISIT_TYPES];
    const modes = VISIT_TYPES.filter((type) => (type === "clinic" ? doctor.clinic : type === "video" ? doctor.online : doctor.home));
    return modes.length ? modes : [...VISIT_TYPES];
  }, [doctor]);
  const [visitType, setVisitType] = useState<VisitType>(offered.find((type) => type === initialType) ?? offered[0]);
  const [dayIndex, setDayIndex] = useState(() => Math.max(0, initialSlotStart ? carriedDayIndex(days.map((d) => d.iso), initialSlotStart) : 0));
  // the carried slot is applied once, to the first load of its day; any later choice of day or type drops it
  const carriedRef = useRef<string | undefined>(initialSlotStart);
  const [slots, setSlots] = useState<Array<{ start: string; end: string; label: string; available: boolean }>>([]);
  const [slotsReason, setSlotsReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  // PT-08: "I need a medical report" (a recommended rest period): a request the doctor decides on
  // PT-03: the guardian's dependants (people with no account) the visit can be for; the guardian stays the booker and payer
  const [dependants, setDependants] = useState<DependantRow[]>([]);
  const [forDependant, setForDependant] = useState("");
  useEffect(() => {
    if (bookingFor) return undefined;
    let live = true;
    fetch("/api/patient/family/dependants", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((answer) => { if (live) setDependants(readDependants(answer)); })
      .catch(() => { if (live) setDependants([]); });
    return () => { live = false; };
  }, [bookingFor]);
  const [reportRequested, setReportRequested] = useState(false);
  // Owner decision 6: the ID number is asked only when the patient asks for a medical report and has none yet (it never blocks the booking)
  const [needsNationalId, setNeedsNationalId] = useState(false);
  useEffect(() => {
    if (!reportRequested) { setNeedsNationalId(false); return undefined; }
    let live = true;
    fetch("/api/patient/care/sick-leaves/national-id", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((answer) => { if (live) setNeedsNationalId(readNationalIdStatus(answer) === false); })
      .catch(() => { if (live) setNeedsNationalId(false); });
    return () => { live = false; };
  }, [reportRequested]);
  // the refund policy is shown before payment and agreed here (the backend refuses a booking without it)
  const [refundAgreed, setRefundAgreed] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "card" | "insurance">("card");
  const [homeAddressId, setHomeAddressId] = useState(homeAddresses[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // D-38: the server refused the online booking until the telehealth consent is accepted; the consent card is shown
  const [consentAsked, setConsentAsked] = useState(false);
  useEffect(() => {
    if (consentAsked) document.getElementById("telehealth-consent-title")?.scrollIntoView({ block: "start" });
  }, [consentAsked]);
  // #402: the visit length is the chosen slot's own length (start to end, from the doctor's schedule); none when it cannot be read.
  const chosen = slots.find((slot) => slot.start === selectedSlot);
  const durationMinutes = (() => {
    if (!chosen) return null;
    const minutes = Math.round((Date.parse(chosen.end) - Date.parse(chosen.start)) / 60_000);
    return Number.isInteger(minutes) && minutes >= 10 && minutes <= 120 ? minutes : null;
  })();
  // A4-1: server payment policy allows insurance for clinic and home visits
  // only — online (video) consultations are card-only and the server refuses
  // insurance for them (payment_method_insurance_not_allowed_for_online_consultation).
  const allowedMethods = visitType === "clinic" ? (["cash", "card", "insurance"] as const) : visitType === "video" ? (["card"] as const) : (["card", "insurance"] as const);

  function pickVisitType(v: VisitType) {
    setVisitType(v);
    // Server policy (mirrors mobile): cash is clinic-only. Never offer a
    // combination the backend rejects with payment_method_not_allowed.
    if (v !== "clinic" && paymentMethod === "cash") setPaymentMethod("card");
    if (v === "video" && paymentMethod === "insurance") setPaymentMethod("card");
    carriedRef.current = undefined;
    setSelectedSlot(null);
  }

  useEffect(() => {
    setLoading(true);
    setSelectedSlot(null);
    setSlotsReason(null);
    const controller = new AbortController();
    const date = days[dayIndex]?.iso;
    if (!date) { setLoading(false); return; }
    fetch(`/api/consultations/doctors/${encodeURIComponent(doctorId)}/slots?date=${date}&service_type=${visitType}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("slots_unavailable"))))
      .then((data) => {
        const list = Array.isArray(data.slots) ? data.slots.filter((s: { available?: boolean }) => s.available !== false) : [];
        setSlots(list);
        setSelectedSlot(preselectedSlot(list, carriedRef.current));
        setSlotsReason(typeof data.reason === "string" ? data.reason : null);
      })
      .catch((err) => { if (!controller.signal.aborted) { setSlots([]); setSlotsReason("load_failed"); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [doctorId, visitType, dayIndex, days]);

  async function submit() {
    if (!selectedSlot) return;
    if (paymentMethod === "insurance" && !insurance.ready) {
      setError(t("insuranceNotReady"));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      // Home visits require a location for the doctor to travel to.
      let visitLocation: { lat: number; lng: number; address: string } | undefined;
      if (visitType === "home") {
        const home = homeAddresses.find((a) => a.id === homeAddressId);
        if (!home) {
          setError(t("homeAddressRequired"));
          return;
        }
        visitLocation = { lat: home.lat, lng: home.lng, address: home.line || home.label };
      }
      // Hold the slot first (10-min TTL): the server consumes the lock on
      // booking success and releases it on failure, so double-submits and a
      // second device can never double-book (P3-e, web adoption).
      let slotLockId: string | undefined;
      const lockRes = await fetch("/api/slot-locks/reserve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider_id: doctorId, slot_start: selectedSlot }),
      }).catch(() => null);
      if (!lockRes) { setError("booking_failed"); return; }
      const lockData = await lockRes.json().catch(() => null);
      if (!lockRes.ok) { setError(bookingRefusalMessage(t, lockData) ?? "booking_failed"); return; }
      slotLockId = lockData?.id;
      const res = await fetch("/api/appointments/book", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": newIdempotencyKey() },
        body: JSON.stringify(withRefundPolicy({
          doctor_id: doctorId,
          service_type: visitType,
          slot_start: selectedSlot,
          duration_minutes: durationMinutes ?? undefined,
          payment_method: paymentMethod,
          patient_notes: notes.trim() || undefined,
          sick_leave_requested: reportRequested || undefined,
          visit_location: visitLocation,
          slot_lock_id: slotLockId,
          for_member_id: bookingFor?.id,
          family_member_id: !bookingFor && forDependant ? forDependant : undefined,
          insurance_provider: paymentMethod === "insurance" ? insurance.providerId : undefined,
          insurance_member_id: paymentMethod === "insurance" ? insurance.memberId : undefined,
        }, "consultation")),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        // the booking for a member is made: the next one is for the person signed in again
        if (bookingFor) await fetch("/api/family/booking-for", { method: "DELETE" }).catch(() => null);
        // Insurance continues to the insurance request page with the server-issued
        // request id (mirrors mobile); card/cash land on the appointment page.
        if (paymentMethod === "insurance" && data?.insurance_request_id) {
          router.push(`/${locale}/insurance/requests/${encodeURIComponent(data.insurance_request_id)}`);
          return;
        }
        router.push(`/${locale}/appointments/${data?.id || ""}`);
        return;
      }
      const data = await res.json().catch(() => null);
      if (noteRefundPolicyChanged("consultation", res.status, data)) return; // the policy card shows the new text and asks for the tick again
      if (needsTelehealthConsent(data)) {
        setConsentAsked(true);
        return;
      }
      // Never show the server's raw message (English/codes) to the patient (needs-review issue 1039):
      // map the refusal code to its locale string, generic text when the reason is unrecognised.
      setError(bookingRefusalMessage(t, data) ?? "booking_failed");
    } catch {
      setError("booking_failed");
    } finally {
      setSubmitting(false);
    }
  }

  // The fee of the visit type chosen, not one price whatever the visit type.
  const fee = doctor ? priceForVisit(doctor, visitType) : undefined;
  const price = fee != null ? formatPrice(locale, fee, currency) : null;
  const submitButton = (
    <Button fullWidth size="lg" label={submitting ? t("submitting") : t("submit")} loading={submitting} disabled={!selectedSlot || !refundAgreed || (paymentMethod === "insurance" && !insurance.ready)} onClick={() => void submit()} />
  );

  return (
    <ConsultPage
      locale={locale as Locale}
      title={t("title")}
      backHref={`/${locale}/consultations/doctors/${encodeURIComponent(doctorId)}`}
      hideTabs
      footer={<StickyFooter label={t("title")}><div className={styles.bookBar}>{submitButton}</div></StickyFooter>}
    >
      {top}
      {bookingFor ? (
        <SectionCard id="book-for" title={t("bookingFor", { name: bookingFor.name })}>
          <Button label={t("bookingForSelf")} variant="outline" onClick={() => void fetch("/api/family/booking-for", { method: "DELETE" }).then(() => router.refresh())} />
        </SectionCard>
      ) : null}
      {!bookingFor && dependants.length > 0 ? (
        <SectionCard id="book-dependant" title={t("forTitle")}>
          <Segmented label={t("forTitle")} value={forDependant} onChange={setForDependant} options={[{ value: "", label: t("forMe") }, ...dependants.map((d) => ({ value: d.id, label: d.name }))]} />
          <p className={rx.note}>{t("forHint")}</p>
        </SectionCard>
      ) : null}
      <Hero title={(doctor ? doctorDisplayName(doctor, locale) : undefined) || t("doctorUnavailable")} sub={[specialty, doctor ? doctorPlace(doctor, locale) : undefined].filter(Boolean).join(" · ") || undefined} />
      <SectionCard id="book-visit-type" title={t("visitType")}>
        <Segmented
          label={t("visitType")}
          value={visitType}
          onChange={(value) => pickVisitType(value === "video" ? "video" : value === "home" ? "home" : "clinic")}
          options={offered.map((type) => ({ value: type, label: t(`types.${type}`) }))}
        />
      </SectionCard>
      <SectionCard id="book-day" title={t("selectDay")}>
        <div className={styles.days} role="group" aria-label={t("selectDay")}>
          {days.map((day, index) => (
            <button key={day.iso} type="button" className={`${styles.choice} ${styles.day}`} aria-pressed={index === dayIndex} onClick={() => { carriedRef.current = undefined; setDayIndex(index); }}>
              <span className={styles.dayMeta}>{index === 0 ? t("today") : day.label}</span>
              <span className={styles.dayNum}>{day.dateNum}</span>
              <span className={styles.dayMeta}>{day.month}</span>
            </button>
          ))}
        </div>
      </SectionCard>
      <SectionCard id="book-slots" title={t("slotsLabel")}>
        {loading ? <p className={`${styles.body} ${styles.muted}`} role="status">{t("loadingSlots")}</p> : slots.length === 0 ? (
          <p className={`${styles.body} ${styles.muted}`}>{slotsReason && slotsReason !== "load_failed" ? t("noSlots") : t("slotsUnavailable")}</p>
        ) : (
          <div className={styles.slots} role="group" aria-label={t("slotsLabel")}>
            {slots.map((slot) => (
              <button key={slot.start} type="button" className={styles.choice} aria-pressed={slot.start === selectedSlot} onClick={() => setSelectedSlot(slot.start)}>
                {new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(slot.start))}
              </button>
            ))}
          </div>
        )}
      </SectionCard>
      {visitType === "home" ? (
        <SectionCard id="book-home" title={t("homeLocation")}>
          {homeAddresses.length > 0 ? (
            <Select label={t("homeAddress")} value={homeAddressId} onChange={setHomeAddressId} options={homeAddresses.map((a) => ({ value: a.id, label: a.label }))} />
          ) : (
            <p className={`${styles.body} ${styles.muted}`}>{t("homeAddressNone")}</p>
          )}
          <ButtonLink href={`/${locale}/profile/addresses`} label={t("homeAddressAdd")} variant="outline" size="md" />
        </SectionCard>
      ) : null}
      <SectionCard id="book-notes" title={t("notes")}>
        <Input value={notes} onChange={(value) => setNotes(value.slice(0, 2000))} multiline rows={3} placeholder={t("notesPlaceholder")} />
      </SectionCard>
      <SectionCard id="book-report" title={t("reportTitle")}>
        <label className={styles.field}>
          <span><input type="checkbox" checked={reportRequested} onChange={(event) => setReportRequested(event.target.checked)} /> {t("reportRequest")}</span>
        </label>
        <p className={rx.note}>{t("reportHint")}</p>
        {reportRequested && needsNationalId ? <NationalIdForm onSaved={() => setNeedsNationalId(false)} labels={{ title: t("nationalIdTitle"), hint: t("nationalIdHint"), label: t("nationalIdLabel"), save: t("nationalIdSave"), saving: t("nationalIdSaving"), invalid: t("nationalIdInvalid"), failed: t("nationalIdFailed"), saved: t("nationalIdSaved") }} /> : null}
      </SectionCard>
      <SectionCard id="book-payment" title={t("payment")}>
        <Segmented
          label={t("payment")}
          value={paymentMethod}
          onChange={(value) => setPaymentMethod(value === "cash" ? "cash" : value === "insurance" ? "insurance" : "card")}
          options={allowedMethods.map((method) => ({ value: method, label: t(`pay.${method}`) }))}
        />
        {visitType !== "clinic" ? <p className={`${styles.body} ${styles.muted}`}>{t("cashClinicOnly")}</p> : null}
        {paymentMethod === "insurance" ? (
          <>
            <p className={`${styles.body} ${insurance.ready ? styles.muted : styles.error}`} role={insurance.ready ? undefined : "alert"}>{insurance.ready ? t("insuranceReady") : t("insuranceNotReady")}</p>
            <ButtonLink href={`/${locale}/insurance?tab=policy`} label={t("manageInsurance")} variant="outline" size="md" />
          </>
        ) : null}
      </SectionCard>
      {policy ? (
        <PolicyCard title={policy.title} lines={policy.lines}>
          <Link className={rx.textLink} href={`/${locale}/refund-policy`}>{legal("refundPolicy")}</Link>
        </PolicyCard>
      ) : null}
      <RefundPolicyTick locale={locale} service="consultation" checked={refundAgreed} onChange={setRefundAgreed} compact={Boolean(policy)} />
      {price || durationMinutes !== null ? (
        <section className={`${rx.card} ${styles.priceCard}`} aria-label={t("fee")}>
          {durationMinutes !== null ? <div className={styles.totalRow}><span>{t("duration")}</span><span>{t("durationValue", { n: new Intl.NumberFormat(locale).format(durationMinutes) })}</span></div> : null}
          {price ? <div className={styles.totalRow}><span>{t("fee")}</span><span>{price.text}</span></div> : null}
        </section>
      ) : null}
      {consentAsked && visitType === "video" ? (
        <TelehealthConsentCard
          locale={locale}
          consent={consent}
          onAccepted={() => {
            setConsentAsked(false);
            void submit();
          }}
        />
      ) : null}
      {error ? <p className={styles.error} role="alert">{error === "booking_failed" ? t("bookingFailed") : error}</p> : null}
    </ConsultPage>
  );
}
