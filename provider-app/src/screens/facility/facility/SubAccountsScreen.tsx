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

export function SubAccountsScreen({ onBack, onNavigate }: {
 onBack: () => void; onNavigate: (s: string, p?: any) => void;
}) {
 const insets = useSafeAreaInsets();
 const { theme } = useTheme();
 const { lang, t: tt } = useLang();
 const { show } = useToast();
 const AR = lang === 'ar';
 const [search, setSearch] = useState('');
 const [roleFilter, setRole] = useState<'all'|'doctor'|'insurance'|'reception'|'nurse'|'lab'|'pharmacist'|'radiologist'>('all');
 const [showDelete, setShowDelete] = useState<string | null>(null);
 // FAC-07: the staff edit sheet (PATCH /hospital/staff/:id + suspend + reset-password).
 const [editing, setEditing] = useState<any | null>(null);
 const [editForm, setEditForm] = useState<Record<string, string>>({});
 const [savingEdit, setSavingEdit] = useState(false);
 const [newPassword, setNewPassword] = useState('');

 const [staffList, setStaffList] = useState<any[]>([]);
 const [loading, setLoading] = useState(false);

 const ROLE_LABELS: Record<string, { ar: string; en: string; icon: string; color: string }> = {
 doctor: { ar: 'طبيب', en: 'Doctor', icon: 'doctor', color: tokens.success },
 insurance: { ar: 'منسق تأمين', en: 'Ins. Coord.', icon: 'shield', color: tokens.info },
 reception: { ar:'استقبال', en:'Reception', icon: 'bell', color:tokens.warning },
 nurse: { ar: 'ممرض/ممرضة', en: 'Nurse', icon: 'nursing', color: tokens.pink },
 lab: { ar: 'محلل مختبر', en: 'Lab Tech', icon: 'lab', color: tokens.purple },
 pharmacist: { ar: 'صيدلي', en: 'Pharmacist', icon: 'pharmacy', color: tokens.info },
 radiologist: { ar: 'أخصائي أشعة', en: 'Radiologist', icon: 'radiology', color: tokens.warning },
 };

 const fetchStaff = async () => {
 setLoading(true);
 try {
 const res = await client.get('/hospital/staff');
 const formatted = res.data.map((x: any) => ({
 id: x._id || x.id,
 name: x.full_name,
 role: x.role || 'doctor',
 spec: x.department || (tt('sxo.47ebd5a9')),
 status: x.suspended ? 'inactive' : 'active',
 phone: x.phone,
 // FAC-07: keep the editable profile fields the list already returns (the service projects
 // only password_hash/_id/__v out) so the edit sheet can prefill and diff against them.
 email: x.email || '',
 department: x.department || '',
 specialty: x.specialty || '',
 degree: x.degree || '',
 license_number: x.license_number || '',
 years_experience: x.years_experience != null ? String(x.years_experience) : '',
 consultation_fee: x.consultation_fee != null ? String(x.consultation_fee) : '',
 }));
 setStaffList(formatted);
 } catch (e) {
 show(tt('sxo.326c8df9'), 'error');
 } finally {
 setLoading(false);
 }
 };

 useEffect(() => {
 fetchStaff();
 }, []);

 const deleteStaff = async () => {
   if (!showDelete) return;
   try {
     await client.delete(`/hospital/staff/${showDelete}`);
     setStaffList(prev => prev.filter(staff => staff.id !== showDelete));
     show(tt('sxo.c8aa0986'), 'success');
   } catch (err: any) {
     const msg = err.response?.data?.message || err.message;
     show(tt('tpq.b2c3bd22', { p1: String(msg) }), 'error');
   } finally {
     setShowDelete(null);
   }
 };

 const openEdit = (staff: any) => {
 setEditing(staff);
 setNewPassword('');
 setEditForm({
 name: staff.name || '', phone: staff.phone || '', email: staff.email || '',
 department: staff.department || '', specialty: staff.specialty || '', degree: staff.degree || '',
 license_number: staff.license_number || '', years_experience: staff.years_experience || '',
 consultation_fee: staff.consultation_fee || '',
 });
 };

 const saveEdit = async () => {
 if (!editing) return;
 // Send only fields the admin actually changed (and never an emptied value), so a field the
 // list did not return can never be blanked by accident. Mirrors UpdateStaffDto field names.
 const body: Record<string, any> = {};
 const put = (formKey: string, dtoKey: string, current: any, numeric = false) => {
 const v = (editForm[formKey] ?? '').trim();
 if (!v || v === String(current ?? '')) return;
 body[dtoKey] = numeric ? Number(v) : v;
 };
 put('name', 'full_name', editing.name);
 put('phone', 'phone', editing.phone);
 put('email', 'email', editing.email);
 put('department', 'department', editing.department);
 put('specialty', 'specialty', editing.specialty);
 put('degree', 'degree', editing.degree);
 put('license_number', 'license_number', editing.license_number);
 put('years_experience', 'years_experience', editing.years_experience, true);
 put('consultation_fee', 'consultation_fee', editing.consultation_fee, true);
 if (!Object.keys(body).length) { setEditing(null); return; }
 setSavingEdit(true);
 try {
 await client.patch(`/hospital/staff/${editing.id}`, body);
 show(tt('staffEdit.saved'), 'success');
 setEditing(null);
 fetchStaff();
 } catch (err: any) {
 const msg = err.response?.data?.message || err.message;
 show(tt('tpq.b2c3bd22', { p1: String(msg) }), 'error');
 } finally {
 setSavingEdit(false);
 }
 };

 const toggleSuspend = async () => {
 if (!editing) return;
 const suspend = editing.status === 'active';
 setSavingEdit(true);
 try {
 await client.post(`/hospital/staff/${editing.id}/suspend`, { suspended: suspend });
 show(tt(suspend ? 'staffEdit.suspended' : 'staffEdit.reactivated'), 'success');
 setEditing(null);
 fetchStaff();
 } catch (err: any) {
 const msg = err.response?.data?.message || err.message;
 show(tt('tpq.b2c3bd22', { p1: String(msg) }), 'error');
 } finally {
 setSavingEdit(false);
 }
 };

 const resetPassword = async () => {
 if (!editing) return;
 if (newPassword.trim().length < 6) { show(tt('staffEdit.passwordTooShort'), 'error'); return; }
 setSavingEdit(true);
 try {
 await client.post(`/hospital/staff/${editing.id}/reset-password`, { password: newPassword.trim() });
 show(tt('staffEdit.passwordReset'), 'success');
 setNewPassword('');
 } catch (err: any) {
 const msg = err.response?.data?.message || err.message;
 show(tt('tpq.b2c3bd22', { p1: String(msg) }), 'error');
 } finally {
 setSavingEdit(false);
 }
 };

 const filtered = staffList.filter(sa =>
 (roleFilter === 'all' || sa.role === roleFilter) &&
 (sa.name.includes(search) || sa.spec.includes(search))
 );

 return (
 <View style={{ flex: 1, backgroundColor: theme.bg }}>
 <View style={[s.topBar, { backgroundColor: theme.surface, borderBottomColor: theme.border, paddingTop: Math.max(insets.top, 16) }]}>
 <TouchableOpacity onPress={onBack}>
 <Text style={{ color: theme.primary, fontSize: FS.md }}>{AR ? '→' : '←'}</Text>
 </TouchableOpacity>
 <Text style={{ fontSize: FS.xl, fontWeight: FW.bold, color: theme.text }}>
 {tt('sxo.872a93c6')}
 </Text>
 <TouchableOpacity onPress={() => onNavigate('add_subaccount', null)}>
 <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.primary,
 alignItems: 'center', justifyContent: 'center' }}>
 <Text style={{ color: C.white, fontSize: FS.lg, fontWeight: FW.bold }}>+</Text>
 </View>
 </TouchableOpacity>
 </View>

 <ScrollView contentContainerStyle={{ padding: SP.lg, paddingBottom: 100 }}>
 <NSearch value={search} onChange={setSearch}
 placeholder={tt('sxo.3fae2e2c')} style={{ marginBottom: SP.lg }} />

 {/* Role filter */}
 <ScrollView horizontal showsHorizontalScrollIndicator={false}
 contentContainerStyle={{ gap: SP.sm, marginBottom: SP.lg }}>
 {(['all','doctor','insurance','reception','nurse','lab','pharmacist','radiologist'] as const).map(r => (
 <TouchableOpacity key={r} onPress={() => setRole(r)}
 style={[s.chipBtn, {
 backgroundColor: roleFilter === r ? theme.primary : theme.surface2,
 borderColor: roleFilter === r ? theme.primary : theme.border,
 }]}>
 <Text style={{ color: roleFilter === r ? '#FFF' : theme.text, fontSize: FS.sm }}>
 {r === 'all' ? (tt('sxo.eabe5f68'))
 : AR ? ROLE_LABELS[r]?.ar : ROLE_LABELS[r]?.en}
 </Text>
 </TouchableOpacity>
 ))}
 </ScrollView>

 {/* Stats row */}
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginBottom: SP.xl }}>
 <NStatCard icon="users" label={tt('sxo.ccff0ebe')} value={String(staffList.length)} color={tokens.info} style={{ flex:1 }} />
 <NStatCard icon="check" label={tt('sxo.03886b8f')} value={String(staffList.filter(s=>s.status==='active').length)} color={tokens.success} style={{ flex:1 }} />
 <NStatCard icon="close" label={tt('sxo.aa269c94')} value={String(staffList.filter(s=>s.status!=='active').length)} color={tokens.warning} style={{ flex:1 }} />
 </View>

 {/* Add quick role buttons */}
 <NSecHeader title={tt('sxo.18087cdd')} />
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: SP.md, marginBottom: SP.xl }}>
 {Object.entries(ROLE_LABELS).map(([role, info]) => (
 <TouchableOpacity key={role} onPress={() => onNavigate('add_subaccount', role)}
 style={[s.roleAddBtn, { backgroundColor: `${info.color}15`, borderColor: info.color }]}>
 <I name={info.icon} size={20} color={info.color} />
 <Text style={{ fontSize: FS.xs, color: info.color, fontWeight: FW.semi }}>
 + {AR ? info.ar : info.en}
 </Text>
 </TouchableOpacity>
 ))}
 </View>

 {/* Staff list */}
 {loading && <ActivityIndicator color={theme.primary} style={{ marginVertical: SP.xl }} />}
 {!loading && filtered.length === 0 && (
 <Text style={{ textAlign: 'center', color: theme.textSub, marginVertical: SP.xl }}>
 {tt('sxo.414482be')}
 </Text>
 )}
 {filtered.map(staff => {
 const roleInfo = ROLE_LABELS[staff.role];
 return (
 <NCard key={staff.id} style={{ marginBottom: SP.md }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md }}>
 <NAvatar name={staff.name} size={50} online={staff.status === 'active'} />
 <View style={{ flex: 1 }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text,
 textAlign: AR ? 'right' : 'left' }}>{staff.name}</Text>
 <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: 4 }}>{staff.spec}</Text>
 <View style={{ flexDirection: 'row', gap: SP.xs, flexWrap: 'wrap' }}>
 <NBadge label={roleInfo ? (AR ? roleInfo.ar : roleInfo.en) : staff.role} variant="primary" size="xs" />
 <NBadge label={staff.status === 'active' ? (tt('sxo.03886b8f')) : (tt('sxo.aa269c94'))}
 variant={staff.status === 'active' ? 'success' : 'default'} size="xs" />

 </View>
 </View>
 <View style={{ gap: SP.xs }}>
 <TouchableOpacity style={[s.iconBtn2, { backgroundColor: theme.primaryLight }]}
 onPress={() => openEdit(staff)}>
 <I name="user" size={16} color={theme.primary} />
 </TouchableOpacity>
 <TouchableOpacity style={[s.iconBtn2, { backgroundColor: theme.dangerBg }]}
 onPress={() => setShowDelete(staff.id)}>
 <I name="trash" size={16} color={theme.danger} />
 </TouchableOpacity>
 </View>
 </View>

 {/* Credential Card Preview */}
 {/* Needs-review issue 1130: a plain card, not a button; pressing it only showed a toast. */}
 <View style={[s.credCard, { backgroundColor: theme.surface2, borderColor: theme.border }]}>
 <I name="document" size={16} color={theme.textSub} />
 <View style={{ flex: 1 }}>
 <Text style={{ fontSize: FS.xs, fontWeight: FW.semi, color: theme.text,
 textAlign: AR ? 'right' : 'left' }}>
 {tt('sxo.2b4a3474')}
 </Text>
 <Text style={{ fontSize: 10, color: theme.textSub }}>
 {tt('sxo.dde5407a')}
 </Text>
 </View>
 </View>
 </NCard>
 );
 })}
 </ScrollView>

 {/* FAC-07 staff edit sheet: profile fields (PATCH), suspend/reactivate, password reset —
     the backend endpoints existed; this screen previously offered only create + delete. */}
 <NSheet visible={!!editing} onClose={() => setEditing(null)} title={tt('staffEdit.title')} height={640}>
 <ScrollView contentContainerStyle={{ padding: SP.md, gap: SP.sm }}>
 <NInput label={tt('staffEdit.name')} value={editForm.name || ''} onChange={(v: string) => setEditForm(f => ({ ...f, name: v }))} />
 <NInput label={tt('staffEdit.phone')} value={editForm.phone || ''} onChange={(v: string) => setEditForm(f => ({ ...f, phone: v }))} />
 <NInput label={tt('staffEdit.email')} value={editForm.email || ''} onChange={(v: string) => setEditForm(f => ({ ...f, email: v }))} />
 <NInput label={tt('staffEdit.department')} value={editForm.department || ''} onChange={(v: string) => setEditForm(f => ({ ...f, department: v }))} />
 <NInput label={tt('staffEdit.specialty')} value={editForm.specialty || ''} onChange={(v: string) => setEditForm(f => ({ ...f, specialty: v }))} />
 <NInput label={tt('staffEdit.degree')} value={editForm.degree || ''} onChange={(v: string) => setEditForm(f => ({ ...f, degree: v }))} />
 <NInput label={tt('staffEdit.license')} value={editForm.license_number || ''} onChange={(v: string) => setEditForm(f => ({ ...f, license_number: v }))} />
 <NInput label={tt('staffEdit.experience')} value={editForm.years_experience || ''} onChange={(v: string) => setEditForm(f => ({ ...f, years_experience: v }))} kbType="numeric" />
 <NInput label={tt('staffEdit.fee')} value={editForm.consultation_fee || ''} onChange={(v: string) => setEditForm(f => ({ ...f, consultation_fee: v }))} kbType="numeric" />
 <NBtn label={tt('staffEdit.save')} loading={savingEdit} onPress={saveEdit} style={{ marginTop: SP.sm }} />
 <NBtn label={editing?.status === 'active' ? tt('staffEdit.suspend') : tt('staffEdit.reactivate')} variant="secondary" loading={savingEdit} onPress={toggleSuspend} style={{ marginTop: SP.sm }} />
 <NSecHeader title={tt('staffEdit.resetPassword')} />
 <NInput label={tt('staffEdit.newPassword')} value={newPassword} onChange={setNewPassword} secure />
 <NBtn label={tt('staffEdit.resetPassword')} variant="secondary" loading={savingEdit} onPress={resetPassword} style={{ marginTop: SP.sm }} />
 </ScrollView>
 </NSheet>

 <NConfirm
 visible={!!showDelete}
 title={tt('sxo.eee795ec')}
 msg={tt('sxo.43f45b4c')}
 onOk={deleteStaff}
 onCancel={() => setShowDelete(null)}
 okLabel={tt('sxo.2257cab6')}
 />
 </View>
 );
}

// ══════════════════════════════════════════════════════════════════════════════
// ADD SUB-ACCOUNT SCREEN
