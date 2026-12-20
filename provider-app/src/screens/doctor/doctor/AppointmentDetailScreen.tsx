import React, { useState, useRef, useEffect, useCallback } from 'react';
import { io } from 'socket.io-client';
import { AppointmentStatus } from '../../../types/contracts';
import { isVisitedStatus } from './medicalOrderLogic';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet,
 Animated, FlatList, Alert, Dimensions, Platform, Modal, TextInput,
 RefreshControl, Switch, ActivityIndicator, KeyboardAvoidingView, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, useLang, useAuth, useToast } from '../../../context';
import DateTimePicker from '@react-native-community/datetimepicker';
import {
 NBtn, NCard, NInput, NStatCard, NAvatar, NBadge,
 NHeader, NScroll, NSheet, NSearch, NToggle, NSettingsRow,
 NSecHeader, NConfirm, NEmpty, NSkeleton, NOnlineToggle,
 NBottomNav, NDivider, NPriceInput, NProfileImageUploader
} from '../../../components/ui';
import { I, IBg } from '../../../components/icons';
import { SP, R, FS, FW, API_BASE } from '../../../constants';
import { buildHeaders, Vault, SK } from '../../../security/Security';
import client from '../../../api/client';
import { useServicesCatalog, getInsuranceCatalog, useSpecialtiesCatalog } from '../../../api/catalogs';
import { VideoCallRoom } from '../../shared/VideoCallRoom';
import { InsuranceRequestsScreen } from '../../shared/InsuranceRequestsScreen';
import { WithdrawalWorkflow, MedicalJobsScreen, MedicalDrugIndexScreen, InsuranceConfigScreen, GlobalSystemSettings, ChatSystem, MediaConfigScreen } from '../../shared/SharedScreens';
import { DoctorStatsRow } from '../components/DoctorStatsRow';
import { DoctorUrgentRequests } from '../components/DoctorUrgentRequests';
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
import { mergeDateAndTime, isFutureSlot } from '../../../utils/slotPick';
import { Stack, VirtualWaitingRoomScreen, styles } from './_shared';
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
import { paymentView } from '../../../utils/orderDetail';

