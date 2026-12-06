"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components-next/ui-generated/components/Button";
import { Input } from "@/components-next/ui-generated/components/Inputs";
import { newIdempotencyKey } from "@/lib/pharmacy/broadcast";
import styles from "./product-detail.module.css";

type ChangeRequestRow = {
  id: string;
  type?: string;
  medicine_id?: string;
  changes?: Record<string, unknown>;
  note?: string;
  status?: string;
  info_request?: { message?: string };
  info_response?: { note?: string };
  createdAt?: string;
};

type Phase = "loading" | "ready" | "failed" | "signedOut";
type SendPhase = "idle" | "sending" | "sent" | "failed" | "signedOut";

const STATUS_KEY: Record<string, string> = {
  pending: "statusPending",
  needs_info: "statusNeedsInfo",
  approved: "statusApproved",
  rejected: "statusRejected",
};

function rowsFrom(payload: unknown): ChangeRequestRow[] {
  const root = payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
  const list = Array.isArray(payload) ? payload : root && Array.isArray(root.data) ? root.data : [];
  return list.filter((row): row is ChangeRequestRow => Boolean(row && typeof row === "object" && typeof (row as ChangeRequestRow).id === "string"));
}

function titleOf(row: ChangeRequestRow, t: ReturnType<typeof useTranslations>): string {
  const changes = row.changes ?? {};
  const name = [changes.name_ar, changes.name_en].find((v) => typeof v === "string" && v.trim());
  if (typeof name === "string") return name;
  if (row.type === "new_item") return t("typeNewItem");
  if (row.type === "field_edit") return t("typeFieldEdit");
  return t("typeOther");
}

/** One of the patient's own suggestions with its review state; a needs_info row carries the reviewer's question and the reply form. */
function SuggestionRow({ row, locale, onChanged }: { row: ChangeRequestRow; locale: string; onChanged: () => void }) {
  const t = useTranslations("MySuggestions");
  const [note, setNote] = useState("");
  const [value, setValue] = useState("");
  const [phase, setPhase] = useState<SendPhase>("idle");
  const editField = row.type === "field_edit" && row.changes ? Object.keys(row.changes)[0] : undefined;

  async function respond() {
    if (phase === "sending") return;
    if (!note.trim() && !value.trim()) return;
    setPhase("sending");
    try {
      const response = await fetch(`/api/patient/medicines/change-requests/${encodeURIComponent(row.id)}/respond`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          note: note.trim() || undefined,
          changes: editField && value.trim() ? { [editField]: value.trim() } : undefined,
        }),
      });
      if (response.status === 401) return setPhase("signedOut");
      if (!response.ok) return setPhase("failed");
      setPhase("sent");
      onChanged();
    } catch {
      setPhase("failed");
    }
  }

  const statusKey = STATUS_KEY[row.status ?? "pending"] ?? "statusPending";
  return (
    <div className={styles.suggest}>
      <div className={styles.suggestBody} style={{ paddingBlockStart: 16 }}>
        <p style={{ margin: 0 }}>
          <strong>{titleOf(row, t)}</strong> — {t(statusKey)}
        </p>
        {row.note ? <p style={{ margin: 0 }}>{row.note}</p> : null}
        {row.status === "needs_info" && row.info_request?.message ? (
          <>
            <p role="status" className={styles.suggestOk}>
              <strong>{t("needsInfoFrom")}</strong> {row.info_request.message}
            </p>
            {phase === "sent" ? (
              <p role="status" className={styles.suggestOk}>{t("respondedTag")}</p>
            ) : (
              <>
                {editField ? (
                  <Input label={t("respondValue")} value={value} multiline rows={2} disabled={phase === "sending"} onChange={(next) => setValue(next.slice(0, 1000))} />
                ) : null}
                <Input label={t("respondNote")} value={note} multiline rows={2} disabled={phase === "sending"} onChange={(next) => setNote(next.slice(0, 1000))} />
                <Button label={phase === "sending" ? t("sending") : t("respondSend")} size="md" loading={phase === "sending"} onClick={() => void respond()} />
                {phase === "failed" ? <p role="alert" className={styles.wishlistError}><strong>{t("failTitle")}</strong> {t("failBody")}</p> : null}
                {phase === "signedOut" ? <p role="alert" className={styles.wishlistError}>{t("signIn")} <Link href={`/${locale}/login`}>{t("signInAction")}</Link></p> : null}
              </>
            )}
          </>
        ) : null}
        {row.status !== "needs_info" && row.info_response?.note ? <p style={{ margin: 0 }}>{row.info_response.note}</p> : null}
      </div>
    </div>
  );
}

