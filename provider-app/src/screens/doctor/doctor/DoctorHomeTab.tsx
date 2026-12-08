import { runOnce, serverMessage } from '../../../utils/singleFlight';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { io } from 'socket.io-client';
import { AppointmentStatus } from '../../../types/contracts';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet,
 Animated, FlatList, Alert, Dimensions, Platform, Modal, TextInput,
 RefreshControl, Switch, ActivityIndicator, KeyboardAvoidingView, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, useLang, useAuth, useToast } from '../../../context';
import DateTimePicker from '@react-native-community/datetimepicker';
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import {
 NBtn, NCard, NInput, NStatCard, NAvatar, NBadge,
 NHeader, NScroll, NSheet, NSearch, NToggle, NSettingsRow,
 NSecHeader, NConfirm, NEmpty, NSkeleton, NOnlineToggle,
 NBottomNav, NDivider, NPriceInput, NProfileImageUploader
} from '../../../components/ui';
import { I, IBg } from '../../../components/icons';
import { SP, R, FS, FW, API_BASE, C } from '../../../constants';
import { buildHeaders, Vault, SK } from '../../../security/Security';
import client from '../../../api/client';
import { useServicesCatalog, getInsuranceCatalog, useSpecialtiesCatalog } from '../../../api/catalogs';
import { VideoCallRoom } from '../../shared/VideoCallRoom';
import { InsuranceRequestsScreen } from '../../shared/InsuranceRequestsScreen';
import { WithdrawalWorkflow, MedicalJobsScreen, MedicalDrugIndexScreen, InsuranceConfigScreen, GlobalSystemSettings, ChatSystem, MediaConfigScreen } from '../../shared/SharedScreens';
import { DoctorStatsRow } from '../components/DoctorStatsRow';
import { DoctorUrgentRequests } from '../components/DoctorUrgentRequests';
import { DoctorInstantRequests, type InstantRequest } from '../components/DoctorInstantRequests';
import { DoctorQueueList } from '../components/DoctorQueueList';
import { FacilityInvitationsScreen } from '../FacilityInvitationsScreen';
import {
 PromotionsDashboard, CreateCampaignScreen, 
 SubscriptionsAdsScreen, AffiliatePortal, ReputationHub,
 LiveOrderAlarmModal, CrmHub, RevenueInsights, AiMedicalCopilot,
 SmartOutboundReferralNetwork
} from '../../shared/BlueprintScreens';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { tokens } from '../../../theme/tokens';
import { Stack, VirtualWaitingRoomScreen, styles } from './_shared';
import { RequestTestScreen } from './RequestTestScreen';
import { EPrescriptionScreen } from './EPrescriptionScreen';
import { SickLeaveScreen } from './SickLeaveScreen';
import { MedicalReportScreen } from './MedicalReportScreen';
import { ReferralScreen } from './ReferralScreen';
import { DoctorAvailabilityScreen } from './DoctorAvailabilityScreen';
import { DoctorServiceManagementScreen } from './DoctorServiceManagementScreen';
import { CertificatesConfigScreen } from '../../shared/SharedScreens';
import { PreVisitChatScreen } from './PreVisitChatScreen';
import { InboundMedicalReportsScreen } from './InboundMedicalReportsScreen';
import { DoctorSettingsTab } from './DoctorSettingsTab';
import { PatientFileScreen } from './PatientFileScreen';

