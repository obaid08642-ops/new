import React, { useState, useRef, useEffect, useCallback } from 'react';
import { serverMessage } from '../../../utils/singleFlight';
import { io } from 'socket.io-client';
import { AppointmentStatus } from '../../../types/contracts';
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
import { styles } from './_shared';
import { fmtDate } from '../../../utils/dates';

export function MedicalReportScreen({ apt, onBack }: { apt: any; onBack: () => void }) {
 const { theme } = useTheme();
 const { lang, t: tt } = useLang();
 const { show } = useToast();
 const AR = lang === 'ar';
 const [type, setType] = useState('');
 const [findings, setFindings] = useState('');
 const [conclusion, setConclusion] = useState('');
 const [recs, setRecs] = useState('');
 // DOC-08: the issue response (tracking_id + verify_url) is shown to the doctor before leaving.
 const [issued, setIssued] = useState<{ tracking_id: string; verify_url: string } | null>(null);

 const REPORT_TYPES = [
 // `id` is the report type the server stores; every chip has its OWN type (DOC-12: work/study,
 // travel and chronic follow-up used to collapse into 'other'/'consultation_note', so the stored
 // report_type could not tell them apart — the distinct title alone carried the difference).
 { id: 'consultation_note', ar: 'تقرير طبي عام', en: 'General Medical Report' },
 { id: 'work_study_report', ar: 'تقرير للعمل/الدراسة', en: 'Work / Study Report' },
 { id: 'travel_report', ar: 'تقرير لتأمين السفر', en: 'Travel Insurance Report' },
 { id: 'follow_up_report', ar: 'تقرير متابعة مزمن', en: 'Chronic Follow-up' },
 { id: 'clinic_note', ar: 'تقرير عيادي مفصّل', en: 'Detailed Clinical Report' },
 ];

 return (
 <NScroll>
 <NHeader title={tt('sxu.01d20d3c')} onBack={onBack} />

 <NCard style={{ marginBottom: SP.xl, flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, alignItems: 'center' }}>
 <NAvatar name={apt?.patient ?? 'مريض'} size={44} />
 <View>
 <Text style={{ fontWeight: FW.bold, color: theme.text }}>{apt?.patient ?? '—'}</Text>
 <Text style={{ fontSize: FS.xs, color: theme.textSub }}>{fmtDate(new Date(), AR)}</Text>
 </View>
 </NCard>

 <View style={{ marginBottom: SP.lg }}>
 <Text style={{ fontSize: FS.sm, fontWeight: FW.semi, color: theme.text,
 textAlign: AR ? 'right' : 'left', marginBottom: SP.sm }}>
 {tt('sxu.4853782e')}<Text style={{ color: theme.danger }}> *</Text>
 </Text>
 {REPORT_TYPES.map((t, i) => (
 <TouchableOpacity key={i} onPress={() => setType(t.id)}
 style={[styles.rTypeRow, {
 backgroundColor: type === t.id ? theme.primaryLight : theme.surface2,
 borderColor: type === t.id ? theme.primary : theme.border,
 }]}>
 <Text style={{
 flex: 1, color: type === t.id ? theme.primary : theme.text,
 fontWeight: type === t.id ? FW.bold : FW.reg,
 textAlign: AR ? 'right' : 'left',
 }}>{AR ? t.ar : t.en}</Text>
 {type === t.id && <Text style={{ color: theme.primary }}></Text>}
 </TouchableOpacity>
 ))}
 </View>

 <NInput
 label={tt('sxu.7010072e')}
 placeholder={tt('sxu.cf597402')}
 value={findings} onChange={setFindings} multi lines={5} icon="" required
 />
 <NInput
 label={tt('sxu.5386bd23')}
 placeholder={tt('sxu.215d37b3')}
 value={conclusion} onChange={setConclusion} multi lines={3} icon=""
 />
 <NInput
 label={tt('sxu.4e3909ad')}
 placeholder={tt('sxu.f948f67d')}
 value={recs} onChange={setRecs} multi lines={3} icon=""
 />

 <NCard style={{ backgroundColor: theme.infoBg, marginBottom: SP.xl }}>
 <Text style={{ fontSize: FS.sm, color: theme.info, textAlign: AR ? 'right' : 'left' }}>
  {tt('sxu.3655808d')}
 </Text>
 </NCard>

 {issued ? (
 <NCard style={{ backgroundColor: theme.successBg || theme.surface2, gap: SP.sm }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left' }}>
 {tt('medReport.issuedTitle')}
 </Text>
 <Text style={{ fontSize: FS.sm, color: theme.text, textAlign: AR ? 'right' : 'left' }}>
 {tt('medReport.trackingId')}: {issued.tracking_id}
 </Text>
 <Text style={{ fontSize: FS.sm, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>
 {tt('medReport.verifyUrl')}: {issued.verify_url}
 </Text>
 <NBtn label={tt('medReport.done')} onPress={onBack} style={{ marginTop: SP.sm }} />
 </NCard>
 ) : (
 <NBtn
 label={tt('sxu.22c214f4')}
 disabled={!type || !findings.trim()}
 onPress={async () => {
   try {
     if (!apt?.id || !apt?.patient_id) {
       show(tt('sxu.f7386598'), 'error');
       return;
     }
     const chosen = REPORT_TYPES.find((t) => t.id === type) || REPORT_TYPES[0];
     const res: any = await client.post(`/provider/requests/${apt.id}/medical-report`, {
       patient_id: apt.patient_id,
       type: chosen.id,
       title_ar: chosen.ar, title_en: chosen.en,
       findings, conclusion, recommendations: recs
     });
     // DOC-08: keep the server's tracking id + verification URL on screen instead of
     // discarding the response and navigating away.
     const d = res?.data || {};
     if (d.tracking_id) setIssued({ tracking_id: String(d.tracking_id), verify_url: String(d.verify_url || '') });
     else { show(tt('sxu.d12ddca2'), 'success'); onBack(); }
   } catch (err) {
     show(serverMessage(err, tt('sxu.8589a419')), 'error');
   }
 }}
 />
 )}
 </NScroll>
 );
}

// ══════════════════════════════════════════════════════════════════════════════
// NOTIFICATIONS CENTER
