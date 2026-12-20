import { API_BASE } from '../../../constants';
import { buildHeaders } from '../../../security/Security';
import * as Crypto from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { AppointmentStatus } from '../../../types/contracts';
import {
 View, Text, TouchableOpacity, ScrollView, StyleSheet,
 Animated, FlatList, Alert, Dimensions, Switch, TextInput,
 KeyboardAvoidingView, Platform, Linking, ActivityIndicator, Image
} from 'react-native';
import client from '../../../api/client';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, useLang, useAuth, useToast } from '../../../context';
import {
 NBtn, NCard, NInput, NStatCard, NAvatar, NBadge,
 NHeader, NScroll, NSheet, NSearch, NToggle, NSettingsRow,
 NSecHeader, NConfirm, NEmpty, NDivider, NPriceInput, NCheckbox
} from '../../../components/ui';
import { I, IBg, RatingStars } from '../../../components/icons';
import { SP, R, FS, FW, C } from '../../../constants';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as DocumentPicker from 'expo-document-picker';
import { resolveImageUri, resolveGallery } from '../../../utils/imageUrl';
import { useInsuranceCatalog } from '../../../api/catalogs';
import { SK, Vault } from '../../../security/Security';
import { tokens, withAlpha } from '../../../theme/tokens';
import { useUploadsEnabled } from '../../../hooks/useUploadsEnabled';
import { UploadsUnavailable } from '../../../components/UploadsUnavailable';
import { announceScan } from '../../../components/ScanStatusBadge';
import { scanStateOfRequestError, scanOfStored } from '../../../utils/scanRegistry';
import { scanStateOfUpload } from '../../../utils/scanStatus';