// ══════════════════════════════════════════════════════════════════════════════
// HOME TAB
// ══════════════════════════════════════════════════════════════════════════════
export function DoctorHomeTab({ onNavigate, onTriggerAlarm }: { onNavigate: (s: string, p?: any) => void; onTriggerAlarm: () => void }) {
 const insets = useSafeAreaInsets();
 const { theme } = useTheme();
 const { lang, t: tt } = useLang();
 const { user, toggleOnline } = useAuth();
 const AR = lang === 'ar';
 const [refreshing, setRefreshing] = useState(false);
 const [requests, setRequests] = useState<any[]>([]);
 const [instantRequests, setInstantRequests] = useState<InstantRequest[]>([]);
 const [todayApts, setTodayApts] = useState<any[]>([]);
 const [stats, setStats] = useState({ todayCount: 0, revenue: 0, pendingCount: 0 });
 const [error, setError] = useState(false);
 const { show } = useToast();

 const [sound, setSound] = useState<AudioPlayer | null>(null);
 const [insuranceModalReq, setInsuranceModalReq] = useState<any>(null);
 const [approvalStatus, setApprovalStatus] = useState('كلية');
 const [patientCopay, setPatientCopay] = useState('');
 const [insuranceCoverage, setInsuranceCoverage] = useState('');
 const [approvalCode, setApprovalCode] = useState('');

  function playRingtone() {
    try {
      const player = createAudioPlayer(require('../../../assets/audio/rad_dispatch_alert.mp3'));
      player.loop = true;
      setSound(player);
      player.play();
      setTimeout(() => { player.pause(); }, 45000);
    } catch (e) {
      console.warn("Could not play ringtone", e);
    }
  }

  function stopRingtone() {
    if (sound) { sound.pause(); sound.remove(); setSound(null); }
  }

  useEffect(() => {
    return sound ? () => { sound.remove(); } : undefined;
  }, [sound]);

  // the queue reader is defined below; the socket effect reaches the latest one through this ref
  const fetchQueueRef = useRef<() => void>(() => {});
  useEffect(() => {
    let socketInstance: any = null;
    let presence: any = null;
    let disposed = false;
    if (user?.id) {
      const cleanUrl = API_BASE.replace('/api', '').replace('/v1', '');
      (async () => {
        if (disposed) return;
        const token = await Vault.get(SK.ACCESS);
        if (disposed || !token) return;
        socketInstance = io(cleanUrl, {
          transports: ['websocket'],
          auth: { token, client: 'provider-app' },
        });
        socketInstance.on('connect', () => socketInstance?.emit('joinProviderRoom', user.id));
        // P14.21: an urgent request emitted while the socket was down is not replayed; after a reconnect the queue is read
        // again from the server, so nothing that arrived in the gap is missed.
        socketInstance.io.on('reconnect', () => fetchQueueRef.current());
        presence = setInterval(() => { try { socketInstance?.connected && socketInstance.emit('presence:heartbeat'); } catch {} }, 20000);
        socketInstance.on('incoming_urgent_request', (payload: any) => {
          setRequests(prev => [payload, ...prev]);
          playRingtone();
          onTriggerAlarm();
        });
      })();
      return () => { disposed = true; if (presence) clearInterval(presence); if (socketInstance) socketInstance.disconnect(); };
    }
    return () => { disposed = true; if (presence) clearInterval(presence); if (socketInstance) socketInstance.disconnect(); };
  }, [user?.id]);

 const fetchQueue = useCallback(async () => {
 setError(false);
 try {
	const resIncoming = await client.get('/provider/jobs/queue?status=incoming&kind=consultation');
	setRequests((resIncoming.data || []).map((x: any) => ({
	id: x.id, kind: x.kind || 'consultation', patient: x.patient_name || (tt('dochome.0f5f86ee')),
        age: x.patient_age ?? x.age ?? null, type: x.service_type || 'video', price: x.total ?? x.price ?? 0,
        time: x.scheduled_at ? new Date(x.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : (tt('dochome.46748786')),
        avatar: '', complaint: x.title_ar || '', insurance: x.insurance_provider || 'Cash',
        paid: String(x.payment_status || '').toLowerCase() === 'paid', urgent: !!x.is_urgent,
         policyClass: x.policy_class || null, nationalId: x.national_id || null, dob: x.dob || null
  })));

 const resToday = await client.get('/provider/jobs/queue?status=active');
 // Needs-review issue 1150: "Today's schedule" keeps only today's visits (and active ones with no time yet).
 const todayKey = new Date().toDateString();
 setTodayApts((resToday.data || []).filter((x: any) => !x.scheduled_at || new Date(x.scheduled_at).toDateString() === todayKey).map((x: any) => ({
 id: x.id, patient: x.patient_name || (tt('dochome.0f5f86ee')),
     type: x.service_type || 'video', time: x.scheduled_at ? new Date(x.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : (tt('dochome.46748786')),
     status: x.status || 'confirmed', price: x.total ?? x.price ?? 0, insurance: x.insurance_provider || 'Cash',
     age: x.patient_age ?? x.age ?? null, avatar: ''
 })));

 const resStats = await client.get('/provider/stats/today');
 if (resStats.data) setStats(resStats.data);
	 } catch (err) {
	  // Keep the prior data out of the way and expose a retryable error state.
	  setError(true);
	  show(tt('dochome.a79dfec7'), 'error');
	 }
 }, [AR]);

 fetchQueueRef.current = () => { void fetchQueue(); };
 useEffect(() => { fetchQueue(); }, [fetchQueue]);

 // A2-6: instant-consult broadcasts (GET /doctors/instant-requests) live for ~3 minutes and no socket event
 // announces them, so while the doctor is online the list is polled; the backend answers [] while offline.
 const fetchInstant = useCallback(async () => {
   if (!user?.isOnline) { setInstantRequests([]); return; }
   try {
     const res = await client.get('/doctors/instant-requests');
     setInstantRequests(Array.isArray(res.data) ? res.data : []);
   } catch { /* keep the last known list; the next poll or refresh retries */ }
 }, [user?.isOnline]);

 useEffect(() => {
   void fetchInstant();
   if (!user?.isOnline) return;
   const poll = setInterval(() => { void fetchInstant(); }, 20000);
   return () => clearInterval(poll);
 }, [fetchInstant]);

 const handleAcceptInstant = (req: InstantRequest) => runOnce(`instant-accept:${req.id}`, async () => {
   try {
     await client.post(`/doctors/instant-requests/${req.id}/accept`);
     setInstantRequests(prev => prev.filter(r => r.id !== req.id));
     show(tt('instant.accepted'), 'success');
     stopRingtone();
     fetchQueue();
   } catch (e) { show(serverMessage(e, tt('instant.actionFailed')), 'error'); void fetchInstant(); }
 });

 const handleDeclineInstant = (req: InstantRequest) => runOnce(`instant-decline:${req.id}`, async () => {
   try {
     await client.post(`/doctors/instant-requests/${req.id}/decline`);
     setInstantRequests(prev => prev.filter(r => r.id !== req.id));
     show(tt('instant.declined'), 'info');
   } catch (e) { show(serverMessage(e, tt('instant.actionFailed')), 'error'); void fetchInstant(); }
 });

 const onRefresh = async () => { setRefreshing(true); await fetchQueue(); void fetchInstant(); setRefreshing(false); };

	const handleAccept = (req: any) => runOnce(`accept:${req.id}`, async () => {
	try {
	await client.post(`/provider/jobs/${req.kind || 'consultation'}/${req.id}/accept`);
 setRequests(prev => prev.filter(r => r.id !== req.id));
 show(tt('dochome.af4287cf'), 'success');
 fetchQueue();
 stopRingtone();
 } catch (e) { show(serverMessage(e, tt('dochome.d86da682')), 'error'); fetchQueue(); }
 });

	const handleReject = (req: any) => runOnce(`reject:${req.id}`, async () => {
	try {
	await client.post(`/provider/jobs/${req.kind || 'consultation'}/${req.id}/reject`);
 setRequests(prev => prev.filter(r => r.id !== req.id));
 show(tt('dochome.91447f9b'), 'info');
 stopRingtone();
 } catch (e) { show(serverMessage(e, tt('dochome.71bdc228')), 'error'); fetchQueue(); }
 });

 const submitInsuranceGatekeeper = async () => {
   if (!approvalCode.trim() || !patientCopay.trim()) {
     show(tt('dochome.589c12ea'), 'error');
     return;
   }
   try {
     await client.post(`/provider/jobs/consultation/${insuranceModalReq.id}/insurance`, {
       // the server reads approvalStatus (APPROVED / PARTIAL / REJECTED); without it every submission was stored as PENDING
       approvalStatus: ({ 'كلية': 'APPROVED', 'جزئية': 'PARTIAL', 'مرفوضة': 'REJECTED' } as Record<string, string>)[approvalStatus] || 'PENDING',
       status: approvalStatus, copay: parseFloat(patientCopay), coverage: parseFloat(insuranceCoverage || '0'), approval_code: approvalCode
     });
     setInsuranceModalReq(null);
     show(tt('dochome.164b3ac1'), 'success');
     fetchQueue();
   } catch (err) {
     show(serverMessage(err, tt('dochome.59ded760')), 'error');
   }
 };

 return (
 <View style={{ flex: 1, backgroundColor: theme.bg }}>
 <NHeader title={tt('dochome.17c4ca45')} right={
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, alignItems: 'center' }}>
 <TouchableOpacity onPress={onTriggerAlarm} style={{ padding: SP.xs }}>
 <I name="bell" size={24} color={theme.text} />
 </TouchableOpacity>
 <NOnlineToggle value={!!user?.isOnline} onToggle={toggleOnline} />
 </View>
 } />

 <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.primary} />}
 contentContainerStyle={{ padding: SP.md, paddingBottom: 100 }}>
 
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: SP.md, marginBottom: SP.lg }}>
 <NStatCard icon="" label={tt('dochome.2cd3bf29')} value={String(stats.todayCount)} color={theme.primary} style={{ width: '47%' }} />
 <NStatCard icon="" label={tt('dochome.02688a0f')} value={String(stats.pendingCount)} color={tokens.warning} style={{ width: '47%' }} />
 </View>

 {error && (
   <NCard style={{ alignItems: 'center', padding: SP.xxl, marginBottom: SP.lg, borderColor: theme.danger }}>
     <Text style={{ color: theme.danger, textAlign: 'center', marginBottom: SP.md }}>{tt('dochome.f6762698')}</Text>
     <NBtn label={tt('dochome.cf333076')} onPress={fetchQueue} size="sm" />
   </NCard>
 )}

 <DoctorInstantRequests requests={instantRequests} onAccept={handleAcceptInstant} onDecline={handleDeclineInstant} />

