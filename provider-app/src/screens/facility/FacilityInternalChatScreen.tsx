import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, ScrollView, TextInput } from 'react-native';
import { useTheme, useLang, useToast, useAuth } from '../../context';
import { NHeader, NCard, NScroll } from '../../components/ui';
import { I } from '../../components/icons';
import { SP, FS, FW, R, C } from '../../constants';
import client from '../../api/client';

export function FacilityInternalChatScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { lang, t: tt } = useLang();
  const { show } = useToast();
  const { user } = useAuth();
  const AR = lang === 'ar';

  const [activeChat, setActiveChat] = useState<string | null>(null);
  const [channels, setChannels] = useState<any[]>([]);
  const [messages, setMessages] = useState<any[]>([]);
  const [inputText, setInputText] = useState('');
  // FAC-12: channel creation state (name + staff selection).
  const [creating, setCreating] = useState(false);
  const [channelName, setChannelName] = useState('');
  const [staff, setStaff] = useState<any[]>([]);
  const [picked, setPicked] = useState<string[]>([]);

  const loadChannels = () => {
    client.get('/chat/threads')
      .then(res => {
        const list = Array.isArray(res.data) ? res.data : (res.data?.threads || []);
        // FAC-12: this is the facility's INTERNAL chat — only group threads are internal
        // channels. Direct/booking threads (patient conversations) do not belong here, and
        // the unread badge reads the thread's real per-participant unread_counts instead of
        // the hardcoded 0 it used to show.
        setChannels(list.filter((t: any) => t.type === 'group').map((t: any) => ({
          id: t.id,
          name: t.name || (tt('rras.4ab8e3e4')),
          lastMessage: t.last_message || '',
          unread: (user?.id && t.unread_counts?.[user.id]) || 0,
        })));
      })
      .catch(() => setChannels([]));
  };

  useEffect(() => { loadChannels(); }, [AR]);

  const openChannel = (id: string) => {
    setActiveChat(id);
    // Opening a channel marks it read server-side and clears the local badge.
    client.post(`/chat/threads/${id}/read`).catch(() => undefined);
    setChannels(prev => prev.map(c => (c.id === id ? { ...c, unread: 0 } : c)));
  };

  const startCreate = () => {
    setCreating(true);
    setChannelName('');
    setPicked([]);
    client.get('/hospital/staff')
      .then(res => {
        const list = Array.isArray(res.data) ? res.data : [];
        setStaff(list.map((x: any) => ({ id: x.id || x._id, name: x.full_name })).filter((x: any) => x.id && x.id !== user?.id));
      })
      .catch(() => setStaff([]));
  };

  const createChannel = async () => {
    if (!channelName.trim() || picked.length === 0) { show(tt('internalChat.pickStaff'), 'error'); return; }
    try {
      await client.post('/chat/threads/group', { name: channelName.trim(), participant_ids: picked });
      setCreating(false);
      loadChannels();
      show(tt('internalChat.created'), 'success');
    } catch (e) {
      show(tt('rras.09f35c0e'), 'error');
    }
  };

  useEffect(() => {
    if (activeChat) {
      client.get(`/chat/threads/${activeChat}/messages`)
        .then(res => {
          const list = Array.isArray(res.data) ? res.data : (res.data?.messages || []);
          setMessages(list.map((m: any) => ({
            id: m.id,
            sender: m.sender_id === user?.id ? (tt('rras.1d7e0449')) : (m.sender_role || '—'),
            text: m.body || m.text || '',
            time: m.createdAt ? new Date(m.createdAt).toLocaleTimeString(AR ? 'ar-SA-u-ca-gregory' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : '',
            isMe: m.sender_id === user?.id,
          })));
        })
        .catch(() => setMessages([]));
    }
  }, [activeChat, AR]);

  const handleSend = async () => {
    if (!inputText.trim() || !activeChat) return;
    try {
      await client.post(`/chat/threads/${activeChat}/messages`, { body: inputText, type: 'text' });
      setMessages([...messages, { id: 'm-' + Date.now(), sender: tt('rras.1d7e0449'), text: inputText, time: tt('qqaq.c6e7f43b'), isMe: true }]);
      setInputText('');
    } catch (e) {
      show(tt('rras.09f35c0e'), 'error');
    }
  };

  if (activeChat) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <NHeader title={channels.find(c => c.id === activeChat)?.name || (tt('rras.4ab8e3e4'))} onBack={() => setActiveChat(null)} />
        <NScroll pad>
          {messages.map(msg => (
            <View key={msg.id} style={{ 
              alignSelf: msg.isMe ? 'flex-end' : 'flex-start',
              backgroundColor: msg.isMe ? theme.primary : theme.surface2,
              padding: SP.md, borderRadius: R.md, marginBottom: SP.sm, maxWidth: '80%'
            }}>
              {!msg.isMe && <Text style={{ fontSize: FS.xs, fontWeight: FW.bold, color: theme.textSub, marginBottom: 4, textAlign: AR ? 'right' : 'left' }}>{msg.sender}</Text>}
              <Text style={{ fontSize: FS.sm, color: msg.isMe ? '#FFF' : theme.text, textAlign: AR ? 'right' : 'left' }}>{msg.text}</Text>
              <Text style={{ fontSize: 10, color: msg.isMe ? 'rgba(255,255,255,0.7)' : theme.textSub, marginTop: 4, textAlign: AR ? 'right' : 'left' }}>{msg.time}</Text>
            </View>
          ))}
        </NScroll>
        <View style={{ padding: SP.md, backgroundColor: theme.surface, borderTopWidth: 1, borderTopColor: theme.border, flexDirection: AR ? 'row-reverse' : 'row', gap: SP.sm }}>
          <TextInput 
            style={{ flex: 1, backgroundColor: theme.bg, borderRadius: R.full, paddingHorizontal: SP.lg, paddingVertical: SP.sm, color: theme.text, textAlign: AR ? 'right' : 'left' }}
            placeholder={tt('rras.23f80879')}
            placeholderTextColor={theme.textSub}
            value={inputText}
            onChangeText={setInputText}
          />
          <TouchableOpacity onPress={handleSend} style={{ width: 60, height: 44, borderRadius: R.full, backgroundColor: theme.primary, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: C.white, fontWeight: FW.bold }}>{tt('rras.ad89df6b')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={tt('rras.5ce4f434')} onBack={onBack} />
      
      <NScroll pad>
        <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, marginBottom: SP.lg, textAlign: AR ? 'right' : 'left' }}>
          {tt('rras.be78e71d')}
        </Text>

        {/* FAC-12: channel creation (POST /chat/threads/group existed; this screen had no way to create one). */}
        {!creating ? (
          <TouchableOpacity onPress={startCreate} style={{ marginBottom: SP.lg }}>
            <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.primary, textAlign: AR ? 'right' : 'left' }}>{tt('internalChat.newChannel')}</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ marginBottom: SP.lg, gap: SP.sm }}>
            <TextInput
              style={{ backgroundColor: theme.surface2, borderRadius: R.md, paddingHorizontal: SP.md, paddingVertical: SP.sm, color: theme.text, textAlign: AR ? 'right' : 'left' }}
              placeholder={tt('internalChat.channelName')}
              placeholderTextColor={theme.textSub}
              value={channelName}
              onChangeText={setChannelName}
            />
            {staff.map(member => {
              const on = picked.includes(member.id);
              return (
                <TouchableOpacity key={member.id} onPress={() => setPicked(prev => (on ? prev.filter(x => x !== member.id) : [...prev, member.id]))}>
                  <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.xs }}>
                    {on ? <I name="check" size={FS.sm} color={theme.primary} /> : null}
                    <Text style={{ fontSize: FS.sm, color: on ? theme.primary : theme.text, fontWeight: on ? FW.bold : FW.reg, textAlign: AR ? 'right' : 'left' }}>
                      {member.name}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md }}>
              <TouchableOpacity onPress={createChannel}>
                <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.primary }}>{tt('internalChat.create')}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setCreating(false)}>
                <Text style={{ fontSize: FS.sm, color: theme.textSub }}>{tt('internalChat.cancel')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {channels.map(ch => (
          <TouchableOpacity key={ch.id} onPress={() => openChannel(ch.id)}>
            <NCard style={{ marginBottom: SP.md, flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md }}>
              <View style={{ width: 50, height: 50, borderRadius: R.full, backgroundColor: theme.primaryLight, alignItems: 'center', justifyContent: 'center' }}>
                <I name="chat" size={20} color={theme.textSub} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left' }}>{ch.name}</Text>
                <Text style={{ fontSize: FS.xs, color: theme.textSub, marginTop: 4, textAlign: AR ? 'right' : 'left' }} numberOfLines={1}>{ch.lastMessage}</Text>
              </View>
              {ch.unread > 0 && (
                <View style={{ backgroundColor: theme.danger, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: C.white, fontSize: 12, fontWeight: FW.bold }}>{ch.unread}</Text>
                </View>
              )}
            </NCard>
          </TouchableOpacity>
        ))}
      </NScroll>
    </View>
  );
}