// ══════════════════════════════════════════════════════════════════════════════
// APPOINTMENT DETAIL
// ══════════════════════════════════════════════════════════════════════════════
export function AppointmentDetailScreen({ apt, onBack, onNavigate }:
 { apt: any; onBack: () => void; onNavigate: (s: string, p?: any) => void }) {
 const { theme } = useTheme();
 const { lang, t: tt } = useLang();
 const { show } = useToast();
 const AR = lang === 'ar';
 const [acting, setActing] = useState(false);
 const [showNoShow, setShowNoShow] = useState(false);
 const [showCancel, setShowCancel] = useState(false);
 const [cancelReason, setCancelReason] = useState('');
 const [showResched, setShowResched] = useState(false);
 const [newDate, setNewDate] = useState<Date | null>(null);
 const [newTime, setNewTime] = useState<Date | null>(null);
 const [picker, setPicker] = useState<'date' | 'time' | null>(null);
 const apptId = String(apt?.id || apt?.appointment_id || '');

 async function doPatch(action: string, body?: any) {
   if (!apptId) { show(tt('docappt.21a4967a'), 'error'); return; }
   setActing(true);
   try {
     await client.patch(`/care/appointments/${apptId}/${action}`, body || {});
     show(action === 'confirm' ? (tt('docappt.fb7658b0')) : action === 'cancel' ? (tt('docappt.bd8eef41')) : (tt('docappt.26d4f74b')), 'success');
     setShowCancel(false); setShowResched(false); setCancelReason(''); setNewDate(null); setNewTime(null); setPicker(null);
   } catch (err: any) {
     show(err?.response?.data?.message || (tt('docappt.2a0efda3')), 'error');
   } finally {
     setActing(false);
   }
 }

 // A2-5/U-34: the doctor marks a patient who never showed. The doctor-scoped endpoint is
 // POST /calls/provider/no-show (LiveKitService.markNoShow: caller's own appointments only,
 // terminal states rejected, 10-minute grace after the slot start). NOT to be confused with
 // POST /care/appointments/:id/provider-no-show, which is the PATIENT reporting the DOCTOR.
 async function markNoShow() {
   if (!apptId) { show(tt('docappt.21a4967a'), 'error'); return; }
   setActing(true);
   try {
     await client.post('/calls/provider/no-show', { appointment_id: apptId });
     show(tt('apptNoShow.marked'), 'success');
     setShowNoShow(false);
     onBack();
   } catch (err: any) {
     const code = err?.response?.data?.message || err?.response?.data?.error || '';
     show(code === 'no_show_too_early' ? (tt('apptNoShow.tooEarly')) : (err?.response?.data?.message || (tt('docappt.2a0efda3'))), 'error');
   } finally {
     setActing(false);
   }
 }
 const noShowEligible = !['completed', 'cancelled', 'canceled', 'no_show', 'visited', 'done', 'finished'].includes(String(apt?.status || '').toLowerCase());

 function submitReschedule() {
   if (!newDate || !newTime) { show(tt('docappt.f08b2b2f'), 'error'); return; }
   const slot = mergeDateAndTime(newDate, newTime);
   // the server only accepts slots on a 15-minute boundary: the picked time is moved to the next one
   slot.setMinutes(Math.ceil(slot.getMinutes() / 15) * 15, 0, 0);
   if (!isFutureSlot(slot, new Date())) { show(tt('docappt.51369e34'), 'error'); return; }
   doPatch('reschedule', { slot_start: slot.toISOString() });
 }

 return (
 <NScroll>
 <NHeader title={tt('docappt.c8226341')} onBack={onBack} />

 {/* Patient Info */}
 <NCard style={{ marginBottom: SP.xl }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.lg, marginBottom: SP.lg }}>
 <NAvatar name={apt?.patient ?? 'مريض'} size={60} />
 <View style={{ flex: 1 }}>
 <Text style={{ fontSize: FS.xl, fontWeight: FW.bold, color: theme.text,
 textAlign: AR ? 'right' : 'left' }}>{apt?.patient ?? '—'}</Text>
 <Text style={{ fontSize: FS.sm, color: theme.textSub }}>{apt?.age ?? '—'} {tt('qqs.6a6187b3')}</Text>
 {(() => { const pay = paymentView(apt?.raw || apt); return (
 <NBadge label={pay.kind === 'insurance' ? `${tt('odetail.insurance')}${pay.insuranceProvider ? ` · ${pay.insuranceProvider}` : ''}` : pay.kind === 'card' ? tt('odetail.card') : tt('odetail.cash')} variant="primary" size="xs" style={{ marginTop: SP.xs }} />
 ); })()}
 </View>
 </View>

 <NCard style={{ marginTop: SP.md, marginBottom: SP.md, backgroundColor: tokens.infoSurface, borderColor: tokens.info }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: tokens.info, textAlign: AR ? 'right' : 'left' }}>{tt('docappt.ca8fc328')}</Text>
 <Text style={{ fontSize: FS.sm, color: tokens.info, textAlign: AR ? 'right' : 'left', marginTop: SP.xs }}>{tt('docappt.149b713d')}</Text>
 </NCard>

 {[
 { icon:'clock', ar:'وقت الموعد', en:'Time', val:apt?.time || '—' },
 { icon:'video', ar:'نوع الخدمة', en:'Type', val:apt?.type === 'video' ? (tt('docappt.4c6baf1c')) : apt?.type === 'clinic' ? (tt('docappt.620d265d')) : apt?.type ? (tt('docappt.c1be7bcf')) : '—' },
 { icon:'dollarSign', ar:'الرسوم', en:'Fee', val:apt?.price != null ? `${apt.price} ${tt('docappt.0e39e6ca')}` : '—' },
 { icon:'shield', ar:'الدفع', en:'Payment', val:(() => { const pay = paymentView(apt?.raw || apt); return pay.kind === 'insurance'
   ? `${tt('odetail.insurance')}${pay.insuranceProvider ? ` · ${pay.insuranceProvider}` : ''}${pay.insuranceMemberId ? ` · ${tt('odetail.memberId')}: ${pay.insuranceMemberId}` : ''}`
   : `${pay.kind === 'card' ? tt('odetail.card') : tt('odetail.cash')} · ${pay.paid || apt?.paid ? tt('odetail.paid') : tt('odetail.unpaid')}`; })() },
 { icon:'fileText', ar:'الشكوى', en:'Complaint', val:apt?.complaint || '—' },
 ].map((row, i) => (
 <View key={i} style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md,
 paddingVertical: SP.sm, borderBottomWidth: i < 4 ? StyleSheet.hairlineWidth : 0, borderBottomColor: theme.border, alignItems: 'center' }}>
 <I name={row.icon} size={18} color={theme.textSub} />
 <Text style={{ color: theme.textSub, fontSize: FS.sm, flex: 0.8, textAlign: AR?'right':'left' }}>{AR?row.ar:row.en}</Text>
  <Text style={{ flex: 1, color: theme.text, fontSize: FS.sm, fontWeight: FW.med, textAlign: AR?'right':'left' }}>{row.val}</Text>
  </View>
  ))}
  </NCard>
  {/* the consultation screen verifies the appointment with the server before anything opens */}
  <NBtn label={tt('docappt.66d517b1')} onPress={() => onNavigate('consultation', apt)} style={{ marginTop: SP.xl }} />
  {isVisitedStatus(apt?.status) ? <NBtn label={tt('docappt.4a27a2b5')} variant="outline" onPress={() => onNavigate('medical_order_composer', apt)} style={{ marginTop: SP.md }} /> : null}
  {apt?.type === 'home' && apptId ? <HomeVisitTrip apptId={apptId} AR={AR} /> : null}
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginTop: SP.md }}>
 {['', 'pending', 'requested'].includes(String(apt?.status || '').toLowerCase()) ? <View style={{ flex: 1 }}><NBtn label={tt('docappt.7600805e')} loading={acting} onPress={() => doPatch('confirm')} /></View> : null}
 <View style={{ flex: 1 }}><NBtn label={tt('docappt.210b779f')} variant="danger" onPress={() => setShowCancel((v) => !v)} /></View>
 <View style={{ flex: 1 }}><NBtn label={tt('docappt.ba85bd7b')} variant="outline" onPress={() => setShowResched((v) => !v)} /></View>
 </View>
 {noShowEligible && apptId ? (
 <View style={{ marginTop: SP.md }}>
 <NBtn label={tt('apptNoShow.button')} variant="outline" loading={acting} onPress={() => setShowNoShow(true)} />
 </View>
 ) : null}
 <NConfirm
 visible={showNoShow}
 title={tt('apptNoShow.button')}
 msg={tt('apptNoShow.confirm')}
 onOk={markNoShow}
 onCancel={() => setShowNoShow(false)}
 okLabel={tt('apptNoShow.button')}
 />
 {showCancel && (
 <NCard style={{ marginTop: SP.md }}>
 <NInput placeholder={tt('docappt.4f420cb4')} value={cancelReason} onChange={setCancelReason} />
 <NBtn label={tt('docappt.83b674c7')} variant="danger" loading={acting} disabled={acting || cancelReason.trim().length < 3} onPress={() => doPatch('cancel', { reason: cancelReason.trim() })} style={{ marginTop: SP.md }} />
 </NCard>
 )}
 {showResched && (
 <NCard style={{ marginTop: SP.md }}>
 <TouchableOpacity accessibilityRole="button" onPress={() => setPicker('date')} style={{ borderWidth: 1, borderColor: theme.border, borderRadius: R.md, padding: SP.md, marginBottom: SP.sm }}>
 <Text style={{ color: theme.textSub, fontSize: FS.xs, textAlign: AR ? 'right' : 'left' }}>{tt('docappt.2f1d5d61')}</Text>
 <Text style={{ color: theme.text, fontSize: FS.md, textAlign: AR ? 'right' : 'left' }}>{newDate ? newDate.toLocaleDateString(AR ? 'ar-SA' : 'en-GB') : (tt('docappt.14163f0b'))}</Text>
 </TouchableOpacity>
 <TouchableOpacity accessibilityRole="button" onPress={() => setPicker('time')} style={{ borderWidth: 1, borderColor: theme.border, borderRadius: R.md, padding: SP.md }}>
 <Text style={{ color: theme.textSub, fontSize: FS.xs, textAlign: AR ? 'right' : 'left' }}>{tt('docappt.2af96121')}</Text>
 <Text style={{ color: theme.text, fontSize: FS.md, textAlign: AR ? 'right' : 'left' }}>{newTime ? newTime.toLocaleTimeString(AR ? 'ar-SA' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : (tt('docappt.325360d0'))}</Text>
 </TouchableOpacity>
 {picker && (
 <DateTimePicker
 value={(picker === 'date' ? newDate : newTime) || new Date()}
 mode={picker}
 is24Hour
 minimumDate={picker === 'date' ? new Date() : undefined}
 display="default"
 onChange={(_e, d) => {
 setPicker(null);
 if (!d) return;
 if (picker === 'date') setNewDate(d); else setNewTime(d);
 }}
 />
 )}
 <NBtn label={tt('docappt.da0c3020')} loading={acting} onPress={submitReschedule} style={{ marginTop: SP.md }} />
 </NCard>
 )}
  </NScroll>
  );
}