<NSecHeader title={tt('dochome.02688a0f')} action={tt('dochome.7ebaf022')} onAction={() => onNavigate('schedule')} />

 {requests.length === 0 ? (
 <NCard style={{ alignItems: 'center', padding: SP.xxl, marginBottom: SP.lg }}>
 <Text style={{ color: theme.textSub, textAlign: 'center' }}>{tt('dochome.7606e14e')}</Text>
 </NCard>
 ) : (
 requests.map(req => {
   const isOnline = req.type === 'video' || req.type === 'online';
   const isClinic = req.type === 'clinic';
   const typeDot = isOnline ? tokens.error : isClinic ? tokens.info : tokens.success;
   const typeLabel = isOnline ? 'استشارة أونلاين' : isClinic ? 'حجز عيادة' : 'زيارة منزلية';
   
   const isCashOnline = req.insurance === 'Cash' && req.paid;
   const isCashClinic = req.insurance === 'Cash' && !req.paid;
   const paymentIcon = isCashOnline ? 'card' : isCashClinic ? 'wallet' : 'shield';
   const paymentLabel = isCashOnline ? 'كاش - مدفوع أونلاين' : isCashClinic ? 'كاش - الدفع بالعيادة' : `تأمين طبي: ${req.insurance}`;

   return (
 <NCard key={req.id} style={{ marginBottom: SP.md }} accent={req.urgent ? tokens.error : undefined}>
 {req.urgent && <NBadge label={tt('dochome.faeffb93')} variant="danger" style={{ marginBottom: SP.sm }} />}
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginBottom: SP.md }}>
 <NAvatar name={req.patient} size={48} />
 <View style={{ flex: 1 }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left' }}>{req.patient}</Text>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: 4, marginTop: 2 }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: typeDot }} /><Text style={{ fontSize: FS.xs, color: theme.textSub, fontWeight: FW.bold }}>{typeLabel}</Text></View>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: 4, marginTop: 2 }}><I name={paymentIcon} size={12} color={theme.textSub} /><Text style={{ fontSize: FS.xs, color: theme.textSub }}>{paymentLabel}</Text></View>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: 4, marginTop: 2 }}><I name="clock" size={12} color={theme.primary} /><Text style={{ fontSize: FS.xs, color: theme.primary }}>{req.time}</Text></View>
 </View>
 </View>

 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: SP.md, flexWrap: 'wrap', gap: SP.sm }}>
 <NBtn label={tt('dochome.8a223f36')} variant="secondary" size="sm" full={false} style={{ paddingHorizontal: SP.lg }}
 onPress={() => handleReject(req)} />

	 {isCashClinic ? (
	   <NBtn label={tt('dochome.e3b60bcd')} size="sm" full={false} style={{ paddingHorizontal: SP.xl }} onPress={() => handleAccept(req)} />
	 ) : req.insurance !== 'Cash' ? (
   <NBtn label={tt('dochome.e275a8dc')} size="sm" full={false} onPress={() => setInsuranceModalReq(req)} />
 ) : (
   <NBtn label={tt('dochome.e3b60bcd')} size="sm" full={false} style={{ paddingHorizontal: SP.xl }} onPress={() => handleAccept(req)} />
 )}
 </View>
 </NCard>
 );
 })
 )}

 <View style={{ marginTop: SP.lg }}>
 <NSecHeader title={tt('dochome.24ce7927')} action={tt('dochome.181c90de')} onAction={() => onNavigate('schedule')} />
 </View>

 {todayApts.length === 0 ? (
 <NCard style={{ alignItems: 'center', padding: SP.xxl }}><Text style={{ color: theme.textSub, textAlign: 'center' }}>{tt('dochome.eb7b7f4c')}</Text></NCard>
 ) : (
 todayApts.map(apt => (
 <TouchableOpacity key={apt.id} onPress={() => onNavigate('consultation', apt)} style={{ padding: SP.md, backgroundColor: theme.card, borderRadius: R.md, marginBottom: SP.sm, flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md }}>
 <Text style={{ fontSize: FS.md, color: theme.text }}>{apt.patient} - {apt.time}</Text>
 </TouchableOpacity>
 ))
 )}

 <View style={{ marginTop: SP.lg }}>
 <NSecHeader title={tt('dochome.93512caa')} />
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, flexWrap: 'wrap' }}>
   <TouchableOpacity 
     onPress={() => onNavigate('medical_jobs')}
     style={{ flex: 1, backgroundColor: theme.primary, borderRadius: R.md, padding: SP.lg, alignItems: 'center' }}>
     <I name="profile" size={32} color={C.white} />
     <Text style={{ color: C.white, fontWeight: FW.bold, marginTop: SP.sm, textAlign: 'center' }}>
       {tt('dochome.ebb9f1de')}
     </Text>
   </TouchableOpacity>
   <TouchableOpacity 
     onPress={() => onNavigate('drug_index')}
     style={{ flex: 1, backgroundColor: theme.info, borderRadius: R.md, padding: SP.lg, alignItems: 'center' }}>
     <I name="document" size={32} color={C.white} />
     <Text style={{ color: C.white, fontWeight: FW.bold, marginTop: SP.sm, textAlign: 'center' }}>
       {tt('dochome.2a8aa329')}
     </Text>
   </TouchableOpacity>
   <TouchableOpacity 
     onPress={() => onNavigate('inbound_reports')}
     style={{ width: '100%', backgroundColor: theme.success, borderRadius: R.md, padding: SP.lg, alignItems: 'center', marginTop: SP.sm }}>
     <I name="folder" size={32} color={C.white} />
     <Text style={{ color: C.white, fontWeight: FW.bold, marginTop: SP.sm, textAlign: 'center' }}>
       {tt('dochome.795a57dd')}
     </Text>
   </TouchableOpacity>
 </View>
 </View>

 </ScrollView>

 {/* Gatekeeper Modal */}
 <NSheet visible={!!insuranceModalReq} onClose={() => setInsuranceModalReq(null)} title={tt('dochome.c01296e2')} height={700}>
  <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }} keyboardVerticalOffset={100}>
  <ScrollView style={{ padding: SP.md }} contentContainerStyle={{ paddingBottom: 100 }} keyboardShouldPersistTaps="handled">
  <NCard style={{ marginBottom: SP.md, backgroundColor: theme.primaryLight, borderColor: theme.primary, borderWidth: 1 }}>
  <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.primary, textAlign: AR ? 'right' : 'left', marginBottom: 4 }}>
  {tt('dochome.98a9ddda')} {insuranceModalReq?.patient}
  </Text>
  <View style={{ flexDirection: AR ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: SP.md, marginTop: SP.xs }}>
    <View style={{ width: '45%' }}>
      <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>{tt('dochome.63b8737f')}</Text>
      <Text style={{ fontSize: FS.sm, color: theme.text, textAlign: AR ? 'right' : 'left', fontWeight: FW.bold }}>{insuranceModalReq?.nationalId}</Text>
    </View>
    <View style={{ width: '45%' }}>
      <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>{tt('dochome.5047f852')}</Text>
      <Text style={{ fontSize: FS.sm, color: theme.text, textAlign: AR ? 'right' : 'left', fontWeight: FW.bold }}>{insuranceModalReq?.dob}</Text>
    </View>
    <View style={{ width: '45%' }}>
      <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>{tt('dochome.a05b26f7')}</Text>
      <Text style={{ fontSize: FS.sm, color: theme.text, textAlign: AR ? 'right' : 'left', fontWeight: FW.bold }}>{insuranceModalReq?.insurance}</Text>
    </View>
    <View style={{ width: '45%' }}>
      <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>{tt('dochome.6af2645c')}</Text>
      <Text style={{ fontSize: FS.sm, color: theme.text, textAlign: AR ? 'right' : 'left', fontWeight: FW.bold }}>{insuranceModalReq?.policyClass}</Text>
    </View>
  </View>
  <View style={{ marginTop: SP.sm, paddingTop: SP.sm, borderTopWidth: 1, borderTopColor: 'rgba(0,0,0,0.1)' }}>
    <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>{tt('dochome.98cd5074')}</Text>
    <Text style={{ fontSize: FS.sm, color: theme.text, textAlign: AR ? 'right' : 'left', fontWeight: FW.bold, marginTop: 2 }}>{insuranceModalReq?.complaint || (tt('dochome.5781b731'))}</Text>
  </View>
  </NCard>
  <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.text, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>{tt('dochome.f5a0b582')}</Text>
  <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.sm, marginBottom: SP.lg }}>
  {['كلية', 'جزئية', 'مرفوضة'].map(s => (
  <TouchableOpacity key={s} onPress={() => setApprovalStatus(s)} style={{ flex: 1, padding: SP.md, borderRadius: R.md, backgroundColor: approvalStatus === s ? theme.primary : theme.surface2, alignItems: 'center' }}>
  <Text style={{ color: approvalStatus === s ? '#FFF' : theme.text }}>{s}</Text>
  </TouchableOpacity>
  ))}
  </View>
  <NInput label={tt('dochome.23442efb')} value={patientCopay} onChange={setPatientCopay} kbType="numeric" placeholder={tt('phx.bf247b86')} icon="" />
  <NInput label={tt('dochome.003ba72d')} value={insuranceCoverage} onChange={setInsuranceCoverage} kbType="numeric" placeholder={tt('phx.4ba18ea7')} icon="" />
  <NInput label={tt('dochome.99ba8875')} value={approvalCode} onChange={setApprovalCode} placeholder={tt('phx.94261ea5')} icon="" />
  <NBtn label={tt('dochome.214ba4e3')} onPress={submitInsuranceGatekeeper} style={{ marginTop: SP.md, marginBottom: SP.xxl }} />
  </ScrollView>
  </KeyboardAvoidingView>
  </NSheet>
 </View>
 );
}
