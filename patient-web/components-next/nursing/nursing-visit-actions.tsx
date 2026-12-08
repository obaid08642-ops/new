"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components-next/ui-generated/components/Button";
import { nurseSlotsView, parseNurseSlots, type NurseSlotsResult } from "@/lib/nursing/nurse-slots";
import { riyadhDays, riyadhNoon, riyadhWall } from "@/lib/time/riyadh";
import styles from "@/components-next/consult/consult.module.css";

/**
 * audit5 F-06: cancel / reschedule for one nursing visit, on the visit page next to the pay button.
 * Cancel mirrors the appointment actions (reason first, the server stores its Arabic text; one
 * idempotency key per opened attempt); reschedule offers the nurse's own free times — the same
 * /api/patient/home-care/providers/:id/slots list the booking form uses — and sends the chosen
 * slot's ISO start. Both go through the /api/nursing/bookings/:id BFF routes onto the unified
 * surface (POST …/cancel, PATCH …/reschedule, both @RequireIdempotency on the backend).
 */
type ReasonId = "emergency" | "better" | "nurse" | "time" | "payment" | "other";
const REASONS: ReadonlyArray<{ id: ReasonId; stored: string }> = [
  { id: "emergency", stored: "ارتباط طارئ" }, // i18n-ok: the reason as stored on the server, not shown to the user
  { id: "better", stored: "تحسّنت صحتي" }, // i18n-ok: stored value
  { id: "nurse", stored: "أريد تغيير الممرضة" }, // i18n-ok: stored value
  { id: "time", stored: "الوقت لا يناسبني" }, // i18n-ok: stored value
  { id: "payment", stored: "مشكلة في الدفع" }, // i18n-ok: stored value
  { id: "other", stored: "سبب آخر" }, // i18n-ok: stored value
];

/** The next days of the picker as Riyadh calendar days (the booking form's rule: the nurse's slots are Riyadh clock time). */
function nextDays(count: number, locale: string) {
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const monthFmt = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  const dayFmt = new Intl.NumberFormat(locale, { useGrouping: false });
  return riyadhDays(new Date(), count).map((iso) => {
    const d = riyadhWall(riyadhNoon(iso));
    return { iso, weekday: weekday.format(d), dateNum: dayFmt.format(d.getUTCDate()), month: monthFmt.format(d) };
  });
}

