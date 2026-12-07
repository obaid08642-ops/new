import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, Share } from 'react-native';
import client from '../../../api/client';
import { useTheme, useLang, useAuth, useToast } from '../../../context';
import { NBtn, NCard, NInput, NHeader, NAvatar, NToggle, NSecHeader, NProfileImageUploader } from '../../../components/ui';
import { I, IBg } from '../../../components/icons';
import { SP, R, FS, FW, publicPageUrl } from '../../../constants';
import { useUploadsEnabled } from '../../../hooks/useUploadsEnabled';
import { UploadsUnavailable } from '../../../components/UploadsUnavailable';
import { announceScan } from '../../../components/ScanStatusBadge';
import { scanStateOfRequestError, scanOfStored } from '../../../utils/scanRegistry';
import { scanStateOfUpload } from '../../../utils/scanStatus';

// One profile editor for every provider role. Same record, same calls for all:
//   GET /provider/profile, PATCH /provider/profile (and the image calls inside NProfileImageUploader).
// Sections: profile (names, bio, website + role fields), location (doctor map, radius, fee), public page (toggle, social link).
// Only the fields the provider changed are sent, so an untouched section never creates an admin change request.
export type ProfileEditorRole = 'doctor' | 'nursing' | 'other';
export type ProfileSection = 'profile' | 'location' | 'public';

const SECTIONS_BY_ROLE: Record<ProfileEditorRole, ProfileSection[]> = {
  doctor: ['profile', 'location', 'public'],
  nursing: ['profile', 'public'],
  other: ['profile', 'public'],
};

interface ProfileForm {
  nameAr: string; nameEn: string; descAr: string; descEn: string; website: string;
  exp: string; specialty: string; degree: string; licence: string; clinicImages: string[];
  avatarId: string;
  pin: { lat: number; lng: number } | null; radius: string; fee: string;
  active: boolean; social: string;
}

interface ProfileResponse {
  display_name_ar?: string; display_name_en?: string; description_ar?: string; description_en?: string; bio?: string;
  website?: string; years_of_experience?: number | string; specialty?: string; degree?: string; medical_license_number?: string;
  profile_image_id?: string; clinic_images?: unknown[];
  geo?: { lat?: number | string; lng?: number | string }; max_delivery_radius_km?: number | string | null; delivery_fee?: number | string | null;
  public_eligibility?: boolean; social?: { website?: string; url?: string }; slug?: string;
  /** credential changes waiting for admin review (specialty, degree, licence): shown as "pending review" */
  pending_credentials?: { fields?: Record<string, string> } | null;
}

const EMPTY: ProfileForm = {
  nameAr: '', nameEn: '', descAr: '', descEn: '', website: '', exp: '', specialty: '', degree: '', licence: '', clinicImages: [],
  avatarId: '', pin: null, radius: '10', fee: '0', active: false, social: '',
};

function toForm(p: ProfileResponse): ProfileForm {
  const lat = Number(p.geo?.lat); const lng = Number(p.geo?.lng);
  return {
    nameAr: p.display_name_ar || '', nameEn: p.display_name_en || '',
    descAr: p.description_ar || '', descEn: p.description_en || '', website: p.website || '',
    exp: p.years_of_experience != null ? String(p.years_of_experience) : '',
    specialty: p.specialty || '', degree: p.degree || '', licence: p.medical_license_number || '',
    clinicImages: Array.isArray(p.clinic_images) ? p.clinic_images.filter((x): x is string => typeof x === 'string') : [],
    avatarId: p.profile_image_id || '',
    pin: Number.isFinite(lat) && Number.isFinite(lng) && lat && lng ? { lat, lng } : null,
    radius: p.max_delivery_radius_km != null ? String(p.max_delivery_radius_km) : '10',
    fee: p.delivery_fee != null ? String(p.delivery_fee) : '0',
    active: Boolean(p.public_eligibility),
    social: p.social?.website || p.social?.url || '',
  };
}