/**
 * Q59: "My medicine suggestions" — propose a medicine the catalogue does not carry yet (POST /medicines/suggest-new-item)
 * and track the patient's own change requests (GET /medicines/my-change-requests), answering a reviewer's
 * clarification request (needs_info) in place. Nothing here changes the catalogue; review decides.
 */
export function MySuggestions({ locale }: { locale: string }) {
  const t = useTranslations("MySuggestions");
  const [phase, setPhase] = useState<Phase>("loading");
  const [rows, setRows] = useState<ChangeRequestRow[]>([]);
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [note, setNote] = useState("");
  const [sendPhase, setSendPhase] = useState<SendPhase>("idle");
  const [missing, setMissing] = useState(false);
  const key = useRef(newIdempotencyKey());

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/patient/medicines/my-change-requests", { credentials: "same-origin" });
      if (response.status === 401) return setPhase("signedOut");
      if (!response.ok) return setPhase("failed");
      setRows(rowsFrom(await response.json()));
      setPhase("ready");
    } catch {
      setPhase("failed");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function suggestNew() {
    if (sendPhase === "sending") return;
    if (!nameAr.trim() && !nameEn.trim()) return setMissing(true);
    setMissing(false);
    setSendPhase("sending");
    try {
      const response = await fetch("/api/patient/medicines/suggest-new-item", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "idempotency-key": key.current },
        body: JSON.stringify({ name_ar: nameAr.trim() || undefined, name_en: nameEn.trim() || undefined, note: note.trim() || undefined }),
      });
      if (response.status === 401) return setSendPhase("signedOut");
      if (!response.ok) return setSendPhase("failed");
      setSendPhase("sent");
      setNameAr("");
      setNameEn("");
      setNote("");
      key.current = newIdempotencyKey();
      void load();
    } catch {
      setSendPhase("failed");
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className={styles.suggest}>
        <div className={styles.suggestBody} style={{ paddingBlockStart: 16 }}>
          <strong>{t("newTitle")}</strong>
          <p style={{ margin: 0 }}>{t("intro")}</p>
          <Input label={t("nameAr")} value={nameAr} disabled={sendPhase === "sending"} error={missing ? t("nameRequired") : undefined} onChange={(next) => setNameAr(next.slice(0, 200))} />
          <Input label={t("nameEn")} value={nameEn} disabled={sendPhase === "sending"} onChange={(next) => setNameEn(next.slice(0, 200))} />
          <Input label={t("noteLabel")} value={note} multiline rows={2} disabled={sendPhase === "sending"} onChange={(next) => setNote(next.slice(0, 500))} />
          <Button label={sendPhase === "sending" ? t("sending") : t("send")} size="md" loading={sendPhase === "sending"} onClick={() => void suggestNew()} />
          {sendPhase === "sent" ? <p role="status" className={styles.suggestOk}><strong>{t("sentTitle")}</strong> {t("sentBody")}</p> : null}
          {sendPhase === "failed" ? <p role="alert" className={styles.wishlistError}><strong>{t("failTitle")}</strong> {t("failBody")}</p> : null}
          {sendPhase === "signedOut" ? <p role="alert" className={styles.wishlistError}>{t("signIn")} <Link href={`/${locale}/login`}>{t("signInAction")}</Link></p> : null}
        </div>
      </div>
      <strong>{t("mineTitle")}</strong>
      {phase === "loading" ? <p>{t("loading")}</p> : null}
      {phase === "failed" ? <p role="alert" className={styles.wishlistError}>{t("loadFailed")}</p> : null}
      {phase === "signedOut" ? <p role="alert" className={styles.wishlistError}>{t("signIn")} <Link href={`/${locale}/login`}>{t("signInAction")}</Link></p> : null}
      {phase === "ready" && rows.length === 0 ? <p>{t("empty")}</p> : null}
      {phase === "ready" ? rows.map((row) => <SuggestionRow key={row.id} row={row} locale={locale} onChanged={() => void load()} />) : null}
    </div>
  );
}
