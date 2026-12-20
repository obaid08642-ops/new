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

/** Engine states to the three groups the screen shows. */
function claimGroup(state: string): 'pending' | 'approved' | 'rejected' {
  switch (String(state || '').toUpperCase()) {
    case 'APPROVED_FULL': case 'APPROVED_PARTIAL': case 'COPAY_PAID': return 'approved';
    case 'REJECTED': return 'rejected';
    default: return 'pending'; // PENDING_PROVIDER_REVIEW, COPAY_PENDING (waiting for the patient), APPEAL_PENDING
  }
}

/** One queue row as the hub renders it.
 *  FAC-16: the claim payload carries NO diagnosis code anywhere (the InsuranceServiceRequest
 *  schema has no diagnosis/icd field and createRequest writes none), so the old hardcoded
 *  `diagCode: '—'` presented a fabricated field as data. The row shows the real service type
 *  the payload does carry instead. */
function mapClaim(r: any) {
  const amount = Number(r.price) || 0;
  const insurerShare = typeof r.insurer_share === 'number' ? r.insurer_share : null;
  return {
    id: r.id, patient: r.patient_name || '—',
    company: r.company_name || '—', plan: r.plan || '—',
    amount,
    // what the patient pays; the list shows amount - deductible, the insurer's share
    deductible: insurerShare !== null ? Math.max(0, amount - insurerShare) : (Number(r.copay_amount) || 0),
    status: claimGroup(r.state),
    date: String(r.createdAt || '').slice(0, 10),
    serviceType: r.service_type || r.booking_kind || '—',
  };
}