export function NursingVisitActions({ bookingId, providerId, locale, canCancel, canReschedule }: { bookingId: string; providerId: string | null; locale: string; canCancel: boolean; canReschedule: boolean }) {
  const t = useTranslations("NursingWeb");
  const a = useTranslations("Appointments");
  const router = useRouter();
  const [mode, setMode] = useState<"none" | "cancel" | "reschedule">("none");
  const [reasonId, setReasonId] = useState<ReasonId | "">("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const key = useRef<string | null>(null);

  const days = useMemo(() => nextDays(7, locale), [locale]);
  const [day, setDay] = useState(days[0]?.iso ?? "");
  const [slotsResult, setSlotsResult] = useState<NurseSlotsResult | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const { state: slotsState, slots } = nurseSlotsView(slotsResult, providerId ?? "", day);
  const clock = useMemo(() => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }), [locale]);

  useEffect(() => {
    if (mode !== "reschedule" || !providerId || !day) return;
    const controller = new AbortController();
    fetch(`/api/patient/home-care/providers/${encodeURIComponent(providerId)}/slots?date=${day}`, { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("slots_unavailable"))))
      .then((data: unknown) => { if (!controller.signal.aborted) setSlotsResult({ nurseId: providerId, day, state: "ready", slots: parseNurseSlots(data) }); })
      .catch(() => { if (!controller.signal.aborted) setSlotsResult({ nurseId: providerId, day, state: "failed", slots: [] }); });
    return () => controller.abort();
  }, [mode, providerId, day]);

  function start(next: "cancel" | "reschedule") { key.current = crypto.randomUUID(); setMode(next); setError(null); }

  async function cancel() {
    if (busy || !reasonId) return;
    setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/nursing/bookings/${encodeURIComponent(bookingId)}/cancel`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key.current || crypto.randomUUID() }, body: JSON.stringify({ reason: REASONS.find((r) => r.id === reasonId)?.stored ?? "" }) });
      if (!response.ok) { setError(response.status === 409 ? a("cancelConflict") : a("cancelFailed")); return; }
      setMode("none"); setDone(t("cancelledVisit")); router.refresh();
    } catch { setError(a("cancelUnavailable")); } finally { setBusy(false); }
  }

  async function reschedule() {
    if (busy || !picked) return;
    setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/nursing/bookings/${encodeURIComponent(bookingId)}/reschedule`, { method: "PATCH", headers: { "content-type": "application/json", "idempotency-key": key.current || crypto.randomUUID() }, body: JSON.stringify({ scheduled_at: picked }) });
      if (!response.ok) { setError(response.status === 409 ? a("rescheduleConflict") : a("rescheduleFailed")); return; }
      setMode("none"); setDone(t("rescheduledVisit")); router.refresh();
    } catch { setError(a("rescheduleUnavailable")); } finally { setBusy(false); }
  }

  if (!canCancel && !canReschedule) return null;
  return (
    <div className={styles.actions}>
      {done ? <p className={styles.ok} role="status">{done}</p> : null}
      {mode === "none" ? (
        <div className={styles.actionsRow}>
          {canReschedule && providerId ? <Button variant="outline" label={t("rescheduleVisit")} onClick={() => start("reschedule")} /> : null}
          {canCancel ? <Button variant="danger" label={t("cancelVisit")} onClick={() => start("cancel")} /> : null}
        </div>
      ) : mode === "cancel" ? (
        <div className={styles.stack}>
          <p className={styles.body}>{t("cancelConfirmVisit")}</p>
          <div role="group" aria-label={a("cancelReasonTitle")} className={styles.stack}>
            <span className={styles.label}>{a("cancelReasonTitle")}</span>
            {REASONS.map((r) => (
              <button key={r.id} type="button" className={styles.choice} aria-pressed={reasonId === r.id} onClick={() => setReasonId(r.id)}>{t(`cancelReasons.${r.id}`)}</button>
            ))}
          </div>
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          <div className={styles.actionsRow}>
            <Button variant="outline" label={t("keepVisit")} disabled={busy} onClick={() => setMode("none")} />
            <Button variant="danger" label={a("confirmCancel")} loading={busy} disabled={!reasonId} onClick={() => void cancel()} />
          </div>
        </div>
      ) : (
        <div className={styles.stack}>
          <div className={styles.days} role="group" aria-label={t("formDay")}>
            {days.map((d, index) => (
              <button key={d.iso} type="button" className={`${styles.choice} ${styles.day}`} aria-pressed={d.iso === day} onClick={() => { setDay(d.iso); setPicked(null); }}>
                <span className={styles.dayMeta}>{index === 0 ? t("today") : d.weekday}</span>
                <span className={styles.dayNum}>{d.dateNum}</span>
                <span className={styles.dayMeta}>{d.month}</span>
              </button>
            ))}
          </div>
          {slotsState === "loading" ? <p className={`${styles.body} ${styles.muted}`} role="status">{t("loadingSlots")}</p>
            : slotsState === "failed" ? <p className={styles.error} role="alert">{t("slotsFailed")}</p>
            : slots.length === 0 ? <p className={`${styles.body} ${styles.muted}`}>{t("noSlots")}</p>
            : (
              <div className={styles.slots} role="group" aria-label={t("formTime")}>
                {slots.map((s) => (
                  <button key={s.start} type="button" className={styles.choice} aria-pressed={s.start === picked} onClick={() => setPicked(s.start)}>
                    {clock.format(riyadhWall(s.start))}
                  </button>
                ))}
              </div>
            )}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          <div className={styles.actionsRow}>
            <Button variant="outline" label={t("keepVisit")} disabled={busy} onClick={() => setMode("none")} />
            <Button label={t("rescheduleSubmitVisit")} loading={busy} disabled={!picked} onClick={() => void reschedule()} />
          </div>
        </div>
      )}
    </div>
  );
}
