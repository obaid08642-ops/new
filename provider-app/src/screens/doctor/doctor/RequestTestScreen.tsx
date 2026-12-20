import React, { useState, useRef, useEffect, useCallback } from 'react';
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

import { PatientFileScreen } from './PatientFileScreen';
import { DoctorSettingsTab } from './DoctorSettingsTab';
import { buildIssueReferralBody, ISSUE_REFERRAL_URL } from './issueReferral';

const MISSING_LABEL = {
  visit: 'issueReferral.missing.visit',
  patient: 'issueReferral.missing.patient',
  doctor: 'issueReferral.missing.doctor',
  items: 'issueReferral.missing.items',
} as const;
export function RequestTestScreen({ apt, onBack }:
 { apt: any; onBack: () => void }) {
 const { theme } = useTheme();
 const { lang, t, t: tt } = useLang();
 const { show } = useToast();
 const { user } = useAuth();
 const AR = lang === 'ar';
 const [type, setType] = useState<'lab'|'radiology'|'nursing'>(apt?.initialType || 'lab');
 const [selected, setSelected] = useState<string[]>([]);
 const [notes, setNotes] = useState('');

 const items = useServicesCatalog(type);

 const toggle = (id: string) => {
 setSelected(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
 };

 return (
 <NScroll>
 <NHeader title={tt('rram.52fc3ad0')} onBack={onBack} />

 {/* Type toggle */}
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.sm, marginBottom: SP.xl }}>
 {[{ k:'lab', ar:' تحاليل', en:' Lab Tests' }, { k:'radiology', ar:' أشعة', en:' Radiology' }, { k:'nursing', ar:' تمريض', en:' Nursing' }].map(t => (
 <TouchableOpacity key={t.k} onPress={() => { setType(t.k as any); setSelected([]); }}
 style={[{ flex:1, paddingVertical:SP.md, borderRadius:R.lg, borderWidth:1.5, alignItems:'center' }, {
 backgroundColor: type===t.k ? theme.primary : theme.surface2,
 borderColor: type===t.k ? theme.primary : theme.border,
 }]}>
 <Text style={{ color: type===t.k ? '#FFF' : theme.text, fontWeight: FW.semi, fontSize: FS.sm }}>
 {AR ? t.ar : t.en}
 </Text>
 </TouchableOpacity>
 ))}
 </View>

 {selected.length > 0 && (
 <NCard style={{ backgroundColor: theme.successBg, marginBottom: SP.lg }}>
 <Text style={{ color: theme.success, fontSize: FS.sm, textAlign: AR ? 'right' : 'left' }}>
 {selected.length} {tt('rram.6923e8fe')}
 </Text>
 </NCard>
 )}

 {items.map((item: any) => (
 <TouchableOpacity key={item.id} onPress={() => toggle(item.id)}>
 <NCard style={{ marginBottom: SP.sm }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md }}>
 <View style={[styles.insureCheck, {
 backgroundColor: selected.includes(item.id) ? theme.primary : 'transparent',
 borderColor: selected.includes(item.id) ? theme.primary : theme.border,
 }]}>
 {selected.includes(item.id) && <Text style={{ color:'#FFF',fontSize:11,fontWeight:'700' }}></Text>}
 </View>
 <View style={{ flex: 1 }}>
 <Text style={{ fontSize: FS.md, color: theme.text, fontWeight: FW.med,
 textAlign: AR ? 'right' : 'left' }}>{AR ? item.ar : item.en}</Text>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
 <I name="timer" size={12} color={theme.textSub} />
 <Text style={{ fontSize: FS.xs, color: theme.textSub }}>
 {item.hours} {tt('qqak.ecc567e1')}{item.fasting ? ` · ${tt('rram.e0006d0d')}` : ''}
 </Text>
 </View>
 </View>
 </View>
 </NCard>
 </TouchableOpacity>
 ))}

 <View style={{ height: SP.xl }} />
 <NInput label={tt('rram.6d09564c')}
 value={notes} onChange={setNotes} multi lines={3} icon="" />

 <NBtn label={tt('rram.b72f8d71')}
 disabled={selected.length === 0}
 onPress={async () => { 
 try {
      const patientId = apt?.patient_id;
      if (!patientId) {
        show(tt('rram.83f4b74d'), 'error');
        return;
      }
      // DOC-02: this screen used to POST /provider/referrals, which writes outbound_referrals — a
      // collection no surface reads and nobody is notified about, so the request reached nobody.
      // The working path is the encounter referral (IssueReferralsDto, the same one IssueReferralScreen
      // sends): the patient sees it in the visit outcomes with Book buttons. Lab/radiology selections
      // map onto labTests/radScans directly (same services catalog). The DTO has no itemised nursing
      // field, so selected nursing services are named in homeCareNotes, the field the patient reads.
      const nursingNames = type === 'nursing'
        ? items.filter((i: any) => selected.includes(i.id)).map((i: any) => i.en || i.ar).filter(Boolean)
        : [];
      const built = buildIssueReferralBody({
        appointmentId: apt?.id || apt?.appointment_id,
        patientId,
        doctorId: user?.id,
        labTests: type === 'lab' ? selected : [],
        radScans: type === 'radiology' ? selected : [],
        homeCareNotes: [notes.trim(), ...(nursingNames.length ? [`Nursing services requested: ${nursingNames.join(', ')}`] : [])].filter(Boolean).join('\n'),
      });
      if ('missing' in built) {
        show(tt(MISSING_LABEL[built.missing]), 'warning');
        return;
      }
      await client.post(ISSUE_REFERRAL_URL, built.body);
 show(AR?`تم إرسال طلب ${selected.length} فحص `:`${selected.length} test(s) requested `,'success'); 
 onBack(); 
 } catch(e) {
 show(tt('rram.5d3ada34'),'error');
 }
 }} />
 </NScroll>
 );
}
