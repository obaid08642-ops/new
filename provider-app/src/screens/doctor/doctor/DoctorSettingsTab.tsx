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

// ══════════════════════════════════════════════════════════════════════════════
// CHAT TAB — server-backed threads and messages only
// ══════════════════════════════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════════════════
// SETTINGS TAB
// ══════════════════════════════════════════════════════════════════════════════

export function DoctorSettingsTab({ onLogout, onNavigate }: { onLogout: () => void, onNavigate: (s: string) => void }) {
  const { theme, mode, toggle: toggleTheme } = useTheme();
  const { lang, t, toggle: toggleLang, t: tt } = useLang();
  const { show } = useToast();
  const { user } = useAuth();
  const AR = lang === 'ar';
  
  // Real facility link state (from the authenticated user record).
  const isLinkedToFacility = !!(user as any)?.parent_provider_account_id || !!(user as any)?.parent_facility_id;
  const [facilityName, setFacilityName] = useState<string>('');
  const [invitationsCount, setInvitationsCount] = useState(0);

  // Pricing: persisted server-side per provider.
  const [clinicPrice, setClinicPrice] = useState('');
  const [onlinePrice, setOnlinePrice] = useState('');
  const [homePrice, setHomePrice] = useState('');
  const [clinicActive, setClinicActive] = useState(false);
  const [onlineActive, setOnlineActive] = useState(false);
  const [homeActive, setHomeActive] = useState(false);
  const [pricingLoaded, setPricingLoaded] = useState(false);
  // The pricing change still waiting for admin review (from GET /provider/settings/pricing's
  // `pending`), shown under the form so a submitted change never looks lost (DOC-06).
  const [pendingPricing, setPendingPricing] = useState<any>(null);

  // Real facility permissions: a linked provider keeps only the permissions granted by the facility.
  const grantedPerms: string[] = Array.isArray((user as any)?.permissions) ? (user as any).permissions : [];
  const isPricingLocked = isLinkedToFacility && !grantedPerms.includes('pricing');

  useEffect(() => {
    let active = true;
    client.get('/provider/settings/pricing').then((res) => {
      if (!active) return;
      if (res.data?.pending?.value) setPendingPricing(res.data.pending.value);
      const pr = res.data?.pricing;
      if (pr) {
        setClinicPrice(pr.price_clinic != null ? String(pr.price_clinic) : '');
        setOnlinePrice(pr.price_online != null ? String(pr.price_online) : '');
        setHomePrice(pr.price_home != null ? String(pr.price_home) : '');
        setClinicActive(!!pr.active_clinic);
        setOnlineActive(!!pr.active_online);
        setHomeActive(!!pr.active_home);
      }
    }).catch(() => {}).finally(() => { if (active) setPricingLoaded(true); });
    client.get('/hospital/invitations/inbox').then((res) => {
      if (!active) return;
      const list = Array.isArray(res.data) ? res.data : (res.data?.items || []);
      setInvitationsCount(list.filter((i: any) => i.status === 'pending').length);
      const accepted = list.find((i: any) => i.status === 'accepted' && i.facility_name);
      if (accepted) setFacilityName(accepted.facility_name);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const requestDeltaUpdate = async () => {
    try {
      const pricing = {
        price_clinic: clinicPrice !== '' ? Number(clinicPrice) : null,
        price_online: onlinePrice !== '' ? Number(onlinePrice) : null,
        price_home: homePrice !== '' ? Number(homePrice) : null,
        active_clinic: clinicActive, active_online: onlineActive, active_home: homeActive,
      };
      // a price is a positive number; an active service needs one
      const prices: Array<[boolean, number | null]> = [[clinicActive, pricing.price_clinic], [onlineActive, pricing.price_online], [homeActive, pricing.price_home]];
      if (prices.some(([active, p]) => (p !== null && (!Number.isFinite(p) || p < 0)) || (active && (p === null || p <= 0)))) {
        show(tt('dset.e47eb388'), 'error');
        return;
      }
      // ONE submission path (DOC-06): PUT /provider/settings/pricing already creates the single
      // pending settings delta via requestSettingChange. The extra POST /provider/settings/delta
      // used to create a SECOND pending delta for the same save — removed.
      const res: any = await client.put('/provider/settings/pricing', { pricing });   // a failure here is shown, not swallowed
      if (res?.data?.pending_review) setPendingPricing(pricing);
      show(tt('dset.9e3ffa91'), 'info');
    } catch (err: any) {
      const m = err?.response?.data?.message;
      show((Array.isArray(m) ? m[0] : m) || (tt('dset.bd59f572')), 'error');
    }
  };

  const [unlinking, setUnlinking] = useState(false);
  const handleUnlink = async () => {
    if (unlinking) return;
    setUnlinking(true);
    try {
      await client.post('/hospital/leave-facility');
      show(tt('dset.1921deb5'), 'success');
    } catch (e: any) {
      show(e?.response?.data?.message === 'not_linked_to_facility'
        ? (tt('dset.6ba61d98'))
        : (tt('dset.eaee1cd4')), 'error');
    } finally {
      setUnlinking(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={tt('dset.5766fe8f')} />
      <ScrollView contentContainerStyle={{ padding: SP.lg, gap: SP.md }}>
        
        {/* ── Facility Link ────────────────────────────────────────── */}
        {isLinkedToFacility ? (
          <NCard style={{ backgroundColor: theme.infoBg, borderColor: theme.info, borderWidth: 1 }}>
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md }}>
              <I name="facility" size={24} color={theme.info} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.info, textAlign: AR ? 'right' : 'left' }}>
                  {tt('dset.5e503777')}
                </Text>
                <Text style={{ fontSize: FS.xs, color: theme.info, textAlign: AR ? 'right' : 'left' }}>
                  {facilityName
                    ? (tt('tpg.bbb97304', { p1: String(facilityName) }))
                    : (tt('dset.4282b309'))}
                </Text>
              </View>
            </View>
            <TouchableOpacity testID="settings-facility-unlink" onPress={handleUnlink} style={{ marginTop: SP.md, alignSelf: AR ? 'flex-start' : 'flex-end' }}>
              <Text style={{ color: theme.danger, fontWeight: FW.bold, fontSize: FS.xs }}>
                {tt('dset.6f2c5cae')}
              </Text>
            </TouchableOpacity>
          </NCard>
        ) : (
          <NSettingsRow testID="settings-facility-invitations" icon="document" label={tt('tpg.49f85f02', { p1: String(invitationsCount) })} onPress={() => onNavigate('facility_invitations')} />
        )}

        {/* ── Appearance & Language ─────────────────────────────────── */}
        <NSecHeader title={tt('dset.3dc96338')} />
        <NCard style={{ gap: SP.lg }}>
          <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md }}>
              <I name={mode === 'dark' ? 'moon' : 'sun'} size={20} color={theme.primary} />
              <Text style={{ fontSize: FS.md, color: theme.text }}>
                {(mode === 'dark' ? tt('nna.7c667c79') : tt('nna.42addd35'))}
              </Text>
            </View>
            <Switch testID="settings-theme-toggle" value={mode === 'dark'} onValueChange={toggleTheme} trackColor={{ true: theme.primary }} />
          </View>
          <NDivider />
          <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md }}>
              <I name="globe" size={20} color={theme.primary} />
              <Text style={{ fontSize: FS.md, color: theme.text }}>
                {tt('dset.f683ac37')}
              </Text>
            </View>
            <TouchableOpacity testID="settings-language-toggle" onPress={toggleLang}
              style={{ paddingHorizontal: SP.lg, paddingVertical: SP.sm, backgroundColor: theme.primaryLight, borderRadius: R.md }}>
              <Text style={{ color: theme.primary, fontWeight: FW.bold }}>{AR ? 'EN' : tt('doctorSettings.languageArabic')}</Text>
            </TouchableOpacity>
          </View>
        </NCard>

        {/* ── Services & Pricing ────────────────────────────────────── */}
        <NSecHeader title={tt('dset.b223dc9a')} />
        <NCard style={{ marginBottom: SP.lg }}>
          <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, marginBottom: SP.sm, color: theme.text, textAlign: AR ? 'right' : 'left' }}>
            {tt('dset.97c1fc29')}
          </Text>
          
          <View style={{ gap: SP.md, opacity: isPricingLocked ? 0.6 : 1 }} pointerEvents={isPricingLocked ? 'none' : 'auto'}>
            {isPricingLocked && (
              <Text style={{ fontSize: FS.xs, color: theme.danger, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left' }}>
                {tt('dset.8fd47451')}
              </Text>
            )}
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.sm }}>
                <Switch testID="settings-clinic-active" value={clinicActive} onValueChange={setClinicActive} trackColor={{ true: theme.primary }} />
                <Text style={{ color: theme.text, fontSize: FS.sm }}>{tt('dset.4c8c52cf')}</Text>
              </View>
              <NInput testID="settings-clinic-price" label="" value={clinicPrice} onChange={setClinicPrice} kbType="numeric" style={{ width: 80, marginVertical: 0 }} editable={clinicActive} />
            </View>
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.sm }}>
                <Switch testID="settings-online-active" value={onlineActive} onValueChange={setOnlineActive} trackColor={{ true: theme.primary }} />
                <Text style={{ color: theme.text, fontSize: FS.sm }}>{tt('dset.bd6b50ce')}</Text>
              </View>
              <NInput testID="settings-online-price" label="" value={onlinePrice} onChange={setOnlinePrice} kbType="numeric" style={{ width: 80, marginVertical: 0 }} editable={onlineActive} />
            </View>
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.sm }}>
                <Switch testID="settings-home-active" value={homeActive} onValueChange={setHomeActive} trackColor={{ true: theme.primary }} />
                <Text style={{ color: theme.text, fontSize: FS.sm }}>{tt('dset.c1be7bcf')}</Text>
              </View>
              <NInput testID="settings-home-price" label="" value={homePrice} onChange={setHomePrice} kbType="numeric" style={{ width: 80, marginVertical: 0 }} editable={homeActive} />
            </View>
          </View>
          
          {!isPricingLocked && <NBtn testID="settings-pricing-save" label={tt('dset.8800c1d3')} onPress={requestDeltaUpdate} style={{ marginTop: SP.md }} />}
          {pendingPricing && (
            <Text style={{ fontSize: FS.xs, color: theme.info, marginTop: SP.sm, textAlign: AR ? 'right' : 'left' }}>
              {tt('docSettings.pendingPricing', {
                clinic: pendingPricing.price_clinic ?? '—',
                online: pendingPricing.price_online ?? '—',
                home: pendingPricing.price_home ?? '—',
              })}
            </Text>
          )}
        </NCard>

        {/* ── Profile & Configuration ───────────────────────────────── */}
        <NSecHeader title={tt('dset.14d67ef8')} />
        <NSettingsRow testID="settings-profile-edit" icon="user" label={tt('dset.36e97817')} onPress={() => onNavigate('profile_edit')} />
        <NSettingsRow testID="settings-support" icon="chat" label={tt('support.open')} onPress={() => onNavigate('support')} />
        <NSettingsRow testID="settings-location-config" icon="mapPin" label={tt('dset.acf5b93e')} onPress={() => onNavigate('location_config')} />
        <NSettingsRow testID="settings-doctor-leaves" icon="calendar" label={tt('dset.5a364b81')} onPress={() => onNavigate('doctor_leaves')} />
        <NSettingsRow testID="settings-rx-templates" icon="document" label={tt('dset.0bdcea89')} onPress={() => onNavigate('rx_templates')} />
        <NSettingsRow testID="settings-saved-diagnoses" icon="document" label={tt('dset.05582341')} onPress={() => onNavigate('saved_diagnoses')} />
        <NSettingsRow testID="settings-doctor-blacklist" icon="shield" label={tt('dset.7f16ce9f')} onPress={() => onNavigate('doctor_blacklist')} />
        <NSettingsRow testID="settings-availability-engine" icon="calendar" label={tt('dset.837e2d0f')} onPress={() => onNavigate('availability_engine')} />
        <NSettingsRow testID="settings-insurance-config" icon="shield" label={tt('dset.a0fc16e1')} onPress={() => onNavigate('insurance_config')} />
       <NSettingsRow testID="settings-insurance-requests" icon="shield" label={tt('dset.679ae00d')} onPress={() => onNavigate('insurance_requests')} />
        <NSettingsRow testID="settings-provider-disputes" icon="shield" label={t('disputes.title')} onPress={() => onNavigate('provider_disputes')} />
        <GlobalSystemSettings hideAppearance />
        
        <NBtn testID="settings-logout" label={tt('dset.b2a19694')} onPress={onLogout} variant="outline" style={{ borderColor: theme.danger, marginTop: SP.lg }} labelStyle={{ color: theme.danger }} />
      </ScrollView>
    </View>
  );
}
