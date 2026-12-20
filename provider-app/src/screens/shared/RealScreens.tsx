import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Switch, Alert, ActivityIndicator } from 'react-native';
import { useTheme, useLang, useToast, useAuth } from '../../context';
import { LabSlotCapacityCard } from './LabSlotCapacityCard';
import { Validate } from '../../security/Security';
import { NHeader, NCard, NBtn, NInput, NBadge, NScroll, NEmpty } from '../../components/ui';
import { RatingStars } from '../../components/icons';
import { SP, FS, FW, R } from '../../constants';
import client from '../../api/client';
import { ProviderApi } from '../../api/provider';

// 1. REVIEWS AND RATINGS SCREEN
export function ReviewsAndRatingsScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { lang, t: tt } = useLang();
  const { show } = useToast();
  const AR = lang === 'ar';
  const [reviews, setReviews] = useState<any[]>([]);
  const [replyText, setReplyText] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    client.get('/provider/reviews')
      .then(res => setReviews(res.data || []))
      .catch(() => setReviews([]));
  }, []);

  const handleReply = async (id: string) => {
    if (!replyText.trim()) return;
    try {
      await client.post(`/provider/reviews/${id}/reply`, { reply: replyText });
      show(tt('rs.83f1eeb9'), 'success');
      setReviews(reviews.map(r => r.id === id ? { ...r, reply: replyText } : r));
      setSelectedId(null);
      setReplyText('');
    } catch (e) {
      show(tt('rs.79a53d1d'), 'error');
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={tt('rs.1967a33a')} onBack={onBack} />
      <NScroll pad>
        <NCard style={{ marginBottom: SP.md, alignItems: 'center', padding: SP.lg }}>
          <Text style={{ fontSize: 36, fontWeight: FW.bold, color: theme.primary }}>
            {reviews.length > 0
              ? (reviews.reduce((sum, r) => sum + (Number(r.rating) || 0), 0) / reviews.length).toFixed(1)
              : '—'}
          </Text>
          <Text style={{ fontSize: FS.sm, color: theme.textSub, marginTop: 4 }}>
             {reviews.length > 0
               ? (tt('tpai.6d36a391', { p1: String(reviews.length) }))
               : (tt('rs.b121fb16'))}
          </Text>
        </NCard>

        {reviews.map(rev => (
          <NCard key={rev.id} style={{ marginBottom: SP.md }}>
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text }}>{rev.author}</Text>
              <Text style={{ fontSize: FS.xs, color: theme.textSub }}>{rev.date}</Text>
            </View>

            <View style={{ marginVertical: 4 }}><RatingStars rating={Math.max(0, Math.min(5, Number(rev.rating) || 0))} size={14} /></View>
            <Text style={{ fontSize: FS.sm, color: theme.text, textAlign: AR ? 'right' : 'left', marginBottom: SP.sm }}>{rev.comment}</Text>

            {rev.reply ? (
              <View style={{ backgroundColor: theme.surface, padding: SP.sm, borderRadius: R.md, marginTop: SP.xs, borderStartWidth: 3, borderStartColor: theme.primary }}>
                <Text style={{ fontSize: FS.xs, fontWeight: FW.bold, color: theme.primary, textAlign: AR ? 'right' : 'left' }}>
                  {tt('rs.ea061300')}
                </Text>
                <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>{rev.reply}</Text>
              </View>
            ) : selectedId === rev.id ? (
              <View style={{ marginTop: SP.xs }}>
                <NInput
                  placeholder={tt('rs.63f7f071')}
                  value={replyText}
                  onChange={setReplyText}
                />
                <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.xs, marginTop: SP.xs }}>
                  <NBtn label={tt('rs.7ae0d340')} size="sm" onPress={() => handleReply(rev.id)} />
                  <NBtn label={tt('rs.210b779f')} size="sm" variant="outline" onPress={() => setSelectedId(null)} />
                </View>
              </View>
            ) : (
              <TouchableOpacity onPress={() => { setSelectedId(rev.id); setReplyText(''); }}>
                <Text style={{ fontSize: FS.xs, color: theme.primary, fontWeight: FW.bold, textAlign: AR ? 'right' : 'left' }}>
                   {tt('rs.355f48f2')}
                </Text>
              </TouchableOpacity>
            )}
          </NCard>
        ))}
      </NScroll>
    </View>
  );
}

