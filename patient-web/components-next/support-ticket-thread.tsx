"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components-next/ui-generated/components/Button";
import rx from "@/components-next/pharmacy/rx.module.css";
import forms from "@/components-next/consult/consult.module.css";
import styles from "@/components-next/settings/settings.module.css";
import type { ChatMsg } from "@/lib/support/parse-history";
import { parseTicketThread } from "@/lib/support/ticket-thread";

/**
 * audit5 F-08: the thread of ONE support request — the messages the ticket already holds and a reply
 * box on the per-ticket endpoint (POST /api/patient/support/requests/:id/reply), on the same bubbles
 * as the support chat. A failed reply removes the optimistic line and puts the text back in the box,
 * like the app's chat. The generic chat stays for new conversations.
 */
export function SupportTicketThread({ ticketId, initial }: { ticketId: string; initial: ChatMsg[] }) {
  const t = useTranslations("SupportChatWeb");
  const [messages, setMessages] = useState<ChatMsg[]>(initial);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement | null>(null);

  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [messages]);

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setError(null);
    const mine: ChatMsg = { id: `u-${Date.now()}`, from: "user", text: trimmed, time: "" };
    setMessages((ms) => [...ms, mine]);
    setDraft("");
    setSending(true);
    try {
      const res = await fetch(`/api/patient/support/requests/${encodeURIComponent(ticketId)}/reply`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: trimmed }),
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error("reply_failed");
      // the reply answers with the updated ticket: its thread is the truth, not the optimistic line
      const updated = parseTicketThread(await res.json().catch(() => null));
      if (updated) setMessages(updated.messages);
    } catch {
      setMessages((ms) => ms.filter((m) => m.id !== mine.id));
      setDraft(trimmed);
      setError(t("replyFailed"));
    } finally { setSending(false); }
  }

  return (
    <>
      <ul className={rx.messages} aria-label={t("conversation")}>
        {messages.map((m) => (
          <li key={m.id} className={`${rx.message} ${m.from === "user" ? rx.messageMine : rx.messageTheirs}`}>
            <p className={`${rx.bubble} ${m.from === "user" ? rx.bubbleMine : rx.bubbleTheirs}`}>{m.text}</p>
            {m.time ? <span className={rx.messageMeta}><bdi>{m.time}</bdi></span> : null}
          </li>
        ))}
      </ul>
      <div ref={bottom} />
      {error ? <p className={forms.error} role="alert">{error}</p> : null}
      <form className={rx.composer} onSubmit={(event: FormEvent) => { event.preventDefault(); void send(draft); }}>
        <label className={forms.field}>
          <span className={forms.label}>{t("message")}</span>
          <input className={forms.control} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={2000} />
        </label>
        <div className={styles.actionsRow}>
          <Button type="submit" label={t("send")} disabled={sending || !draft.trim()} loading={sending} />
        </div>
      </form>
    </>
  );
}
