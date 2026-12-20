import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
 View, Text, TouchableOpacity, ScrollView, StyleSheet,
 Animated, FlatList, Alert, Dimensions, Platform, Switch,
 RefreshControl, ActivityIndicator, Modal
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, useLang, useAuth, useToast } from '../../../context';
import {
 NBtn, NCard, NInput, NPhoneInput, NStatCard, NAvatar,
 NBadge, NHeader, NScroll, NSheet, NSearch, NToggle,
 NSettingsRow, NSecHeader, NConfirm, NEmpty, NSkeleton,
 NOnlineToggle, NBottomNav, NDivider, NPriceInput, NRadio
} from '../../../components/ui';
import { I, hasIcon } from '../../../components/icons';
import { SP, R, FS, FW, C } from '../../../constants';
import { useSpecialtiesCatalog } from '../../../api/catalogs';
import { Validate, Vault } from '../../../security/Security';
import client from '../../../api/client';
import { s } from './_shared';
import { InsuranceRequestsScreen } from '../../shared/InsuranceRequestsScreen';
import { EPrescriptionScreen } from '../../doctor/DoctorDashboard';
import {
 PromotionsDashboard, CreateCampaignScreen, 
 SubscriptionsAdsScreen, AffiliatePortal, ReputationHub,
 LiveOrderAlarmModal, CrmHub, RevenueInsights
} from '../../shared/BlueprintScreens';
import { FacilityProfileConfigScreen } from '../FacilityProfileConfigScreen';
import { FacilityInvitationScreen } from '../FacilityInvitationScreen';
import { FacilityResourcesScreen } from '../FacilityResourcesScreen';
import { FacilityLeaveRequestsScreen } from '../FacilityLeaveRequestsScreen';
import { FacilityUnifiedCalendarScreen } from '../FacilityUnifiedCalendarScreen';
import { FacilityInternalChatScreen } from '../FacilityInternalChatScreen';
import { FacilityAuditLogScreen } from '../FacilityAuditLogScreen';
import { FacilityAnnouncementsScreen } from '../FacilityAnnouncementsScreen';
import { FacilityPatientTrackerScreen } from '../FacilityPatientTrackerScreen';
import { DischargeSummaryScreen } from '../DischargeSummaryScreen';
import { MedicalJobsScreen, MedicalDrugIndexScreen, InsuranceConfigScreen, CertificatesConfigScreen, MediaConfigScreen, ProviderWalletScreen, ProviderHomeStats, GlobalSystemSettings } from '../../shared/SharedScreens';
import { NotificationsCenterScreen, TechnicalSupportTicketsScreen, SecurityManagementScreen } from '../../shared/RealScreens';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { tokens } from '../../../theme/tokens';

/**
 * A row of the job queue as the "Today's schedule" card shows it. The queue returns the patient's name and the visit time/state, not
 * the doctor or the department, and it ignores a `today` filter, so today's rows are picked here.
 */