// 2. WORKING HOURS EDITOR SCREEN
const DAY_DEFS = [
  { key: 'sunday', ar: 'الأحد', en: 'Sunday' },
  { key: 'monday', ar: 'الإثنين', en: 'Monday' },
  { key: 'tuesday', ar: 'الثلاثاء', en: 'Tuesday' },
  { key: 'wednesday', ar: 'الأربعاء', en: 'Wednesday' },
  { key: 'thursday', ar: 'الخميس', en: 'Thursday' },
  { key: 'friday', ar: 'الجمعة', en: 'Friday' },
  { key: 'saturday', ar: 'السبت', en: 'Saturday' },
];

export function WorkingHoursEditorScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { lang, t, t: tt } = useLang();
  const { user } = useAuth();
  const { show } = useToast();
  const AR = lang === 'ar';

  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hours, setHours] = useState<any[]>([]);

  const load = useCallback(async () => {
    setLoading(true); setLoadErr(false);
    try {
      const res = await client.get('/provider/working-hours');
      const saved = Array.isArray(res.data) ? res.data : (Array.isArray(res.data?.hours) ? res.data.hours : null);
      if (saved && saved.length) {
        // Merge saved hours onto the canonical 7-day template
        setHours(DAY_DEFS.map((d) => {
          const s = saved.find((x: any) => x.day === d.key);
          return { day: d.key, open: s?.open || '08:00', close: s?.close || '22:00', closed: s ? !!s.closed : true };
        }));
      } else {
        // No saved schedule yet — start from an honest all-closed template
        setHours(DAY_DEFS.map((d) => ({ day: d.key, open: '08:00', close: '22:00', closed: true })));
      }
    } catch {
      setLoadErr(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const toggleDay = (idx: number) => {
    const updated = [...hours];
    updated[idx].closed = !updated[idx].closed;
    setHours(updated);
  };

  const setTime = (idx: number, field: 'open' | 'close', v: string) => {
    const clean = v.replace(/[^0-9:]/g, '').slice(0, 5);
    const updated = [...hours];
    updated[idx][field] = clean;
    setHours(updated);
  };

  // two digits each, as the server requires (HH:MM): "8:00" would be refused with a generic error
  const timeValid = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

  const handleSave = async () => {
    const bad = hours.find((h) => !h.closed && (!timeValid(h.open) || !timeValid(h.close)));
    if (bad) {
      show(tt('rs.43a4776e'), 'error');
      return;
    }
    setSaving(true);
    try {
      await client.put('/provider/working-hours', { hours });
      // the server files a change for the review team; the saved hours stay as they were until it is approved
      show(t('audit2.hours.sentForReview'), 'success');
      onBack();
    } catch (e: any) {
      const msg = e?.response?.data?.message;
      show(typeof msg === 'string' ? msg : (tt('rs.085858f5')), 'error');
    } finally {
      setSaving(false);
    }
  };

  const dayLabel = (key: string) => {
    const d = DAY_DEFS.find((x) => x.key === key);
    return AR ? d?.ar : d?.en;
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={tt('rs.4744a6e6')} onBack={onBack} />
      {loading ? (
        <View style={{ alignItems: 'center', paddingVertical: SP.huge }}>
          <ActivityIndicator size="large" color={theme.primary} />
        </View>
      ) : loadErr ? (
        <NEmpty
          icon="alert"
          title={tt('rs.a7f5ad00')}
          sub={tt('rs.baeab35e')}
          actionLabel={t('audit2.retry')}
          onAction={load}
        />
      ) : (
        <NScroll pad>
          {hours.map((item, idx) => (
            <NCard key={item.day} style={{ marginBottom: SP.sm }}>
              <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ alignItems: AR ? 'flex-end' : 'flex-start' }}>
                  <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text }}>{dayLabel(item.day)}</Text>
                  <Text style={{ fontSize: FS.xs, color: theme.textSub, marginTop: 2 }}>
                    {!item.closed ? `${item.open} - ${item.close}` : (tt('rs.345da4cf'))}
                  </Text>
                </View>
                <Switch value={!item.closed} onValueChange={() => toggleDay(idx)} trackColor={{ true: theme.primary }} />
              </View>
              {!item.closed && (
                <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginTop: SP.sm }}>
                  <View style={{ flex: 1 }}>
                    <NInput label={tt('rs.3615a8ba')} value={item.open} onChange={(v) => setTime(idx, 'open', v)} kbType="numeric" maxLen={5} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <NInput label={tt('rs.38d72e86')} value={item.close} onChange={(v) => setTime(idx, 'close', v)} kbType="numeric" maxLen={5} />
                  </View>
                </View>
              )}
            </NCard>
          ))}

          <NBtn label={tt('rs.964d07a6')} onPress={handleSave} loading={saving} disabled={saving} style={{ marginTop: SP.md }} />
          {user?.role === 'lab' && <LabSlotCapacityCard />}
          {user?.role === 'radiology' && <LabSlotCapacityCard kind="radiology" />}
        </NScroll>
      )}
    </View>
  );
}