/**
 * 2-app#3: a home visit's trip. "On my way" moves the appointment to EN_ROUTE and, while this screen is open, sends the
 * doctor's position every half minute (POST /care/appointments/:id/position) so the patient sees it on a map;
 * "Arrived" moves it to ARRIVED and stops sending. The server accepts the position only from this doctor while en route.
 */
function HomeVisitTrip({ apptId, AR }: { apptId: string; AR: boolean }) {
  const { t: tt } = useLang();
  const { show } = useToast();
  const [state, setState] = useState<'idle' | 'en_route' | 'arrived'>('idle');
  const [busy, setBusy] = useState(false);
  const watch = useRef<{ remove: () => void } | null>(null);

  const stopSending = useCallback(() => { watch.current?.remove(); watch.current = null; }, []);
  useEffect(() => stopSending, [stopSending]);

  const startSending = useCallback(async () => {
    const Location = await import('expo-location');
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') { show(tt('docappt.cc1f23b3'), 'error'); return; }
    const send = (lat: number, lng: number) => client.post(`/care/appointments/${encodeURIComponent(apptId)}/position`, { lat, lng }).catch(() => undefined);
    const first = await Location.getCurrentPositionAsync({});
    void send(first.coords.latitude, first.coords.longitude);
    watch.current = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, timeInterval: 30_000, distanceInterval: 50 }, (pos) => { void send(pos.coords.latitude, pos.coords.longitude); });
  }, [apptId, AR, show]);

  async function move(action: 'en-route' | 'arrive') {
    if (busy) return;
    setBusy(true);
    try {
      await client.patch(`/care/appointments/${encodeURIComponent(apptId)}/${action}`, {});
      if (action === 'en-route') { setState('en_route'); show(tt('docappt.e074d5c1'), 'success'); await startSending(); }
      else { stopSending(); setState('arrived'); show(tt('docappt.2717bffb'), 'success'); }
    } catch (err: any) {
      show(err?.response?.data?.message || (tt('docappt.77264ce9')), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginTop: SP.md }}>
      <View style={{ flex: 1 }}><NBtn label={tt('docappt.379958ba')} loading={busy && state === 'idle'} disabled={state !== 'idle' || busy} onPress={() => void move('en-route')} /></View>
      <View style={{ flex: 1 }}><NBtn label={tt('docappt.7eae0f3b')} variant="outline" loading={busy && state === 'en_route'} disabled={state !== 'en_route' || busy} onPress={() => void move('arrive')} /></View>
    </View>
  );
}
