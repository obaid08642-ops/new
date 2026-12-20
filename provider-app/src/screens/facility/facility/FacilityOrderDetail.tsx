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
import { facilityJobView } from '../../../utils/orderDetail';

export function FacilityOrderDetail({ order, onBack, onNavigate }: any) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const { show } = useToast(); const AR = lang === 'ar';
  const [acting, setActing] = useState(false);
  const kind = order?.kind || order?.type || 'appointment';
  // Order detail depth (#3046 residual): everything the queue row already
  // carries — profile, complaint, schedule, payment/insurance, privacy-gated
  // address/phone — instead of patient + service + total alone.
  const detail = facilityJobView(order);
  const payLabel = detail.payment.kind === 'insurance'
    ? `${tt('odetail.insurance')}${detail.payment.insuranceProvider ? ` · ${detail.payment.insuranceProvider}` : ''}${detail.payment.insuranceMemberId ? ` · ${tt('odetail.memberId')}: ${detail.payment.insuranceMemberId}` : ''}`
    : detail.payment.kind === 'cash' ? tt('odetail.cash')
    : detail.payment.kind === 'cod' ? tt('odetail.cod')
    : detail.payment.kind === 'card' ? `${tt('odetail.card')} · ${detail.payment.paid ? tt('odetail.paid') : tt('odetail.unpaid')}`
    : null;
  const genderLabel = detail.patientGender === 'male' ? tt('odetail.male') : detail.patientGender === 'female' ? tt('odetail.female') : detail.patientGender;
  const rows: Array<[string, string]> = [
    ...(detail.scheduledAt ? [[tt('odetail.scheduled'), new Date(detail.scheduledAt).toLocaleString(AR ? 'ar-SA' : 'en-US')] as [string, string]] : []),
    ...(payLabel ? [[tt('odetail.payment'), payLabel] as [string, string]] : []),
    ...(detail.complaint ? [[tt('odetail.complaint'), detail.complaint] as [string, string]] : []),
    ...(detail.patientAge != null ? [[tt('odetail.age'), String(detail.patientAge)] as [string, string]] : []),
    ...(genderLabel ? [[tt('odetail.gender'), genderLabel] as [string, string]] : []),
    ...(detail.allergies.length ? [[tt('odetail.allergies'), detail.allergies.join('، ')] as [string, string]] : []),
    ...(detail.chronic.length ? [[tt('odetail.chronic'), detail.chronic.join('، ')] as [string, string]] : []),
    ...(detail.patientPhone ? [[tt('odetail.phone'), detail.patientPhone] as [string, string]] : []),
    ...(detail.address ? [[tt('odetail.address'), detail.address] as [string, string]] : detail.approxArea ? [[tt('odetail.area'), detail.approxArea] as [string, string]] : []),
    ...(detail.attachmentsCount > 0 ? [[tt('odetail.attachments'), String(detail.attachmentsCount)] as [string, string]] : []),
  ];

  const act = async (action: 'accept' | 'reject') => {
    if (!order?.id) { show(tt('rrbf.2d7d0734'), 'error'); return; }
    setActing(true);
    try {
      await client.post(`/provider/jobs/${kind}/${order.id}/${action}`);
      show(action === 'accept' ? (tt('rrbf.e5f46e5e')) : (tt('rrbf.d2642fc6')), action === 'accept' ? 'success' : 'info');
      onBack();
    } catch (err: any) {
      show(err?.response?.data?.message || (tt('rrbf.600a802b')), 'error');
    } finally { setActing(false); }
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={tt('rrbf.42b7afff')} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: SP.lg }}>
        <Text style={{ fontSize: FS.lg, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left' }}>{order?.patient_name || tt('labdash.c8b7f288')}</Text>
        <Text style={{ color: theme.textSub, marginTop: SP.sm, textAlign: AR ? 'right' : 'left' }}>{order?.title_ar || order?.svc || order?.service_name || tt('rrbf.serviceFallback')}{order?.tracking_id ? ` · ${order.tracking_id}` : ''}{order?.total ? ` · ${order.total} ${tt('labdash.0e39e6ca')}` : ''}</Text>

        {rows.length > 0 ? (
          <NCard style={{ marginTop: SP.lg, gap: SP.sm }}>
            {rows.map(([label, value]) => (
              <View key={label} style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', gap: SP.md }}>
                <Text style={{ color: theme.textSub }}>{label}</Text>
                <Text style={{ color: theme.text, flex: 1, textAlign: AR ? 'left' : 'right' }}>{value}</Text>
              </View>
            ))}
          </NCard>
        ) : null}

        {detail.canDecide ? (
          <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginTop: SP.xl }}>
            <NBtn label={tt('rrbf.9429cefa')} loading={acting} onPress={() => act('reject')} style={{ flex: 1, backgroundColor: theme.danger }} />
            <NBtn label={tt('rrbf.79ec9f5b')} loading={acting} onPress={() => act('accept')} style={{ flex: 1, backgroundColor: theme.success }} />
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

