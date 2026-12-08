import { chatClock, type ChatMsg } from "./parse-history";

export type TicketThread = { subject: string; status: string; messages: ChatMsg[] };

/**
 * audit5 F-08: one support request as the backend's GET /support/requests/:id returns it — the ticket
 * document with its `thread` of {by, role, message, at} (support.service getOne; staff-only fields are
 * already stripped for the patient). The patient's own lines are the ones not written by an admin.
 */
export function parseTicketThread(payload: unknown): TicketThread | null {
  const root = payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
  const doc = root && typeof root.data === "object" && root.data !== null && !Array.isArray(root.data) ? (root.data as Record<string, unknown>) : root;
  if (!doc) return null;
  const thread = Array.isArray(doc.thread) ? doc.thread : [];
  const messages = thread.flatMap((entry, i) => {
    if (!entry || typeof entry !== "object") return [];
    const e = entry as Record<string, unknown>;
    if (typeof e.message !== "string" || !e.message) return [];
    return [{ id: `t-${i}`, from: e.role === "admin" ? ("agent" as const) : ("user" as const), text: e.message, time: chatClock(e.at) }];
  });
  return {
    subject: typeof doc.subject === "string" ? doc.subject : "",
    status: typeof doc.status === "string" ? doc.status : "",
    messages,
  };
}