// 3. SECURITY & 2FA MANAGEMENT SCREEN
export function SecurityManagementScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { lang, t, t: tt } = useLang();
  const { show } = useToast();
  const AR = lang === 'ar';

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const handleChangePassword = async () => {
    if (!oldPassword || !newPassword) {
      show(tt('rs.9b5e85e8'), 'error');
      return;
    }
    const strength = Validate.password(newPassword);
    if (!strength.valid) { show(AR ? strength.msgAr : strength.msgEn, 'error'); return; }
    try {
      await ProviderApi.changePassword(oldPassword, newPassword);
      show(tt('rs.ee6039b6'), 'success');
      setOldPassword(''); setNewPassword('');
    } catch (e: any) {
      const m = e?.response?.data?.message;
      const text = Array.isArray(m) ? m[0] : m;
      show(text === 'current_password_incorrect' || e?.response?.status === 401
        ? (t('audit2.security.currentWrong'))
        : (typeof text === 'string' && text ? text : (t('audit2.security.changeFailed'))), 'error');
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={t('audit2.security.title')} onBack={onBack} />
      <NScroll pad>
        <NCard style={{ marginBottom: SP.md }}>
          <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, marginBottom: SP.md, textAlign: AR ? 'right' : 'left' }}>
            {tt('rs.a11074f8')}
          </Text>
          <NInput placeholder={tt('rs.4f7044cf')} secure value={oldPassword} onChange={setOldPassword} />
          <View style={{ height: SP.sm }} />
          <NInput placeholder={tt('rs.10a7e435')} secure value={newPassword} onChange={setNewPassword} />
          <NBtn label={tt('rs.663b4854')} onPress={handleChangePassword} style={{ marginTop: SP.md }} />
        </NCard>

      </NScroll>
    </View>
  );
}

