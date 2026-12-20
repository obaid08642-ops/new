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
import { SP, R, FS, FW, API_BASE, C } from '../../../constants';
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

// ══════════════════════════════════════════════════════════════════════════════
// PATIENT FILE SCREEN
// ══════════════════════════════════════════════════════════════════════════════
export function PatientFileScreen({ patient, onBack }:
 { patient: any; onBack: () => void }) {
 const { theme } = useTheme();
 const { lang, t, t: tt } = useLang();
 const { show } = useToast();
 const AR = lang === 'ar';
 const [activeSection, setActive] = useState('overview');

 // Client CRM States — persisted via provider CRM + blacklist endpoints
 const patientId = String(patient?.patient_id || patient?.id || '');
 const [isVip, setIsVip] = useState(patient?.insurance?.includes('VIP') || false);
 const [isBlocked, setIsBlocked] = useState(false);
 const [isFavorite, setIsFavorite] = useState(false);
 const [customTags, setCustomTags] = useState<string[]>([]);
 const [newTag, setNewTag] = useState('');
 const [crmNotes, setCrmNotes] = useState<Array<{ id: string; date: string; text: string }>>([]);
 const [newNote, setNewNote] = useState('');

 useEffect(() => {
   if (!patientId) return;
   client.get(`/provider/ops/doctor/patient-crm/${encodeURIComponent(patientId)}`).then((res) => {
     const d = res?.data?.data || res?.data || {};
     if (Array.isArray(d.tags)) setCustomTags(d.tags.filter((t: any) => typeof t === 'string'));
     if (Array.isArray(d.notes)) setCrmNotes(d.notes);
     if (typeof d.vip === 'boolean') setIsVip(d.vip);
     if (typeof d.favorite === 'boolean') setIsFavorite(d.favorite);
   }).catch(() => {});
   client.get('/provider/ops/doctor/blacklist').then((res) => {
     const list = Array.isArray(res?.data) ? res.data : [];
     if (list.some((b: any) => String(b.patient_id || b.patientId || b.id) === patientId)) setIsBlocked(true);
   }).catch(() => {});
 }, [patientId]);

 const sections = [
 { k:'overview', ar:'نظرة عامة', en:'Overview' },
 { k:'crm', ar:'إدارة العميل (CRM)', en:'Client CRM' },
 { k:'visits', ar:'الزيارات', en:'Visits' },
 { k:'rx', ar:'الوصفات', en:'Rx' },
 { k:'labs', ar:'التحاليل', en:'Labs' },
 { k:'allergies',ar:'الحساسية', en:'Allergies' },
 ];

 // Tab data (DOC-03): each tab loads its real source the first time it is opened.
 // Visits  ← GET /care/appointments (this doctor's appointments, filtered to this patient)
 // Rx      ← GET /prescriptions/doctor/mine?patient_id= (server-side patient filter)
 // Labs    ← GET /provider/reports/inbound (rows now carry patient_id; filtered to this patient)
 // Allergies has no provider-readable medical-profile endpoint (the backend refuses it without an
 // approved consent contract), so the tab renders the allergy list the queue/booking row itself
 // carries — the same real data the overview shows — never an invented profile.
 const [visits, setVisits] = useState<any[] | null>(null);
 const [rxList, setRxList] = useState<any[] | null>(null);
 const [labReports, setLabReports] = useState<any[] | null>(null);

 useEffect(() => {
   if (!patientId) return;
   if (activeSection === 'visits' && visits === null) {
     client.get('/care/appointments')
       .then((res: any) => {
         const rows = Array.isArray(res?.data) ? res.data : (res?.data?.items || []);
         setVisits(rows.filter((a: any) => String(a?.patient_id || '') === patientId)
           .sort((a: any, b: any) => new Date(b?.slot_start || b?.createdAt || 0).getTime() - new Date(a?.slot_start || a?.createdAt || 0).getTime()));
       })
       .catch(() => setVisits([]));
   }
   if (activeSection === 'rx' && rxList === null) {
     client.get(`/prescriptions/doctor/mine?patient_id=${encodeURIComponent(patientId)}`)
       .then((res: any) => setRxList(Array.isArray(res?.data) ? res.data : (res?.data?.items || [])))
       .catch(() => setRxList([]));
   }
   if (activeSection === 'labs' && labReports === null) {
     client.get('/provider/reports/inbound')
       .then((res: any) => {
         const rows = Array.isArray(res?.data) ? res.data : [];
         setLabReports(rows.filter((r: any) => String(r?.patient_id || '') === patientId));
       })
       .catch(() => setLabReports([]));
   }
 }, [activeSection, patientId, visits, rxList, labReports]);

 const rxSummary = (r: any) => {
   const items: any[] = Array.isArray(r?.items) ? r.items : (Array.isArray(r?.erx) ? r.erx : []);
   const names = items.map((i: any) => i?.name_en || i?.name_ar || i?.medicine_name || i?.name || '').filter(Boolean);
   return { count: items.length, names: names.slice(0, 3).join(' · ') };
 };

 const allergyList: string[] = []
   .concat(patient?.patient_allergies ?? patient?.allergies ?? [])
   .map((a: any) => String(a || '').trim()).filter(Boolean);

 async function persistCrm(patch: any) {
   if (!patientId) return;
   try {
     await client.put(`/provider/ops/doctor/patient-crm/${encodeURIComponent(patientId)}`, patch);
   } catch {
     show(tt('sxb.e1c20f02'), 'error');
   }
 }

 const handleAddTag = () => {
 if (!newTag.trim()) return;
 if (customTags.includes(newTag.trim())) {
 show(tt('sxb.ada16787'), 'warning');
 return;
 }
 const next = [...customTags, newTag.trim()];
 setCustomTags(next);
 setNewTag('');
 persistCrm({ tags: next });
 show(tt('sxb.91038b2f'), 'success');
 };

 const handleRemoveTag = (tag: string) => {
 const next = customTags.filter(t => t !== tag);
 setCustomTags(next);
 persistCrm({ tags: next });
 show(tt('sxb.9c09ac81'), 'info');
 };

 const handleAddNote = () => {
 if (!newNote.trim()) return;
 const dateStr = new Date().toISOString().split('T')[0];
 const next = [{ id: Date.now().toString(), date: dateStr, text: newNote.trim() }, ...crmNotes];
 setCrmNotes(next);
 setNewNote('');
 persistCrm({ notes: next });
 show(tt('sxb.a17d3a35'), 'success');
 };

 const handleToggleVip = (val: boolean) => {
 setIsVip(val);
 persistCrm({ vip: val });
 show(val ? (tt('sxb.b45595d9')) : (tt('sxb.128f2963')), 'success');
 };

 const handleToggleFavorite = (val: boolean) => {
 setIsFavorite(val);
 persistCrm({ favorite: val });
 show(val ? (tt('sxb.d037acef')) : (tt('sxb.c63656f2')), 'success');
 };

 const handleToggleBlocked = async (val: boolean) => {
 if (!patientId) { show(tt('sxb.a35f6c20'), 'error'); return; }
 try {
   if (val) await client.post(`/provider/ops/doctor/blacklist/${encodeURIComponent(patientId)}`, { reason: 'provider_blocked' });
   else await client.delete(`/provider/ops/doctor/blacklist/${encodeURIComponent(patientId)}`);
   setIsBlocked(val);
   show(val ? (tt('sxb.07acdc8a')) : (tt('sxb.ad9f2b24')), 'warning');
 } catch {
   show(tt('sxb.dde44255'), 'error');
 }
 };

 return (
 <View style={{ flex: 1, backgroundColor: theme.bg }}>
 <NScroll>
 <NHeader title={tt('sxb.6f5d2124')} onBack={onBack} />

 {/* Patient info */}
 <NCard style={{ marginBottom: SP.xl }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.lg, alignItems: 'center' }}>
 <NAvatar name={patient?.patient ?? 'مريض'} size={60} />
 <View style={{ flex: 1 }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.xs }}>
 <Text style={{ fontSize: FS.xl, fontWeight: FW.bold, color: theme.text,
 textAlign: AR ? 'right' : 'left' }}>{patient?.patient ?? (tt('sxb.c8b7f288'))}</Text>
 {isFavorite && <Text style={{ fontSize: FS.xl }}></Text>}
 </View>
 <Text style={{ fontSize: FS.sm, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>
 {[patient?.age ? `${patient.age} ${tt('qqah.6a6187b3')}` : '', patient?.gender || '', patient?.blood_type ? `${tt('sxb.fd03e959')}${patient.blood_type}` : ''].filter(Boolean).join(' | ') || '—'}
 </Text>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: SP.sm, marginTop: SP.xs }}>
 {patient?.insurance ? <NBadge label={patient.insurance} variant="primary" size="xs" /> : null}
 {patient?.chronic ? <NBadge label={`${tt('sxb.97b8daf5')}${patient.chronic}`} variant="warning" size="xs" /> : null}
 {isVip && <NBadge label="VIP " variant="success" size="xs" />}
 {isBlocked && <NBadge label={tt('sxb.0d48fd55')} variant="danger" size="xs" />}
 </View>
 </View>
 </View>
 </NCard>

 {/* Sections */}
 <ScrollView horizontal showsHorizontalScrollIndicator={false}
 contentContainerStyle={{ gap: SP.sm, paddingBottom: SP.sm, marginBottom: SP.xl }}>
 {sections.map(sec => (
 <TouchableOpacity key={sec.k} onPress={() => setActive(sec.k)}
 style={[styles.secTab, {
 backgroundColor: activeSection === sec.k ? theme.primary : theme.surface2,
 borderColor: activeSection === sec.k ? theme.primary : theme.border,
 }]}>
 <Text style={{ color: activeSection === sec.k ? '#FFF' : theme.text, fontSize: FS.sm, fontWeight: FW.semi }}>
 {AR ? sec.ar : sec.en}
 </Text>
 </TouchableOpacity>
 ))}
 </ScrollView>

 {/* Content by section */}
 {activeSection === 'overview' && (
 <View style={{ gap: SP.md }}>
 {/* Only what the request carries about this patient (the job queue returns allergies, chronic conditions and blood type);
     nothing is invented: the overview used to show the same diabetes/penicillin record for every patient. */}
 {[
 { ar:'أمراض مزمنة', en:'Chronic Conditions', val: [].concat(patient?.patient_chronic ?? patient?.chronic ?? []).join('، ') || '—' },
 { ar:'الحساسية', en:'Allergies', val: [].concat(patient?.patient_allergies ?? patient?.allergies ?? []).join('، ') || '—' },
 { ar:'فصيلة الدم', en:'Blood Type', val: patient?.patient_blood_type ?? patient?.blood_type ?? '—' },
 ].map((row, i) => (
 <NCard key={i} style={{ padding: SP.lg }}>
 <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>{AR ? row.ar : row.en}</Text>
 <Text style={{ fontSize: FS.md, fontWeight: FW.semi, color: theme.text,
 textAlign: AR ? 'right' : 'left', marginTop: SP.xs }}>{row.val}</Text>
 </NCard>
 ))}
 </View>
 )}

 {activeSection === 'crm' && (
 <View style={{ gap: SP.xl }}>
 {/* Toggles */}
 <NCard style={{ gap: SP.lg }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left' }}>
 {tt('sxb.ce267dc7')}
 </Text>
 <NToggle
 label={tt('sxb.aa4a7ba6')}
 sub={tt('sxb.1ed9a61f')}
 value={isVip}
 onChange={handleToggleVip}
 />
 <NDivider style={{ marginVertical: SP.xs }} />
 <NToggle
 label={tt('sxb.c33855b3')}
 sub={tt('sxb.c78f20a5')}
 value={isFavorite}
 onChange={handleToggleFavorite}
 />
 <NDivider style={{ marginVertical: SP.xs }} />
 <NToggle
 label={tt('sxb.a9354140')}
 sub={tt('sxb.7188f891')}
 value={isBlocked}
 onChange={handleToggleBlocked}
 />
 </NCard>

 {/* Block Warning Card */}
 {isBlocked && (
 <NCard style={{ backgroundColor: theme.dangerBg, borderColor: theme.danger }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md }}>
 <Text style={{ fontSize: 24 }}></Text>
 <Text style={{ flex: 1, fontSize: FS.sm, color: theme.danger, fontWeight: FW.bold, textAlign: AR ? 'right' : 'left' }}>
 {tt('sxb.49dd7c99')}
 </Text>
 </View>
 </NCard>
 )}

 {/* Custom CRM Tags */}
 <NCard style={{ gap: SP.md }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left' }}>
 {tt('sxb.dbeffa8a')}
 </Text>
 
 {/* Tags List */}
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: SP.xs, marginVertical: SP.xs }}>
 {customTags.map((tag, idx) => (
 <TouchableOpacity
 key={idx}
 onPress={() => handleRemoveTag(tag)}
 style={{
 flexDirection: AR ? 'row-reverse' : 'row',
 alignItems: 'center',
 backgroundColor: theme.primaryLight,
 paddingHorizontal: SP.md,
 paddingVertical: 4,
 borderRadius: R.full,
 gap: 4
 }}
 >
 <Text style={{ color: theme.primary, fontSize: FS.xs, fontWeight: FW.bold }}>{tag}</Text>
 <Text style={{ color: theme.primary, fontSize: 10 }}>×</Text>
 </TouchableOpacity>
 ))}
 {customTags.length === 0 && (
 <Text style={{ fontSize: FS.xs, color: theme.textSub }}>
 {tt('sxb.7ef358a8')}
 </Text>
 )}
 </View>

 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, alignItems: 'center' }}>
 <View style={{ flex: 1 }}>
 <NInput
 placeholder={tt('sxb.4f19278c')}
 value={newTag}
 onChange={setNewTag}
 />
 </View>
 <TouchableOpacity
 onPress={handleAddTag}
 style={{
 backgroundColor: theme.primary,
 width: 44,
 height: 44,
 borderRadius: R.md,
 alignItems: 'center',
 justifyContent: 'center'
 }}
 >
 <Text style={{ color: C.white, fontSize: 24, fontWeight: FW.bold }}>+</Text>
 </TouchableOpacity>
 </View>
 </NCard>

 {/* Provider Private Notes */}
 <NCard style={{ gap: SP.md }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left' }}>
 {tt('sxb.2574d15d')}
 </Text>

 <NInput
 placeholder={tt('sxb.ab888687')}
 value={newNote}
 onChange={setNewNote}
 multi
 lines={3}
 />
 <NBtn
 label={tt('sxb.a9e7da12')}
 onPress={handleAddNote}
 disabled={!newNote.trim()}
 />

 <NDivider style={{ marginVertical: SP.sm }} />

 <View style={{ gap: SP.md }}>
 {crmNotes.map(note => (
 <View
 key={note.id}
 style={{
 backgroundColor: theme.surface2,
 padding: SP.md,
 borderRadius: R.md,
 borderLeftWidth: AR ? 0 : 3,
 borderRightWidth: AR ? 3 : 0,
 borderColor: theme.primary
 }}
 >
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', marginBottom: 4 }}>
 <Text style={{ fontSize: 10, color: theme.textSub }}>{note.date}</Text>
 <Text style={{ fontSize: 10, color: theme.primary, fontWeight: FW.bold }}>{tt('sxb.2fe2b3ae')}</Text>
 </View>
 <Text style={{ fontSize: FS.sm, color: theme.text, textAlign: AR ? 'right' : 'left', lineHeight: 18 }}>
 {note.text}
 </Text>
 </View>
 ))}
 </View>
 </NCard>
 </View>
 )}

 {activeSection === 'visits' && (
 <View style={{ gap: SP.md }}>
 {visits === null ? (
 <ActivityIndicator color={theme.primary} style={{ marginTop: SP.xl }} />
 ) : visits.length === 0 ? (
 <NEmpty icon="calendar" title={tt('patientFile.noVisits')} />
 ) : visits.map((a: any) => (
 <NCard key={String(a.id)} style={{ padding: SP.lg }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.semi, color: theme.text, textAlign: AR ? 'right' : 'left' }}>
 {a.slot_start ? new Date(a.slot_start).toLocaleString(AR ? 'ar-SA-u-ca-gregory' : 'en-GB') : '—'}
 </Text>
 <NBadge label={String(a.status || '')} variant="primary" size="xs" />
 </View>
 {(a.visit_type || a.mode || a.type) ? (
 <Text style={{ fontSize: FS.sm, color: theme.textSub, textAlign: AR ? 'right' : 'left', marginTop: SP.xs }}>
 {String(a.visit_type || a.mode || a.type)}
 </Text>
 ) : null}
 </NCard>
 ))}
 </View>
 )}

 {activeSection === 'rx' && (
 <View style={{ gap: SP.md }}>
 {rxList === null ? (
 <ActivityIndicator color={theme.primary} style={{ marginTop: SP.xl }} />
 ) : rxList.length === 0 ? (
 <NEmpty icon="document" title={tt('patientFile.noRx')} />
 ) : rxList.map((r: any) => {
 const line = rxSummary(r);
 return (
 <NCard key={String(r.id)} style={{ padding: SP.lg }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.semi, color: theme.text, flex: 1, textAlign: AR ? 'right' : 'left' }}>
 {line.names || tt('patientFile.noRx')}
 </Text>
 {r.status ? <NBadge label={String(r.status)} variant="primary" size="xs" /> : null}
 </View>
 <Text style={{ fontSize: FS.sm, color: theme.textSub, textAlign: AR ? 'right' : 'left', marginTop: SP.xs }}>
 {[line.count ? `${line.count} ×` : '', r.diagnosis || '', r.createdAt ? new Date(r.createdAt).toLocaleDateString(AR ? 'ar-SA-u-ca-gregory' : 'en-GB') : ''].filter(Boolean).join(' · ')}
 </Text>
 </NCard>
 );
 })}
 </View>
 )}

 {activeSection === 'labs' && (
 <View style={{ gap: SP.md }}>
 {labReports === null ? (
 <ActivityIndicator color={theme.primary} style={{ marginTop: SP.xl }} />
 ) : labReports.length === 0 ? (
 <NEmpty icon="document" title={tt('patientFile.noLabs')} />
 ) : labReports.map((r: any) => (
 <NCard key={String(r.id)} style={{ padding: SP.lg }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.semi, color: theme.text, flex: 1, textAlign: AR ? 'right' : 'left' }}>
 {r.test_name || '—'}
 </Text>
 <NBadge label={r.kind === 'RADIOLOGY' ? tt('patientFile.kindRadiology') : tt('patientFile.kindLab')} variant="primary" size="xs" />
 </View>
 <Text style={{ fontSize: FS.sm, color: theme.textSub, textAlign: AR ? 'right' : 'left', marginTop: SP.xs }}>
 {[r.status || '', (r.published_at || r.created_at) ? new Date(r.published_at || r.created_at).toLocaleDateString(AR ? 'ar-SA-u-ca-gregory' : 'en-GB') : ''].filter(Boolean).join(' · ')}
 </Text>
 {r.report_url ? (
 <TouchableOpacity onPress={() => { Linking.openURL(String(r.report_url)).catch(() => {}); }} style={{ marginTop: SP.sm }}>
 <Text style={{ fontSize: FS.sm, color: theme.primary, fontWeight: FW.semi, textAlign: AR ? 'right' : 'left' }}>{tt('patientFile.viewReport')}</Text>
 </TouchableOpacity>
 ) : null}
 </NCard>
 ))}
 </View>
 )}

 {activeSection === 'allergies' && (
 <View style={{ gap: SP.md }}>
 {allergyList.length === 0 ? (
 <NEmpty icon="shield" title={tt('patientFile.noAllergies')} sub={tt('patientFile.allergiesNote')} />
 ) : (
 <>
 <NCard style={{ padding: SP.lg, gap: SP.sm }}>
 {allergyList.map((a, i) => (
 <Text key={i} style={{ fontSize: FS.md, fontWeight: FW.semi, color: theme.text, textAlign: AR ? 'right' : 'left' }}>• {a}</Text>
 ))}
 </NCard>
 <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>{tt('patientFile.allergiesNote')}</Text>
 </>
 )}
 </View>
 )}
 </NScroll>
 </View>
 );
}