/** Pure: the PATCH body for the fields that differ from what was loaded. Exported for tests. */
export function buildProfilePatch(base: ProfileForm, cur: ProfileForm, role: ProfileEditorRole): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const sections = SECTIONS_BY_ROLE[role];
  if (sections.includes('profile')) {
    if (cur.nameAr !== base.nameAr) out.display_name_ar = cur.nameAr;
    if (cur.nameEn !== base.nameEn) out.display_name_en = cur.nameEn;
    if (cur.descAr !== base.descAr) out.description_ar = cur.descAr;
    if (cur.descEn !== base.descEn) out.description_en = cur.descEn;
    if (cur.website !== base.website) out.website = cur.website;
    if (cur.avatarId && cur.avatarId !== base.avatarId) out.profile_image_id = cur.avatarId;
    // a credential field: the backend never writes it directly — it becomes a pending change the admin reviews (credential-changes.ts)
    if (cur.licence !== base.licence) out.medical_license_number = cur.licence;
    if (role === 'doctor') {
      if (cur.exp !== base.exp) out.years_of_experience = parseInt(cur.exp, 10) || 0;
      if (cur.specialty !== base.specialty) out.specialty = cur.specialty;
      if (cur.degree !== base.degree) out.degree = cur.degree;
      if (cur.clinicImages.join('|') !== base.clinicImages.join('|')) out.clinic_images = cur.clinicImages;
    }
  }
  if (sections.includes('location')) {
    if (cur.pin && (cur.pin.lat !== base.pin?.lat || cur.pin.lng !== base.pin?.lng)) out.geo = { lat: cur.pin.lat, lng: cur.pin.lng };
    if (cur.radius !== base.radius) out.max_delivery_radius_km = Number(cur.radius);
    if (cur.fee !== base.fee) out.delivery_fee = Number(cur.fee) || 0;
  }
  if (sections.includes('public')) {
    if (cur.active !== base.active) out.public_eligibility = cur.active;
    if (cur.social.trim() !== base.social.trim()) out.social = { website: cur.social.trim() };
  }
  return out;
}