export function CertificatesConfigScreen({ onBack }: { onBack: () => void }) {
  const uploadsOn = useUploadsEnabled();
 const { theme } = useTheme(); const { lang, t: tt } = useLang(); const { show } = useToast(); const AR = lang === 'ar';
 const { user } = useAuth();

 const DOC_LABELS: Record<string, { ar: string; en: string }> = {
 national_id: { ar: 'الهوية الوطنية', en: 'National ID' },
 commercial_registration: { ar: 'السجل التجاري', en: 'Commercial Registration' },
 medical_license: { ar: 'الترخيص الطبي (SCFHS)', en: 'Medical License (SCFHS)' },
 vat_certificate: { ar: 'شهادة ضريبة القيمة المضافة', en: 'VAT Certificate' },
 tax_number: { ar: 'الرقم الضريبي', en: 'Tax Number' },
 zakat_certificate: { ar: 'شهادة الزكاة', en: 'Zakat Certificate' },
 iban_letter: { ar: 'خطاب الآيبان البنكي', en: 'IBAN Letter' },
 facility_license: { ar: 'ترخيص المنشأة (وزارة الصحة)', en: 'Facility License (MOH)' },
 professional_cv: { ar: 'السيرة الذاتية المهنية', en: 'Professional CV' },
 profile_photo: { ar: 'الصورة الشخصية', en: 'Profile Photo' },
 // A2-4/U-33: the three optional doctor certificates from the backend enum — they had no
 // label and no upload entry point here, so they could only ever arrive as 'other'.
 academic_certificate: { ar: 'الشهادة الأكاديمية', en: 'Academic Certificate' },
 board_certificate: { ar: 'شهادة البورد', en: 'Board Certificate' },
 malpractice_insurance: { ar: 'تأمين الأخطاء الطبية', en: 'Malpractice Insurance' },
 other: { ar: 'مستند آخر', en: 'Other Document' },
 };
 const OPTIONAL_DOCTOR_CERTS = ['academic_certificate', 'board_certificate', 'malpractice_insurance'];
 const docLabel = (t: string) => { const l = DOC_LABELS[t]; return l ? (AR ? l.ar : l.en) : t; };

 const [docs, setDocs] = useState<any[]>([]);
 const [missing, setMissing] = useState<string[]>([]);
 const [loadingDocs, setLoadingDocs] = useState(true);
 const [loadError, setLoadError] = useState(false);
 const [uploading, setUploading] = useState(false);
 const [pendingDocType, setPendingDocType] = useState<string | null>(null);

 // Real KYC documents from the backend (Cloudinary private storage).
 const loadDocs = useCallback(async () => {
 setLoadingDocs(true);
 setLoadError(false);
 try {
 const res = await client.get('/provider/kyc/documents');
 setDocs(Array.isArray(res.data?.documents) ? res.data.documents : []);
 setMissing(Array.isArray(res.data?.missing) ? res.data.missing : []);
 } catch {
 setLoadError(true);
 } finally {
 setLoadingDocs(false);
 }
 }, []);

 useEffect(() => { loadDocs(); }, []);

 const pickAndUpload = async (docType: string) => {
 try {
 const result = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true });
 if (result.canceled || !result.assets || result.assets.length === 0) return;
 const asset = result.assets[0];
 const mime = asset.mimeType || (asset.name?.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
 setPendingDocType(docType);
 setUploading(true);
 const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'base64' });
 const saved = await client.post('/provider/kyc/documents', {
 doc_type: docType,
 file: { data_base64: base64, mime, original_name: asset.name || `${docType}.pdf` },
 });
 show(tt('cert.bddd7938'), 'success');
 announceScan(show, lang, scanStateOfUpload(saved?.data));
 await loadDocs();
 } catch (err: any) {
 if (scanStateOfRequestError(err) === 'rejected') { announceScan(show, lang, 'rejected'); return; }
 const m = err?.response?.data?.message;
 show(typeof m === 'string' ? m : (tt('cert.ac9d02b8')), 'error');
 } finally {
 setUploading(false);
 setPendingDocType(null);
 }
 };

 const statusMeta = (st: string) => {
 switch (st) {
 case 'approved': case 'verified': return { label: tt('cert.05fbe426'), variant: 'success' as const };
 case 'rejected': return { label: tt('cert.8290f876'), variant: 'danger' as const };
 case 'needs_replacement': return { label: tt('cert.08c490a6'), variant: 'warning' as const };
 case 'under_review': return { label: tt('cert.8323845d'), variant: 'primary' as const };
 default: return { label: tt('cert.9192c261'), variant: 'primary' as const };
 }
 };

 return (
 <View style={{ flex: 1, backgroundColor: theme.bg }}>
 <NHeader title={tt('cert.52c41d52')} onBack={onBack} />
 <ScrollView contentContainerStyle={{ padding: SP.lg, gap: SP.md }}>
 <Text style={{ fontSize: FS.sm, color: theme.textSub, textAlign: AR ? 'right' : 'left', marginBottom: SP.sm }}>
 {tt('cert.d788e79d')}
 </Text>

 {loadingDocs && (
 <View style={{ alignItems: 'center', padding: SP.xl }}>
 <ActivityIndicator size="large" color={theme.primary} />
 </View>
 )}

 {loadError && !loadingDocs && (
 <View style={{ gap: SP.md }}>
 <NEmpty
 title={tt('cert.f7d5dc3a')}
 sub={tt('cert.b9f8e586')}
 />
 <NBtn label={tt('cert.cf333076')} onPress={loadDocs} />
 </View>
 )}

 {!loadingDocs && !loadError && (
 <>
 {docs.length === 0 && missing.length === 0 && (
 <NEmpty
 title={tt('cert.fb45b3fb')}
 sub={tt('cert.1f1fa2a2')}
 />
 )}

 {docs.map((item: any) => {
 const meta = statusMeta(item.review_status || item.status);
 const dateStr = (item.createdAt || item.issued_date || '').slice(0, 10);
 return (
 <NCard key={item.id} style={{ marginBottom: SP.sm }} accent={meta.variant === 'success' ? tokens.success : meta.variant === 'danger' ? tokens.error : tokens.info}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: SP.sm }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, flex: 1, textAlign: AR ? 'right' : 'left' }}>
 {docLabel(item.doc_type)}
 </Text>
 <NBadge label={meta.label} variant={meta.variant} size="xs" />
 </View>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: theme.border, paddingTop: SP.sm }}>
 <Text style={{ fontSize: FS.xs, color: theme.textSub }}>
 {item.doc_number ? (tt('tpan.e19f19b3', { p1: String(item.doc_number) })) : docLabel(item.doc_type)}
 </Text>
 <Text style={{ fontSize: FS.xs, color: theme.textSub }}>{dateStr}</Text>
 </View>
 {(item.review_status === 'rejected' || item.review_status === 'needs_replacement') && (
 <View style={{ marginTop: SP.sm }}>
 {uploadsOn ? (
<NBtn
 label={tt('cert.a59dd3eb')}
 size="sm"
 variant="outline"
 loading={uploading && pendingDocType === item.doc_type}
 onPress={() => pickAndUpload(item.doc_type)}
 />
) : <UploadsUnavailable />}
 </View>
 )}
 </NCard>
 );
 })}

 {missing.length > 0 && (
 <>
 <NSecHeader title={tt('cert.be7646a4')} />
 {missing.map((t: string) => (
 <NCard key={t} style={{ marginBottom: SP.sm, borderColor: theme.warn, borderWidth: 1 }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, flex: 1, textAlign: AR ? 'right' : 'left' }}>{docLabel(t)}</Text>
 <NBadge label={tt('cert.b4bde92d')} variant="warning" size="xs" />
 </View>
 <View style={{ marginTop: SP.sm }}>
 {uploadsOn ? (
<NBtn
 label={uploading && pendingDocType === t ? (tt('cert.0ae826e9')) : (tt('cert.37988192'))}
 size="sm"
 loading={uploading && pendingDocType === t}
 disabled={uploading}
 onPress={() => pickAndUpload(t)}
 />
) : <UploadsUnavailable />}
 </View>
 </NCard>
 ))}
 </>
 )}

 {/* A2-4/U-33: optional doctor certificates can be uploaded proactively (they are never in
     the required `missing` list). Shown to doctors only; types already on file are skipped —
     re-uploads of an existing type ride the rejected/needs-replacement button above. */}
 {(user as any)?.providerType === 'doctor' && OPTIONAL_DOCTOR_CERTS.some(t => !docs.some((d: any) => d.doc_type === t)) && (
 <>
 <NSecHeader title={tt('certs.optionalTitle')} />
 {OPTIONAL_DOCTOR_CERTS.filter(t => !docs.some((d: any) => d.doc_type === t)).map((t: string) => (
 <NCard key={t} style={{ marginBottom: SP.sm }}>
 <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, flex: 1, textAlign: AR ? 'right' : 'left' }}>{docLabel(t)}</Text>
 <NBadge label={tt('certs.optionalBadge')} variant="default" size="xs" />
 </View>
 <View style={{ marginTop: SP.sm }}>
 {uploadsOn ? (
 <NBtn
 label={uploading && pendingDocType === t ? (tt('cert.0ae826e9')) : (tt('cert.37988192'))}
 size="sm"
 variant="outline"
 loading={uploading && pendingDocType === t}
 disabled={uploading}
 onPress={() => pickAndUpload(t)}
 />
 ) : <UploadsUnavailable />}
 </View>
 </NCard>
 ))}
 </>
 )}

 {uploadsOn ? (
<TouchableOpacity
 onPress={() => pickAndUpload('other')}
 disabled={uploading}
 style={{
 padding: SP.xl,
 borderRadius: R.lg,
 borderWidth: 2,
 borderColor: theme.primary,
 borderStyle: 'dashed',
 alignItems: 'center',
 justifyContent: 'center',
 backgroundColor: `${theme.primary}05`,
 marginTop: SP.md,
 opacity: uploading ? 0.6 : 1,
 }}
 >
 <I name="upload" size={24} color={theme.primary} />
 <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.primary, marginTop: SP.md }}>
 {tt('cert.9b921d87')}
 </Text>
 <Text style={{ fontSize: FS.xs, color: theme.textSub, marginTop: SP.xs }}>
 {tt('cert.339c2800')}
 </Text>
 </TouchableOpacity>
) : <UploadsUnavailable />}
 </>
 )}
 </ScrollView>
 </View>
 );
}

// ══════════════════════════════════════════════════════════════════════════════
// PHOTOS & MEDIA SCREEN