// 4. NOTIFICATIONS CENTER SCREEN
export function NotificationsCenterScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { lang, t, t: tt } = useLang();
  const AR = lang === 'ar';

  const [notifs, setNotifs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);

  const timeAgo = (d: any) => {
    if (!d) return '';
    const mins = Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 60000));
    if (mins < 1) return tt('qqcl.c6e7f43b');
    if (mins < 60) return tt('tpai.c4cf7a7d', { p1: String(mins) });
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return tt('tpai.3bbb8ec4', { p1: String(hrs) });
    return tt('tpai.52b35aad', { p1: String(Math.floor(hrs / 24)) });
  };

  const load = () => {
    setLoading(true);
    setLoadFailed(false);
    client.get('/provider/notifications')
      .then(res => {
        const data = res.data || {};
        setNotifs((data.items || []).map((n: any) => ({
          id: n.id || n._id,
          title: n.title_ar || n.title || '—',
          body: n.body_ar || n.body || n.message || '',
          time: timeAgo(n.createdAt || n.created_at),
          unread: !n.read,
        })));
        setUnreadCount(data.unread_count || 0);
      })
      .catch(() => { setNotifs([]); setLoadFailed(true); })
      .finally(() => setLoading(false));
  };

  const markRead = (id: string) => {
    setNotifs(prev => prev.map(n => (n.id === id ? { ...n, unread: false } : n)));
    setUnreadCount(c => Math.max(0, c - 1));
    client.post(`/provider/notifications/${encodeURIComponent(id)}/read`, {}).catch(() => load());
  };

  // A5-C8: mark-all-read — the endpoint existed and the (unmounted) shared NotificationsCenter
  // had the action, but this mounted screen offered only per-item reads.
  const markAllRead = () => {
    setNotifs(prev => prev.map(n => ({ ...n, unread: false })));
    setUnreadCount(0);
    client.post('/provider/notifications/read-all', {}).catch(() => load());
  };

  useEffect(() => { load(); }, []);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={tt('realScreens.notificationsCenterTitle', { p1: unreadCount ? ` (${unreadCount})` : '' })} onBack={onBack} />
      <NScroll pad>
        {!loading && unreadCount > 0 && (
          <TouchableOpacity onPress={markAllRead} style={{ alignSelf: AR ? 'flex-start' : 'flex-end', marginBottom: SP.md }}>
            <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.primary }}>{tt('notifications.markAllRead')}</Text>
          </TouchableOpacity>
        )}
        {loading && <Text style={{ textAlign: 'center', color: theme.textSub, marginVertical: SP.xl }}>{tt('rs.9f789a2a')}</Text>}
        {!loading && loadFailed && notifs.length === 0 && (
          <NEmpty title={t('audit2.notifications.loadFailed')} actionLabel={t('audit2.retry')} onAction={load} icon="bell" />
        )}
        {!loading && !loadFailed && notifs.length === 0 && (
          <NCard style={{ alignItems: 'center', paddingVertical: SP.xxl }}>
            <Text style={{ color: theme.textSub }}>{tt('rs.05fc462b')}</Text>
          </NCard>
        )}
        {notifs.map(n => (
          <NCard key={n.id} onPress={n.unread ? () => markRead(n.id) : undefined} style={{ marginBottom: SP.sm, borderStartWidth: 4, borderStartColor: n.unread ? theme.primary : theme.border }}>
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text }}>{n.title}</Text>
              <Text style={{ fontSize: 10, color: theme.textSub }}>{n.time}</Text>
            </View>
            <Text style={{ fontSize: FS.sm, color: theme.textSub, marginTop: 4, textAlign: AR ? 'right' : 'left' }}>{n.body}</Text>
          </NCard>
        ))}
      </NScroll>
    </View>
  );
}

// 5. SUPPORT TICKETS SCREEN
export function TechnicalSupportTicketsScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { lang, t: tt } = useLang();
  const { show } = useToast();
  const AR = lang === 'ar';

  const [message, setMessage] = useState('');
  const [subject, setSubject] = useState('');
  const [sending, setSending] = useState(false);

  const handleSubmit = async () => {
    if (!subject || !message) {
      show(tt('rs.73ab1ad5'), 'error');
      return;
    }
    setSending(true);
    try {
      await client.post('/support/tickets', { subject: subject.trim(), message: message.trim() });
      show(tt('rs.4c23fe2d'), 'success');
      setSubject(''); setMessage('');
      onBack();
    } catch (e: any) {
      const msg = e?.response?.data?.message;
      show(typeof msg === 'string' ? msg : (tt('rs.bade3726')), 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={tt('rs.6ff8f0aa')} onBack={onBack} />
      <NScroll pad>
        <NCard style={{ marginBottom: SP.md }}>
          <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>
             {tt('rs.39c607e3')}
          </Text>
          <NInput placeholder={tt('rs.1ea2a2c7')} value={subject} onChange={setSubject} />
          <View style={{ height: SP.sm }} />
          <NInput placeholder={tt('rs.36c03e8b')} value={message} onChange={setMessage} />
          <NBtn label={tt('rs.09ddd321')} onPress={handleSubmit} loading={sending} disabled={sending} style={{ marginTop: SP.md }} />
        </NCard>

        <NCard>
          <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>
             {tt('rs.e3bad67f')}
          </Text>
          <Text style={{ fontSize: FS.sm, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>
            {tt('rs.6a60e2db')}
          </Text>
        </NCard>
      </NScroll>
    </View>
  );
}
