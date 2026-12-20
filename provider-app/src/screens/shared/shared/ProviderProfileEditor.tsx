import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, Share } from 'react-native';
import client from '../../../api/client';
import { useTheme, useLang, useAuth, useToast } from '../../../context';
import { NBtn, NCard, NInput, NHeader, NAvatar, NToggle, NSecHeader, NProfileImageUploader } from '../../../components/ui';
import { I } from '../../../components/icons';
import { SP, R, FS, FW, publicPageUrl } from '../../../constants';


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
  exp: string; specialty: string; degree: string; licence: string;
  avatarId: string;
  pin: { lat: number; lng: number } | null; radius: string; fee: string;
  active: boolean; social: string;
  // D-2 (doctor only): education history, priced procedures and follow-up pricing — the fields
  // onboarding step 3 stores but this editor never surfaced. Years/prices stay strings in the
  // form and are converted in buildProfilePatch.
  education: Array<{ university: string; graduation_year: string; fellowship_board: string }>;
  procedures: Array<{ name_ar: string; name_en: string; price: string }>;
  followUpPrice: string; followUpWindow: string;
}

interface ProfileResponse {
  display_name_ar?: string; display_name_en?: string; description_ar?: string; description_en?: string; bio?: string;
  website?: string; years_of_experience?: number | string; specialty?: string; degree?: string; medical_license_number?: string;
  profile_image_id?: string;
  education?: Array<{ university?: string; graduation_year?: number | null; fellowship_board?: string | null }> | null;
  procedures?: Array<{ name_ar?: string; name_en?: string | null; price?: number | null }> | null;
  follow_up_price?: number | null; follow_up_window_days?: number | null;
  geo?: { lat?: number | string; lng?: number | string }; max_delivery_radius_km?: number | string | null; delivery_fee?: number | string | null;
  public_eligibility?: boolean; social?: { website?: string; url?: string }; slug?: string;
  /** credential changes waiting for admin review (specialty, degree, licence): shown as "pending review" */
  pending_credentials?: { fields?: Record<string, string> } | null;
}

const EMPTY: ProfileForm = {
  nameAr: '', nameEn: '', descAr: '', descEn: '', website: '', exp: '', specialty: '', degree: '', licence: '',
  avatarId: '', pin: null, radius: '10', fee: '0', active: false, social: '',
  education: [], procedures: [], followUpPrice: '', followUpWindow: '',
};

