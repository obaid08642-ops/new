import React, { useEffect, useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';

import { ChatThread, type ChatMessage } from '../../src/components/family/ChatThread';
import { Notice, bodyOf, useRemote } from '../../src/components/health/HealthKit';
import { useConsultFormat } from '../../src/components/consult/ConsultKit';
import { useScreenUi } from '../../src/components/screen/ScreenKit';
import { supportStatus } from '../../src/utils/supportStatus';
import { apiFetch } from '../../src/utils/api';
import { logError } from '../../src/utils/logger';

interface ThreadEntry { by?: string; role?: string; message?: string; at?: string }
interface Ticket { id?: string; subject?: string; status?: string; thread?: ThreadEntry[] }

/**
 * audit5 F-08: one support request's own thread (GET /support/requests/:id; replies go to
 * POST /support/requests/:id/reply) on the shared chat template — a ticket tap no longer lands in
 * the generic chat, which stays for new conversations. Nothing is drawn that the server did not
 * send: the reply answers with the updated ticket and its thread replaces the list.
 * (Route shape: the app keeps flat param routes — insurance/request.tsx's pattern — so this is
 * /support/ticket-detail?id=…, not a nested [id] segment: app/support/ticket.tsx already owns the
 * /support/ticket segment and expo-router cannot hold a same-name file and folder together.)
 */
export default function SupportTicketDetailScreen() {
  const { k } = useScreenUi();
  const { clock } = useConsultFormat();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = String(params.id ?? '');
  const [rows, setRows] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const remote = useRemote(async () => bodyOf<Ticket>(await apiFetch(`/support/requests/${encodeURIComponent(id)}`)), [id], 'support:ticket');
  const ticket = remote.data;

  useEffect(() => {
    if (!ticket) return;
    setRows((ticket.thread ?? []).filter((e) => e?.message).map((e, i) => ({ id: `t${i}`, text: String(e.message), time: e.at ? clock(e.at) : undefined, mine: e.role !== 'admin' })));
  }, [ticket, clock]);

  const send = async (text: string) => {
    const body = text.trim();
    if (!body || sending || !id) return;
    const mine: ChatMessage = { id: `m${Date.now()}`, text: body, time: clock(Date.now()), mine: true };
    setFailed(null);
    setRows((current) => [...current, mine]);
    setDraft('');
    setSending(true);
    try {
      const updated = bodyOf<Ticket>(await apiFetch(`/support/requests/${encodeURIComponent(id)}/reply`, { method: 'POST', body: JSON.stringify({ message: body }) }));
      if (Array.isArray(updated?.thread)) {
        setRows(updated.thread.filter((e) => e?.message).map((e, i) => ({ id: `t${i}`, text: String(e.message), time: e.at ? clock(e.at) : undefined, mine: e.role !== 'admin' })));
      }
    } catch (e) {
      logError('support:ticket-reply', e);
      // The reply was not delivered: it leaves the thread and goes back into the composer for another try.
      setRows((current) => current.filter((row) => row.id !== mine.id));
      setDraft(body);
      setFailed(k('support.chat.sendFailed'));
    } finally {
      setSending(false);
    }
  };

  const statusLabel = ticket?.status && supportStatus(ticket.status) ? k(supportStatus(ticket.status)!.key) : undefined;

  return (
    <ChatThread
      title={ticket?.subject || k('support.chat.title')}
      subtitle={statusLabel}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/support/ticket' as Href))}
      status={id ? remote.status : 'missing'}
      onRetry={() => void remote.reload()}
      messages={rows}
      empty={{ title: k('support.chat.emptyTitle'), body: k('support.chat.emptyBody') }}
      composer={{ value: draft, onChange: setDraft, onSend: () => void send(draft), sending, placeholder: k('support.chat.placeholder'), sendLabel: k('support.chat.send') }}
      notice={failed ? <Notice tone="danger" text={failed} /> : undefined}
      testID="support-ticket-screen"
    />
  );
}