export function ProviderProfileEditor({ role, onBack, initialSection }: { role: ProfileEditorRole; onBack: () => void; initialSection?: ProfileSection }) {
  const uploadsOn = useUploadsEnabled();
  const { theme } = useTheme(); const { lang, t, t: tt } = useLang(); const { show } = useToast(); const { user } = useAuth();
  const AR = lang === 'ar';
  const [pendingCred, setPendingCred] = useState<Record<string, string>>({});
  const sections = SECTIONS_BY_ROLE[role];
  const [section, setSection] = useState<ProfileSection>(initialSection && sections.includes(initialSection) ? initialSection : sections[0]);
  const [base, setBase] = useState<ProfileForm>(EMPTY);
  const [form, setForm] = useState<ProfileForm>(EMPTY);
  const [slug, setSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingClinic, setUploadingClinic] = useState(false);
  const [locating, setLocating] = useState(false);
  const set = useCallback(<K extends keyof ProfileForm>(k: K, v: ProfileForm[K]) => setForm(prev => ({ ...prev, [k]: v })), []);

  useEffect(() => {
    let alive = true;
    client.get('/provider/profile').then((res) => {
      if (!alive) return;
      const p: ProfileResponse = res?.data?.data || res?.data || {};
      const f = toForm(p);
      setBase(f); setForm(f); setSlug(p.slug || null); setPendingCred(p.pending_credentials?.fields ?? {});
    }).catch(() => {
      if (alive) show(tt('ppe.bcc8f90d'), 'error');
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const handleSave = async () => {
    if (sections.includes('location') && form.pin === null && base.pin === null && (form.radius !== base.radius || form.fee !== base.fee)) {
      show(tt('ppe.c2801663'), 'error'); return;
    }
    const r = Number(form.radius);
    if (sections.includes('location') && (!Number.isFinite(r) || r < 0)) { show(tt('ppe.7032dd0c'), 'error'); return; }
    const patch = buildProfilePatch(base, form, role);
    if (Object.keys(patch).length === 0) { show(tt('ppe.adb640e4'), 'info'); return; }
    setSaving(true);
    try {
      const res: any = await client.patch('/provider/profile', patch);
      const credSent = Array.isArray(res?.data?.credentials_pending) && res.data.credentials_pending.length > 0;
      show(credSent ? t('profile.credential.sent') : (tt('ppe.14f4e375')), 'success');
      onBack();
    } catch (err) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      show(msg || (tt('ppe.96bbe378')), 'error');
    } finally { setSaving(false); }
  };

  async function useMyLocation() {
    setLocating(true);
    try {
      const { requestForegroundPermissionsAsync, getCurrentPositionAsync } = await import('expo-location');
      const perm = await requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') { show(tt('ppe.2100c613'), 'error'); return; }
      const pos = await getCurrentPositionAsync({});
      set('pin', { lat: pos.coords.latitude, lng: pos.coords.longitude });
    } catch {
      show(tt('ppe.92016fb1'), 'error');
    } finally { setLocating(false); }
  }

  async function addClinicImage() {
    try {
      const DocPicker = await import('expo-document-picker');
      const picked = await DocPicker.getDocumentAsync({ type: 'image/*', copyToCacheDirectory: true });
      const asset = picked.canceled ? undefined : picked.assets?.[0];
      if (!asset?.uri) return;
      setUploadingClinic(true);
      const { ProviderApi } = await import('../../../api/provider');
      const id = await ProviderApi.uploadFile(asset.uri, asset.mimeType || 'image/jpeg', asset.name || 'clinic.jpg');
      if (typeof id === 'string' && id) { set('clinicImages', [...form.clinicImages, id]); announceScan(show, lang, scanOfStored(id)); }
      else show(tt('ppe.59cfd960'), 'error');
    } catch (e) {
      if (scanStateOfRequestError(e) === 'rejected') announceScan(show, lang, 'rejected');
      else show(tt('ppe.59cfd960'), 'error');
    } finally { setUploadingClinic(false); }
  }

  const sectionLabel: Record<ProfileSection, string> = {
    profile: tt('ppe.59a58272'),
    location: tt('ppe.db9a56d5'),
    public: tt('ppe.eabbd941'),
  };
  const title = role === 'nursing' ? (tt('ppe.98b10900'))
    : sections.length === 1 ? (tt('ppe.477b5921'))
    : (tt('ppe.36e97817'));
  const publicUrl = publicPageUrl(user?.role, slug, lang);
  const row = AR ? 'row-reverse' : 'row';

  const profileSection = (
    <View style={{ gap: SP.lg }}>
      <NCard style={{ alignItems: 'center', paddingVertical: SP.xl }}>
        <NAvatar name={form.nameEn || user?.displayName} size={80} />
        <NProfileImageUploader
          ownerType={role === 'nursing' ? 'nurse' : 'doctor'}
          onProcessComplete={(urls) => { set('avatarId', urls.processed); show(tt('ppe.c6017e99'), 'success'); }}
        />
      </NCard>
      <NInput label={tt('ppe.649509f0')} value={form.nameAr} onChange={(v: string) => set('nameAr', v)} required />
      <NInput label={tt('ppe.d45dd841')} value={form.nameEn} onChange={(v: string) => set('nameEn', v)} required />
      <NInput label={tt('ppe.97ba5cba')} value={form.descAr} onChange={(v: string) => set('descAr', v)} multi lines={3} />
      <NInput label={tt('ppe.57506e5a')} value={form.descEn} onChange={(v: string) => set('descEn', v)} multi lines={3} />
      {role === 'doctor' && <NInput label={tt('ppe.4ca1465a')} value={form.exp} onChange={(v: string) => set('exp', v)} kbType="numeric" />}
      <NInput label={tt('ppe.a10e480e')} value={form.website} onChange={(v: string) => set('website', v)} />
      <NInput label={t('profile.credential.license_number')} value={form.licence} onChange={(v: string) => set('licence', v)} />
      {pendingCred.medical_license_number ? <Text style={{ fontSize: FS.xs, color: theme.warn }}>{t('profile.credential.pending', { value: pendingCred.medical_license_number })}</Text> : null}
      {role === 'doctor' && (
        <>
          <NInput label={tt('ppe.de60b396')} value={form.specialty} onChange={(v: string) => set('specialty', v)} />
          {pendingCred.specialty ? <Text style={{ fontSize: FS.xs, color: theme.warn }}>{t('profile.credential.pending', { value: pendingCred.specialty })}</Text> : null}
          <NInput label={tt('ppe.e84f2f98')} value={form.degree} onChange={(v: string) => set('degree', v)} />
          {pendingCred.degree ? <Text style={{ fontSize: FS.xs, color: theme.warn }}>{t('profile.credential.pending', { value: pendingCred.degree })}</Text> : null}
          <NSecHeader title={tt('ppe.7171854b')} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: row, gap: SP.md }}>
              {uploadsOn ? (
<TouchableOpacity onPress={addClinicImage} style={{ width: 100, height: 100, borderRadius: R.md, backgroundColor: theme.surface2, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border, borderStyle: 'dashed' }}>
                <I name="plus" size={24} color={theme.primary} />
                <Text style={{ fontSize: FS.xs, color: theme.primary, marginTop: SP.xs }}>{uploadingClinic ? (tt('ppe.e49dd8d1')) : (tt('ppe.8fc87ec3'))}</Text>
              </TouchableOpacity>
) : <UploadsUnavailable />}
              {form.clinicImages.map((id) => (
                <View key={id} style={{ width: 100, height: 100, borderRadius: R.md, backgroundColor: theme.surface2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
                  <TouchableOpacity onPress={() => set('clinicImages', form.clinicImages.filter((x) => x !== id))} style={{ position: 'absolute', top: 4, right: 4, zIndex: 10, width: 24, height: 24, borderRadius: 12, backgroundColor: theme.danger, alignItems: 'center', justifyContent: 'center' }}>
                    <I name="close" size={12} color={theme.textInv} />
                  </TouchableOpacity>
                  <IBg name="image" size={32} color={theme.textSub} bg="transparent" />
                </View>
              ))}
            </View>
          </ScrollView>
        </>
      )}
    </View>
  );

  const locationSection = (() => {
    // the map is only needed here, so it is loaded when this section is opened.
    const Maps = require('../../../components/PlatformMap');
    const MapView = Maps.default; const Marker = Maps.Marker;
    return (
      <View style={{ gap: SP.md }}>
        <NSecHeader title={tt('ppe.20a4e09e')} />
        <View style={{ height: 260, borderRadius: R.xl, overflow: 'hidden', borderWidth: 1, borderColor: theme.border }}>
          <MapView
            style={{ flex: 1 }}
            initialRegion={{ latitude: form.pin?.lat || 24.7136, longitude: form.pin?.lng || 46.6753, latitudeDelta: 0.02, longitudeDelta: 0.02 }}
            onPress={(e: { nativeEvent: { coordinate: { latitude: number; longitude: number } } }) => set('pin', { lat: e.nativeEvent.coordinate.latitude, lng: e.nativeEvent.coordinate.longitude })}
          >
            {form.pin && <Marker coordinate={{ latitude: form.pin.lat, longitude: form.pin.lng }} />}
          </MapView>
        </View>
        <NBtn label={locating ? (tt('ppe.a8cd6945')) : (tt('ppe.a14f902e'))} variant="outline" onPress={useMyLocation} />
        <NSecHeader title={tt('ppe.6e0270b7')} />
        <NCard>
          <View style={{ flexDirection: row, alignItems: 'center', justifyContent: 'space-between', marginBottom: SP.md }}>
            <Text style={{ fontSize: FS.sm, color: theme.text }}>{tt('ppe.01da4cad')}</Text>
            <NInput label="" value={form.radius} onChange={(v: string) => set('radius', v)} kbType="numeric" style={{ width: 100, marginVertical: 0 }} />
          </View>
          <View style={{ flexDirection: row, alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: FS.sm, color: theme.text }}>{tt('ppe.ffc709f9')}</Text>
            <NInput label="" value={form.fee} onChange={(v: string) => set('fee', v)} kbType="numeric" style={{ width: 100, marginVertical: 0 }} />
          </View>
        </NCard>
      </View>
    );
  });

  const publicSection = (
    <View style={{ gap: SP.xl }}>
      <NCard>
        <NToggle
          label={tt('ppe.34447cfa')}
          sub={tt('ppe.ef367b0a')}
          value={form.active}
          onChange={(v: boolean) => set('active', v)}
        />
      </NCard>
      <NInput label={tt('ppe.184eb9cd')} value={form.social} onChange={(v: string) => set('social', v)} />
      {publicUrl && (
        <NCard style={{ backgroundColor: theme.primaryLight, borderColor: theme.primary }}>
          <View style={{ flexDirection: row, justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ flex: 1, fontSize: FS.sm, color: theme.primary, fontWeight: FW.bold }}>{publicUrl}</Text>
            <TouchableOpacity
              onPress={async () => { try { await Share.share({ message: publicUrl }); } catch { show(tt('ppe.580ca6a8'), 'error'); } }}
              style={{ padding: SP.sm }}>
              <Text style={{ color: theme.primary, fontWeight: FW.bold }}>{tt('ppe.3040b9d9')}</Text>
            </TouchableOpacity>
          </View>
        </NCard>
      )}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={title} onBack={onBack} />
      {sections.length > 1 && (
        <View style={{ flexDirection: row, gap: SP.sm, paddingHorizontal: SP.xl, paddingBottom: SP.sm }}>
          {sections.map((s) => (
            <TouchableOpacity key={s} onPress={() => setSection(s)}
              style={{ flex: 1, paddingVertical: SP.sm, borderRadius: R.lg, borderWidth: 1.5, alignItems: 'center', backgroundColor: section === s ? theme.primary : theme.surface2, borderColor: section === s ? theme.primary : theme.border }}>
              <Text style={{ fontSize: FS.xs, fontWeight: FW.semi, color: section === s ? theme.textInv : theme.text }}>{sectionLabel[s]}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      <ScrollView contentContainerStyle={{ padding: SP.xl, gap: SP.lg }}>
        {loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: SP.xl }} /> : (
          <>
            {section === 'profile' && profileSection}
            {section === 'location' && locationSection()}
            {section === 'public' && publicSection}
            <NBtn label={tt('ppe.2ef3ecca')} onPress={handleSave} loading={saving} style={{ marginTop: SP.lg }} />
          </>
        )}
      </ScrollView>
    </View>
  );
}