export const toTodayAppointment = (x: any) => ({
  id: x.id,
  patient: x.patient_name || '—',
  time: x.scheduled_at ? new Date(x.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
  doctor: x.doctor_name || '',
  dept: x.department || '',
  type: x.service_type === 'emergency' ? 'emergency' : x.service_type === 'surgery' ? 'surgery' : 'opd',
  status: x.domain_state === 'IN_PROGRESS' || x.universal_state === 'IN_PROGRESS' ? 'in_progress' : 'confirmed',
  scheduled_at: x.scheduled_at || null,
});
export const isTodayRow = (x: any, now = new Date()): boolean => !x.scheduled_at || new Date(x.scheduled_at).toDateString() === now.toDateString();

export function FacilityHomeTab({ onNavigate, wards, onTriggerAlarm, branches, selectedBranch, onSelectBranch }: { onNavigate: (s: string, p?: any) => void; wards: any[]; onTriggerAlarm?: () => void; branches?: any[]; selectedBranch?: string; onSelectBranch?: (id: string) => void }) {
 const insets = useSafeAreaInsets();
 const { theme } = useTheme();
 const { lang, t: tt } = useLang();
 const { user } = useAuth();
 const AR = lang === 'ar';
 const [refreshing, setRefreshing] = useState(false);
 const [todayApts, setTodayApts] = useState<any[]>([]);
 const [subaccounts, setSubaccounts] = useState<any[]>([]);
 const [todayStats, setTodayStats] = useState<any>(null);
 const [surgeriesLive, setSurgeriesLive] = useState<any[]>([]);
 useEffect(() => {
   client.get('/provider/jobs/queue?status=active&kind=appointment&today=true').then(r => setTodayApts((Array.isArray(r.data) ? r.data : []).filter((x: any) => isTodayRow(x)).map(toTodayAppointment))).catch(() => {});
   client.get('/hospital/staff').then(r => setSubaccounts(r.data || [])).catch(() => {});
   client.get('/provider/stats/today').then(r => setTodayStats(r.data || null)).catch(() => {});
   client.get('/facility/surgeries/schedule').then(r => setSurgeriesLive(Array.isArray(r.data) ? r.data : [])).catch(() => {});
 }, []);

 const onRefresh = async () => {
 setRefreshing(true);
 try {
 const [q, s, st, sg] = await Promise.all([
 client.get('/provider/jobs/queue?status=active&kind=appointment&today=true'),
 client.get('/hospital/staff'),
 client.get('/provider/stats/today'),
 client.get('/facility/surgeries/schedule').catch(() => null),
 ]);
 setTodayApts((Array.isArray(q.data) ? q.data : []).filter((x: any) => isTodayRow(x)).map(toTodayAppointment));
 setSubaccounts(s.data || []);
 setTodayStats(st.data || null);
 if (sg && Array.isArray(sg.data)) setSurgeriesLive(sg.data);
 } catch { /* keep existing data */ } finally { setRefreshing(false); }
 };

 return (
 <View style={{ flex: 1, backgroundColor: theme.bg }}>
 {/* Top Bar */}
 <View style={[s.topBar, {
 backgroundColor: theme.surface, borderBottomColor: theme.border,
 flexDirection: AR ? 'row-reverse' : 'row', paddingTop: Math.max(insets.top, 16) }]}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md }}>
 <View style={{ width: 44, height: 44, borderRadius: R.md,
 backgroundColor: theme.primaryLight, alignItems: 'center', justifyContent: 'center' }}>
<I name="facility" size={24} color={theme.primary} />
 </View>
 <View>
 <Text style={{ fontSize: FS.sm, color: theme.textSub }}>
 {tt('fachome.9a23d79f')}
 </Text>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text }}>
 {tt('fachome.d71022b1')}
 </Text>
 </View>
 </View>
 <View style={{ flexDirection: 'row', gap: SP.sm }}>
 <TouchableOpacity style={[s.iconBtn, { backgroundColor: theme.surface2 }]}
 onPress={() => onNavigate('qr_checkin')}>
 <I name="qr" size={20} color={theme.text} />
 </TouchableOpacity>
 <TouchableOpacity style={[s.iconBtn, { backgroundColor: theme.surface2 }]} onPress={() => onNavigate('notifications')}>
 <I name="bell" size={20} color={theme.text} />
 <View style={[s.notifDot, { backgroundColor: theme.danger }]} />
 </TouchableOpacity>
 </View>
 </View>

  {branches && branches.length > 1 && (
    <View style={{ paddingHorizontal: SP.xl, paddingVertical: SP.sm, backgroundColor: theme.surface, borderBottomWidth: 1, borderBottomColor: theme.border }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.sm }}>
          {branches.map(b => (
            <TouchableOpacity key={b.id} onPress={() => onSelectBranch && onSelectBranch(b.id)}
              style={{
                paddingHorizontal: SP.md, paddingVertical: 6, borderRadius: R.full,
                backgroundColor: selectedBranch === b.id ? theme.primary : theme.surface2,
                borderWidth: 1, borderColor: selectedBranch === b.id ? theme.primary : theme.border
              }}>
              <Text style={{ fontSize: FS.xs, color: selectedBranch === b.id ? '#FFF' : theme.text, fontWeight: FW.bold }}>
                {AR ? b.name_ar : b.name_en}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>
    </View>
  )}

 <ScrollView
 refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.primary} />}
 contentContainerStyle={{ padding: SP.xl, paddingBottom: 100 }}
 showsVerticalScrollIndicator={false}
 >
 {/* KPI Stats */}
 <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.md, marginBottom: SP.xl }}>
 {(() => {
 // Real data only — no fabricated KPIs. Beds come from live wards,
 // revenue/appointments from /provider/stats/today, staff from subaccounts.
 const totalBeds = (wards || []).reduce((a: number, w: any) => a + (w.total_beds || 0), 0);
 const availBeds = (wards || []).reduce((a: number, w: any) => a + (w.available_beds || 0), 0);
 const occupied = totalBeds - availBeds;
 const activeStaff = subaccounts.filter((st: any) => st.status === 'active').length;
 const aptsToday = todayStats?.todayCount ?? todayApts.length;
 const revenue = todayStats?.revenue;
 return (<>
 <NStatCard icon="calendar" label={tt('fachome.2cd3bf29')} value={String(aptsToday)} color={tokens.info} style={{ width: '47%' }} />
 <NStatCard icon="bed" label={tt('fachome.56077360')} value={totalBeds > 0 ? `${occupied}/${totalBeds}` : '—'} color={tokens.warning} style={{ width: '47%' }} />
 <NStatCard icon="money" label={tt('fachome.132997cb')} value={typeof revenue === 'number' ? revenue.toLocaleString() : '—'} unit={tt('fachome.a629499b')} color={tokens.success} style={{ width: '47%' }} />
 <NStatCard icon="users" label={tt('fachome.86530ce0')} value={String(activeStaff)} color={tokens.purple} style={{ width: '47%' }} />
 </>);
 })()}
 </View>

  {/* Live Operational Command Center */}
  <NSecHeader title={tt('fachome.090367ed')} />
  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: SP.xl }}>
    <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, paddingHorizontal: SP.xs }}>
      <NCard style={{ width: 150, backgroundColor: theme.surface2, borderColor: theme.danger }}>
        <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: SP.sm }}>
          <I name="ambulance" size={24} color={theme.primary} />
          <View style={[s.notifDot, { position: 'relative', top: 0, end: 0, backgroundColor: theme.danger }]} />
        </View>
        <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left' }}>
          {tt('fachome.6773e657')}
        </Text>
        <Text style={{ fontSize: FS.xl, fontWeight: FW.xbold, color: theme.danger, textAlign: AR ? 'right' : 'left', marginTop: SP.xs }}>
          {todayApts.filter((a: any) => String(a.type || a.kind || '').toLowerCase().includes('emergency')).length} <Text style={{ fontSize: FS.xs, color: theme.textSub, fontWeight: FW.med }}>{tt('qqbb.d4880495')}</Text>
        </Text>
      </NCard>

      <NCard style={{ width: 150, backgroundColor: theme.surface2, borderColor: theme.warn }}>
        <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: SP.sm }}>
          <I name="surgery" size={24} color={theme.primary} />
          <View style={[s.notifDot, { position: 'relative', top: 0, end: 0, backgroundColor: theme.warn }]} />
        </View>
        <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left' }}>
          {tt('fachome.9ca35ddd')}
        </Text>
        <Text style={{ fontSize: FS.xl, fontWeight: FW.xbold, color: theme.warn, textAlign: AR ? 'right' : 'left', marginTop: SP.xs }}>
          {surgeriesLive.filter((s: any) => ['in_progress', 'in-progress', 'ongoing'].includes(String(s.status || '').toLowerCase())).length} <Text style={{ fontSize: FS.xs, color: theme.textSub, fontWeight: FW.med }}>{tt('fachome.784b238e')}</Text>
        </Text>
      </NCard>

      <NCard style={{ width: 150, backgroundColor: theme.surface2, borderColor: theme.primary }}>
        <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: SP.sm }}>
          <I name="stethoscope" size={24} color={theme.primary} />
          <View style={[s.notifDot, { position: 'relative', top: 0, end: 0, backgroundColor: theme.primary }]} />
        </View>
        <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left' }}>
          {tt('fachome.be913741')}
        </Text>
        <Text style={{ fontSize: FS.xl, fontWeight: FW.xbold, color: theme.primary, textAlign: AR ? 'right' : 'left', marginTop: SP.xs }}>
          {subaccounts.filter((st: any) => String(st.staff_role || st.role || '').toLowerCase().includes('doctor')).length} <Text style={{ fontSize: FS.xs, color: theme.textSub, fontWeight: FW.med }}>{tt('qqbb.d8909163')}</Text>
        </Text>
      </NCard>
    </View>
  </ScrollView>
 {/* Quick Actions */}
 <NSecHeader title={tt('fachome.88717c98')} />
 <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: SP.xl }}>
 <View style={{ flexDirection: 'row', gap: SP.md, paddingEnd: SP.xl }}>
 {[
  { icon: 'wallet', ar: 'المحفظة\nوالإيرادات', en: 'Wallet &\nRevenue', screen: 'financial' },
  { icon: 'users', ar: 'إدارة\nالكوادر', en: 'Manage\nStaff', screen: 'subaccounts' },
  { icon: 'calendar', ar:'طلبات\nالإجازة', en:'Leave\nRequests', screen:'leave_requests' },
  { icon: 'briefcase', ar:'إدارة\nالموارد', en:'Resources', screen:'resources' },
 { icon: 'grid', ar: 'الأقسام', en: 'Departments', screen: 'departments' },
 { icon: 'bed', ar:'إدارة\nالأسرّة', en:'Bed\nManagement', screen:'beds' },
 { icon: 'clock', ar:'إدارة\nالمناوبات', en:'Shift\nMgmt', screen:'shifts' },
 { icon: 'surgery', ar: 'جدول\nالعمليات', en: 'Surgery\nSchedule',screen: 'surgery_sched' },
 { icon: 'shield', ar: 'مطالبات\nالتأمين', en: 'Insurance\nClaims',screen: 'insurance_hub' },
 { icon: 'user-check', ar: 'الحضور\nوالانصراف', en: 'Attendance', screen: 'attendance' },
 { icon: 'award', ar: 'التوثيق\nالمهني', en: 'Credentialing', screen: 'credentialing' },
 { icon: 'activity', ar:'تتبع\nالمرضى', en:'Patient\nTracker', screen:'patient_tracker' },
 { icon: 'chat', ar:'التواصل\nالداخلي', en:'Internal\nChat', screen:'internal_chat' },
 { icon: 'fileText', ar:'سجل\nالتدقيق', en:'Audit\nLogs', screen:'audit_logs' },
 { icon: 'bell', ar:'التعاميم\nوالإعلانات', en:'Broadcasts', screen:'announcements' },
 ].map(qa => (
 <TouchableOpacity key={qa.screen} onPress={() => onNavigate(qa.screen)}
 style={[s.quickAction, { backgroundColor: theme.card, borderColor: theme.border }]}>
 <View style={{ marginBottom: SP.xs }}><I name={qa.icon} size={28} color={theme.primary} /></View>
 <Text style={{ fontSize: FS.xs, color: theme.text, fontWeight: FW.med,
 textAlign: 'center', lineHeight: 16 }}>
 {AR ? qa.ar : qa.en}
 </Text>
 </TouchableOpacity>
 ))}
 </View>
 </ScrollView>

 {/* Bed Availability */}
 <NSecHeader title={tt('fachome.38b63219')}
 action={tt('fachome.c4ac0a1d')} onAction={() => onNavigate('beds')} />
 <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: SP.xl }}>
 <View style={{ flexDirection: 'row', gap: SP.md, paddingEnd: SP.xl }}>
 {wards.length === 0 ? (
 <Text style={{ color: theme.textSub, marginHorizontal: SP.lg, paddingVertical: SP.md }}>{tt('fachome.d6a45d79')}</Text>
 ) : wards.map((ward, i) => {
 const total = ward.total_beds || 0;
 const available = ward.available_beds || 0;
 const occupied = total - available;
 const pct = total > 0 ? occupied / total : 0;
 const color = available === 0 ? tokens.error : available <= 2 ? tokens.warning : tokens.success;
 return (
 <NCard key={ward.id || i} style={{ width: 120, padding: SP.lg }}>
 <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: SP.xs,
 textAlign: 'center' }} numberOfLines={1}>{ward.name}</Text>
 <Text style={{ fontSize: FS['2xl'], fontWeight: FW.xbold, color: color, textAlign: 'center' }}>
 {available}
 </Text>
 <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: 'center' }}>
 {tt('qqbb.3c0fd317')}
 </Text>
 <View style={{ height: 4, backgroundColor: theme.surface2, borderRadius: R.full, marginTop: SP.sm }}>
 <View style={{ height: 4, width: `${pct * 100}%`, backgroundColor: color, borderRadius: R.full }} />
 </View>
 <Text style={{ fontSize: 9, color: theme.textSub, textAlign: 'center', marginTop: 2 }}>
 {occupied}/{total}
 </Text>
 </NCard>
 );
 })}
 </View>
 </ScrollView>

 {/* Today's Schedule */}
 <NSecHeader title={tt('fachome.aced7160')}
 action={tt('fachome.eabe5f68')} onAction={() => onNavigate('unified_sched')} />
 {todayApts.map(apt => {
 const typeColor = apt.type === 'emergency' ? theme.danger : apt.type === 'surgery' ? theme.warn : theme.primary;
 return (
 <NCard key={apt.id} style={{ marginBottom: SP.sm, padding: SP.lg }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md }}>
 <View style={[s.timeTag, { backgroundColor: theme.primaryLight }]}>
 <Text style={{ fontSize: FS.xs, color: theme.primary, fontWeight: FW.bold }}>{apt.time}</Text>
 </View>
 <View style={{ flex: 1 }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.semi, color: theme.text,
 textAlign: AR ? 'right' : 'left' }}>{apt.patient}</Text>
 <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>
 {[apt.doctor, apt.dept].filter(Boolean).join(' · ')}
 </Text>
 </View>
 <View style={{ alignItems: 'flex-end', gap: 4 }}>
 <NBadge label={apt.type === 'emergency' ? tt('fachome.typeEmergency') : apt.type === 'surgery' ? tt('fachome.typeSurgery') : tt('fachome.typeOpd')}
 variant={apt.type === 'emergency' ? 'danger' : apt.type === 'surgery' ? 'warning' : 'primary'}
 size="xs" />
 <NBadge label={apt.status === 'in_progress' ? (tt('fachome.98492d4f')) : apt.status === 'confirmed' ? (tt('fachome.1cab1a63')) : (tt('fachome.94139241'))}
 variant={apt.status === 'in_progress' ? 'warning' : 'success'} size="xs" />
 </View>
 </View>
 </NCard>
 );
 })}

 {/* Active Staff */}
 <NSecHeader title={tt('fachome.3404db0b')}
 action={tt('fachome.07b608d0')} onAction={() => onNavigate('subaccounts')} />
 <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: SP.xl }}>
 <View style={{ flexDirection: 'row', gap: SP.md }}>
 {subaccounts.filter((s: any) => s.status === 'active').map((staff: any) => (
 <View key={staff.id} style={{ alignItems: 'center', width: 72 }}>
 <NAvatar name={staff.name} size={50} online={staff.status === 'active'} />
 <Text style={{ fontSize: FS.xs, color: theme.text, textAlign: 'center',
 marginTop: SP.xs }} numberOfLines={2}>{staff.name.split(' ')[1]}</Text>
 <Text style={{ fontSize: 9, color: theme.textSub, textAlign: 'center' }}>{staff.spec}</Text>
 </View>
 ))}
 </View>
 </ScrollView>
 </ScrollView>
 </View>
 );
}

// ══════════════════════════════════════════════════════════════════════════════
// SUB-ACCOUNTS MANAGEMENT