export function InsuranceClaimsHubScreen({ onBack }: { onBack: () => void }) {
 const { theme } = useTheme();
 const { lang, t: tt } = useLang();
 const { show } = useToast();
 const AR = lang === 'ar';
 const [statusFilter, setStatusFilter] = useState<'all'|'pending'|'approved'|'rejected'>('all');
 const [expandedClaim, setExpandedClaim] = useState<string | null>(null);

 const [CLAIMS, setClaims] = useState<any[]>([]);
 useEffect(() => {
   // scope=all: open AND decided claims (the default queue only lists the open ones, so Approved/Rejected were always empty).
   client.get('/insurance/requests/provider/queue', { params: { scope: 'all' } })
     .then((res: any) => setClaims((Array.isArray(res.data) ? res.data : []).map(mapClaim)))
     .catch(() => setClaims([]));
 }, []);

 // FAC-03: the decide endpoint existed but no facility screen called it — the hub was view-only.
 // Same contract the shared InsuranceRequestsScreen uses: POST /insurance/requests/:id/decide with
 // DecideDto { decision, approval_ref (required to approve), copay_percent 1-99 (partial), reason (reject) }.
 const [decApprovalRef, setDecApprovalRef] = useState('');
 const [decCopayPct, setDecCopayPct] = useState('');
 const [decReason, setDecReason] = useState('');
 const [deciding, setDeciding] = useState(false);
 const toggleClaim = (id: string) => {
   setDecApprovalRef(''); setDecCopayPct(''); setDecReason('');
   setExpandedClaim(expandedClaim === id ? null : id);
 };
 const decide = async (claim: any, mode: 'approve_full' | 'approve_partial' | 'reject') => {
   const body: any = { decision: mode };
   if (mode === 'approve_full' || mode === 'approve_partial') {
     if (!decApprovalRef.trim()) { show(tt('ins.38103dfd'), 'error'); return; }
     body.approval_ref = decApprovalRef.trim();
   }
   if (mode === 'approve_partial') {
     const pct = Number(decCopayPct);
     if (!pct || pct <= 0 || pct >= 100) { show(tt('ins.a1a03089'), 'error'); return; }
     body.copay_percent = pct;
   }
   if (mode === 'reject') {
     if (!decReason.trim()) { show(tt('ins.ae5f1efa'), 'error'); return; }
     body.reason = decReason.trim();
   }
   setDeciding(true);
   try {
     const res: any = await client.post(`/insurance/requests/${claim.id}/decide`, body);
     const updated = res?.data ?? res;
     if (updated && updated.id) setClaims(prev => prev.map(c => c.id === claim.id ? mapClaim({ ...updated, patient_name: updated.patient_name ?? claim.patient, company_name: updated.company_name ?? claim.company, plan: updated.plan ?? claim.plan }) : c));
     setExpandedClaim(null);
     show(tt('ins.168a8019'), 'success');
   } catch (e: any) {
     show(e?.response?.data?.message || e?.message || (tt('ins.d69aa40c')), 'error');
   } finally {
     setDeciding(false);
   }
 };

 const filtered = statusFilter === 'all' ? CLAIMS : CLAIMS.filter(c => c.status === statusFilter);
 const totalAmt = CLAIMS.filter(c=>c.status==='approved').reduce((a,c)=>a+c.amount-c.deductible,0);
 const pendingAmt = CLAIMS.filter(c=>c.status==='pending').reduce((a,c)=>a+c.amount-c.deductible,0);

 return (
 <NScroll>
 <NHeader title={tt('sxc.13c81e60')} onBack={onBack} />

 <View style={{ flexDirection:'row', gap: SP.md, marginBottom: SP.xl }}>
 <NStatCard icon="" label={tt('sxc.2b75159c')} value={`${(totalAmt/1000).toFixed(1)}K`} unit={tt('sxc.a629499b')} color={tokens.success} style={{ flex:1 }} />
 <NStatCard icon="" label={tt('sxc.25cd2b1f')} value={`${(pendingAmt/1000).toFixed(1)}K`} unit={tt('sxc.a629499b')} color={tokens.warning} style={{ flex:1 }} />
 </View>

 <ScrollView horizontal showsHorizontalScrollIndicator={false}
 contentContainerStyle={{ gap: SP.sm, marginBottom: SP.lg }}>
 {[
 { k:'all', ar:'الكل', en:'All' },
 { k:'pending', ar:'انتظار', en:'Pending' },
 { k:'approved', ar:'مقبولة', en:'Approved' },
 { k:'rejected', ar:'مرفوضة', en:'Rejected' },
 ].map(f => (
 <TouchableOpacity key={f.k} onPress={() => setStatusFilter(f.k as any)}
 style={[s.chipBtn, {
 backgroundColor: statusFilter===f.k ? theme.primary : theme.surface2,
 borderColor: statusFilter===f.k ? theme.primary : theme.border,
 }]}>
 <Text style={{ color: statusFilter===f.k?'#FFF':theme.text, fontSize: FS.sm }}>
 {AR ? f.ar : f.en}
 </Text>
 </TouchableOpacity>
 ))}
 </ScrollView>

 {filtered.map(claim => (
 <NCard key={claim.id} style={{ marginBottom: SP.md }}
 accent={claim.status==='approved' ? theme.success : claim.status==='rejected' ? theme.danger : theme.warn}>
 <View style={{ flexDirection: AR?'row-reverse':'row', justifyContent:'space-between', marginBottom: SP.sm }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text }}>{claim.patient}</Text>
 <NBadge
 label={claim.status==='approved'?(tt('sxc.e848ef40')) :
 claim.status==='rejected'?(tt('sxc.9af8e858')) : (tt('sxc.2bfefa1a'))}
 variant={claim.status==='approved'?'success':claim.status==='rejected'?'danger':'warning'}
 size="xs"
 />
 </View>
 <View style={{ flexDirection: AR?'row-reverse':'row', justifyContent:'space-between' }}>
 <Text style={{ fontSize: FS.sm, color: theme.textSub }}>{claim.company} · {claim.plan} · {claim.serviceType}</Text>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.primary }}>
 {(claim.amount - claim.deductible).toLocaleString()} {tt('sxc.a629499b')}
 </Text>
 </View>
 {claim.deductible > 0 && (
 <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR?'right':'left', marginTop: 2 }}>
 {tt('tpp.0b42ecdb', { p1: String(claim.deductible) })}
 </Text>
 )}
 {claim.status === 'pending' && (
 <View style={{ flexDirection: AR?'row-reverse':'row', gap: SP.sm, marginTop: SP.md }}>
 <NBtn label={expandedClaim === claim.id ? (tt('sxc.e13c7dff')) : (tt('sxc.add2742d'))} size="xs" full={false}
 style={{ paddingHorizontal: SP.lg }} onPress={() => toggleClaim(claim.id)} />
 </View>
 )}
 {expandedClaim === claim.id && (
 <View style={{ marginTop: SP.sm, paddingTop: SP.sm, borderTopWidth: 1, borderTopColor: theme.border }}>
 <Text style={{ fontSize: FS.xs, color: theme.textSub }}>{tt('sxc.98a9ddda')} {claim.patient} · {tt('sxc.bf442746')} {claim.company} · {tt('sxc.2a543760')} {claim.plan}</Text>
 <Text style={{ fontSize: FS.xs, color: theme.textSub }}>{tt('sxc.c2530727')} {(claim.amount - claim.deductible).toLocaleString()} {tt('sxc.a629499b')}</Text>
 {claim.status === 'pending' && (
 <View style={{ gap: SP.sm, marginTop: SP.md }}>
 <NSecHeader title={tt('ins.e0ee2f8a')} />
 <NInput label={tt('ins.7d21576e')} value={decApprovalRef} onChange={setDecApprovalRef} />
 <NInput label={tt('ins.e616803a')} value={decCopayPct} onChange={setDecCopayPct} kbType="numeric" />
 <NInput label={tt('ins.67a1e9c4')} value={decReason} onChange={setDecReason} />
 <View style={{ flexDirection: AR?'row-reverse':'row', gap: SP.sm }}>
 <NBtn label={tt('ins.decide.full')} size="sm" full={false} loading={deciding} style={{ paddingHorizontal: SP.lg }} onPress={() => void decide(claim, 'approve_full')} />
 <NBtn label={tt('ins.decide.partial')} size="sm" full={false} variant="outline" disabled={deciding} style={{ paddingHorizontal: SP.lg }} onPress={() => void decide(claim, 'approve_partial')} />
 <NBtn label={tt('common.reject')} size="sm" full={false} variant="danger" disabled={deciding} style={{ paddingHorizontal: SP.lg }} onPress={() => void decide(claim, 'reject')} />
 </View>
 </View>
 )}
 </View>
 )}
 </NCard>
 ))}

 <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: 'center' }}>{tt('sxc.9b29fdd5')}</Text>
 </NScroll>
 );
}

// ══════════════════════════════════════════════════════════════════════════════
// FINANCIAL REPORTS