function toForm(p: ProfileResponse): ProfileForm {
  const lat = Number(p.geo?.lat); const lng = Number(p.geo?.lng);
  return {
    nameAr: p.display_name_ar || '', nameEn: p.display_name_en || '',
    descAr: p.description_ar || '', descEn: p.description_en || '', website: p.website || '',
    exp: p.years_of_experience != null ? String(p.years_of_experience) : '',
    specialty: p.specialty || '', degree: p.degree || '', licence: p.medical_license_number || '',
    education: Array.isArray(p.education) ? p.education.map((e) => ({
      university: e?.university || '',
      graduation_year: e?.graduation_year != null ? String(e.graduation_year) : '',
      fellowship_board: e?.fellowship_board || '',
    })) : [],
    procedures: Array.isArray(p.procedures) ? p.procedures.map((x) => ({
      name_ar: x?.name_ar || '', name_en: x?.name_en || '',
      price: x?.price != null ? String(x.price) : '',
    })) : [],
    followUpPrice: p.follow_up_price != null ? String(p.follow_up_price) : '',
    followUpWindow: p.follow_up_window_days != null ? String(p.follow_up_window_days) : '',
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
      // DOC-09: clinic_images is NOT patched here any more. The gallery has ONE write path —
      // Media settings (POST /provider/settings/delta, reviewed before it goes public). This
      // editor used to PATCH the same field through a second delta queue, so the two screens
      // disagreed about what was live.
      // D-2: education / procedures / follow-up pricing, in the exact shapes onboarding stores.
      const edu = cur.education.filter((e) => e.university.trim() || e.graduation_year.trim() || e.fellowship_board.trim())
        .map((e) => ({
          university: e.university.trim(),
          graduation_year: e.graduation_year.trim() ? parseInt(e.graduation_year, 10) : null,
          fellowship_board: e.fellowship_board.trim() || null,
        }));
      const baseEdu = base.education.filter((e) => e.university.trim() || e.graduation_year.trim() || e.fellowship_board.trim())
        .map((e) => ({
          university: e.university.trim(),
          graduation_year: e.graduation_year.trim() ? parseInt(e.graduation_year, 10) : null,
          fellowship_board: e.fellowship_board.trim() || null,
        }));
      if (JSON.stringify(edu) !== JSON.stringify(baseEdu)) out.education = edu;
      const procs = cur.procedures.filter((x) => x.name_ar.trim() || x.name_en.trim() || x.price.trim())
        .map((x) => ({ name_ar: x.name_ar.trim(), name_en: x.name_en.trim() || null, price: Number(x.price) || 0 }));
      const baseProcs = base.procedures.filter((x) => x.name_ar.trim() || x.name_en.trim() || x.price.trim())
        .map((x) => ({ name_ar: x.name_ar.trim(), name_en: x.name_en.trim() || null, price: Number(x.price) || 0 }));
      if (JSON.stringify(procs) !== JSON.stringify(baseProcs)) out.procedures = procs;
      // (clearing back to empty sends nothing: the PATCH contract has no null form for these two)
      if (cur.followUpPrice !== base.followUpPrice && cur.followUpPrice.trim()) out.follow_up_price = Number(cur.followUpPrice);
      if (cur.followUpWindow !== base.followUpWindow && cur.followUpWindow.trim()) out.follow_up_window_days = parseInt(cur.followUpWindow, 10);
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
          {/* DOC-09: the clinic gallery is edited ONLY in Media settings (its own reviewed
              delta path); it is intentionally not editable here any more. */}
          <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>
            {tt('profileEditor.galleryMoved')}
          </Text>

          {/* D-2: education history */}
          <NSecHeader title={tt('profileEditor.education')} />
          {form.education.map((e, i) => (
            <View key={i} style={{ gap: SP.sm }}>
              <NInput label={tt('profileEditor.university')} value={e.university} onChange={(v: string) => set('education', form.education.map((x, j) => j === i ? { ...x, university: v } : x))} />
              <NInput label={tt('profileEditor.graduationYear')} value={e.graduation_year} onChange={(v: string) => set('education', form.education.map((x, j) => j === i ? { ...x, graduation_year: v } : x))} kbType="numeric" />
              <NInput label={tt('profileEditor.fellowship')} value={e.fellowship_board} onChange={(v: string) => set('education', form.education.map((x, j) => j === i ? { ...x, fellowship_board: v } : x))} />
              <TouchableOpacity onPress={() => set('education', form.education.filter((_, j) => j !== i))}>
                <Text style={{ color: theme.danger, fontSize: FS.xs, textAlign: AR ? 'right' : 'left' }}>{tt('profileEditor.remove')}</Text>
              </TouchableOpacity>
            </View>
          ))}
          <TouchableOpacity onPress={() => set('education', [...form.education, { university: '', graduation_year: '', fellowship_board: '' }])}>
            <Text style={{ color: theme.primary, fontSize: FS.sm, fontWeight: FW.semi, textAlign: AR ? 'right' : 'left' }}>{tt('profileEditor.addEducation')}</Text>
          </TouchableOpacity>

          {/* D-2: priced procedures */}
          <NSecHeader title={tt('profileEditor.procedures')} />
          {form.procedures.map((x, i) => (
            <View key={i} style={{ gap: SP.sm }}>
              <NInput label={tt('profileEditor.procedureNameAr')} value={x.name_ar} onChange={(v: string) => set('procedures', form.procedures.map((y, j) => j === i ? { ...y, name_ar: v } : y))} />
              <NInput label={tt('profileEditor.procedureNameEn')} value={x.name_en} onChange={(v: string) => set('procedures', form.procedures.map((y, j) => j === i ? { ...y, name_en: v } : y))} />
              <NInput label={tt('profileEditor.procedurePrice')} value={x.price} onChange={(v: string) => set('procedures', form.procedures.map((y, j) => j === i ? { ...y, price: v } : y))} kbType="numeric" />
              <TouchableOpacity onPress={() => set('procedures', form.procedures.filter((_, j) => j !== i))}>
                <Text style={{ color: theme.danger, fontSize: FS.xs, textAlign: AR ? 'right' : 'left' }}>{tt('profileEditor.remove')}</Text>
              </TouchableOpacity>
            </View>
          ))}
          <TouchableOpacity onPress={() => set('procedures', [...form.procedures, { name_ar: '', name_en: '', price: '' }])}>
            <Text style={{ color: theme.primary, fontSize: FS.sm, fontWeight: FW.semi, textAlign: AR ? 'right' : 'left' }}>{tt('profileEditor.addProcedure')}</Text>
          </TouchableOpacity>

          {/* D-2: follow-up pricing */}
          <NSecHeader title={tt('profileEditor.followUp')} />
          <NInput label={tt('profileEditor.followUpPrice')} value={form.followUpPrice} onChange={(v: string) => set('followUpPrice', v)} kbType="numeric" />
          <NInput label={tt('profileEditor.followUpWindow')} value={form.followUpWindow} onChange={(v: string) => set('followUpWindow', v)} kbType="numeric" />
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
