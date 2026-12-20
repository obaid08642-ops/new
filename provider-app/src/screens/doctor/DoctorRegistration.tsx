import { withAlpha } from '../../theme/tokens';
import { startOnboardingAccount, useStepSaver, documentsStepError, vatDeclarationError, vatStep2Fields } from '../registration/kit';
import type { StepProps, Uploader, VatStatusChoice } from '../registration/kit';
import { DocBtn, VatDeclarationField, useDocumentPicker } from '../registration/WizardParts';
import type { NoticeText } from '../registration/WizardParts';
import { RegistrationWizard } from '../registration/RegistrationWizard';
import type { RegistrationProps, WizardConfig } from '../registration/RegistrationWizard';
import React, { useState, useRef } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Switch, Image, TextInput, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { useTheme, useLang, useToast } from '../../context';
import { NInput, NPhoneInput, NPassStrength, NDropdown, NDatePickerSheet, NDivider } from '../../components/ui';
import { Validate } from '../../security/Security';
import { isFutureLicenseDate, splitSubSpecialties } from './doctorRegistrationFields';
import { SP, R, FS, FW, DEGREES } from '../../constants';
import { I, I as NIcon } from '../../components/icons';
import { LocationPickerModal } from '../../components/LocationPickerModal';
import * as Location from 'expo-location';
import { GeoPicker } from '../../components/GeoPicker';
import * as ImagePicker from 'expo-image-picker';
import MapView, { Marker } from '../../components/PlatformMap';
import { ProviderApi } from '../../api/provider';
import { useInsuranceCatalog, useSpecialtiesCatalog } from '../../api/catalogs';
import { useUploadsEnabled } from '../../hooks/useUploadsEnabled';
import { UploadsUnavailable } from '../../components/UploadsUnavailable';


// ─── Types ────────────────────────────────────────────────────────────────────
interface DoctorRegData {
  // Step 1 — legalName = full official name (as in ID/license); nameAr/nameEn
  // are the SHORT display names shown to patients per app language.
  legalName: string;
  nameAr: string; nameEn: string; email: string;
  phone: string; password: string; confirmPass: string; gender: string;
  // Step 2
  scfhsNumber: string; nationalId: string; iban: string; accountHolderName: string;
  /** C5 Saudi VAT declaration; approval is blocked until it is made. */ vatStatus: VatStatusChoice; vatNumber: string;
  /** SCFHS licence expiry, YYYY-MM-DD (required, not in the past) */ licenseExpiry: string;
  idFrontUri: string; scfhsDocUri: string; extraDocUri: string;
  // Step 3
  specialty: string; /** sub-specialty (required), several separated by commas */ subSpecialty: string; degree: string; yearsExp: string;
  bio: string; profilePhotoUri: string; clinicImagesUris: string[];
  // Step 4 - Services & Map
  offersClinic: boolean; clinicPrice: string; clinicDuration: string;
  offersHome: boolean; homePrice: string; homeDuration: string; homeRadius: number;
  homeTransportFee: boolean; homeTransportPrice: string;
  offersVideo: boolean; videoPrice: string; videoDuration: string;
  lat: number; lng: number;
  // Step 5 - Schedule
  scheduleType: 'unified' | 'per_service';
  unifiedDays: string[]; unifiedStart: string; unifiedEnd: string; unifiedShift: string; unifiedStartEve?: string; unifiedEndEve?: string;
  clinicDays: string[]; clinicStart: string; clinicEnd: string; clinicShift: string;
  videoDays: string[]; videoStart: string; videoEnd: string; videoShift: string;
  homeDays: string[]; homeStart: string; homeEnd: string; homeShift: string;
  vacationDate: string;
  // Step 6 - Insurance & Location
  cashOnly: boolean; insuranceClinic?: boolean; insuranceVideo?: boolean; insuranceHome?: boolean; languages?: string[];
  acceptedInsurance: { companyId: string; plans: string[] }[];
  region: string; city: string; district: string; location: { lat: number; lng: number } | null; /* the clinic, {lat,lng} as step2 reads it */ address: string; clinicName: string;
  // Step 8 - Signature
  signatureData: string; signerName: string; signerRole: string;
}

const INITIAL: DoctorRegData = {
  legalName:'', nameAr:'', nameEn:'', email:'', phone:'', password:'', confirmPass:'', gender:'',
  scfhsNumber:'', nationalId:'', iban:'', accountHolderName: '', vatStatus:'', vatNumber:'', licenseExpiry:'', idFrontUri:'', scfhsDocUri:'', extraDocUri:'',
  specialty:'', subSpecialty:'', degree:'', yearsExp:'', bio:'', profilePhotoUri:'', clinicImagesUris: [],
  offersClinic:false, clinicPrice:'', clinicDuration:'',
  offersHome:false, homePrice:'', homeDuration:'', homeRadius: 0, homeTransportFee: false, homeTransportPrice: '',
  offersVideo:false, videoPrice:'', videoDuration:'',
  lat: 0, lng: 0,
  scheduleType:'per_service',
  unifiedDays:[], unifiedStart:'', unifiedEnd:'', unifiedShift:'both',
  clinicDays:[], clinicStart:'', clinicEnd:'', clinicShift:'both',
  videoDays:[], videoStart:'', videoEnd:'', videoShift:'both',
  homeDays:[], homeStart:'', homeEnd:'', homeShift:'both',
  vacationDate:'',
  cashOnly:false, acceptedInsurance:[], region:'', city:'', district:'', location: null, address:'', clinicName:'', signatureData:'', signerName:'', signerRole:''
};

const WORK_DAYS = [
  { k: 'SUN', ar: 'الأحد', en: 'Sun' },
  { k: 'MON', ar: 'الاثنين', en: 'Mon' },
  { k: 'TUE', ar: 'الثلاثاء', en: 'Tue' },
  { k: 'WED', ar: 'الأربعاء', en: 'Wed' },
  { k: 'THU', ar: 'الخميس', en: 'Thu' },
  { k: 'FRI', ar: 'الجمعة', en: 'Fri' },
  { k: 'SAT', ar: 'السبت', en: 'Sat' },
];

const SHIFT_OPTIONS = [
  { val: 'morning', ar: 'صباحية', en: 'Morning' },
  { val: 'evening', ar: 'مسائية', en: 'Evening' },
  { val: 'both', ar: 'كلاهما', en: 'Both' },
];

const HOURS = Array.from({ length: 24 }, (_, i) => {
  const h = i.toString().padStart(2, '0');
  return { val: `${h}:00`, label: `${h}:00` };
});

// ─── What the doctor sends when the application is submitted (same fields as before the shared wizard) ───
async function sendDoctor(data: DoctorRegData, uploads: Uploader): Promise<void> {
  let wh: any[] = [];
  if (data.scheduleType === 'unified') {
    wh = data.unifiedDays.map((d: string) => ({
      day: d,
      open: data.unifiedStart || '08:00',
      close: data.unifiedEnd || '14:00',
      open_evening: data.unifiedShift === 'both' ? data.unifiedStartEve : undefined,
      close_evening: data.unifiedShift === 'both' ? data.unifiedEndEve : undefined
    }));
  } else {
    // NOTE: per-service schedule is stored in flat fields (clinicDays/clinicStart/…),
    // there is no `perService` object — reading it crashed with
    // "Cannot read property 'clinic' of undefined" on final submit.
    wh = ((data.clinicDays as string[]) || []).map((d: string) => ({
      day: d,
      open: (data as any).clinicStart || '',
      close: (data as any).clinicEnd || '',
      open_evening: (data as any).clinicShift === 'both' ? (data as any).clinicStartEve : undefined,
      close_evening: (data as any).clinicShift === 'both' ? (data as any).clinicEndEve : undefined
    }));
  }
  await ProviderApi.step3({
    specialty: data.specialty,
    sub_specialties: splitSubSpecialties(data.subSpecialty),
    academic_degree: data.degree,
    years_experience: parseInt(data.yearsExp) || 0,
    consultation_modes: [
      ...(data.offersClinic ? ['clinic'] : []),
      ...(data.offersVideo ? ['video'] : []),
      ...(data.offersHome ? ['home'] : [])
    ],
    price_clinic: parseFloat(data.clinicPrice) || 0,
    price_online: parseFloat(data.videoPrice) || 0,
    price_home: parseFloat(data.homePrice) || 0,
    home_visit_radius_km: data.homeRadius,
    clinic_duration: parseInt(data.clinicDuration) || 0,
    video_duration: parseInt(data.videoDuration) || 0,
    home_duration: parseInt((data as any).homeDuration) || 0,
    schedule_clinic: ((data.clinicDays as string[]) || []).map((d: string) => ({
      day: d,
      open: (data as any).clinicStart || '',
      close: (data as any).clinicEnd || '',
      open_evening: (data as any).clinicShift === 'both' ? (data as any).clinicStartEve : undefined,
      close_evening: (data as any).clinicShift === 'both' ? (data as any).clinicEndEve : undefined
    })),
    home_transport_fee: !!data.homeTransportFee,
    home_transport_price: parseFloat(data.homeTransportPrice) || 0,
    clinic_name: data.clinicName || undefined,
    vacation_date: data.vacationDate || undefined,
    national_id: data.nationalId || undefined,
    gender: data.gender || undefined,
    schedule_video: ((data.videoDays as string[]) || []).map((d: string) => ({
      day: d,
      open: (data as any).videoStart || '',
      close: (data as any).videoEnd || '',
      open_evening: (data as any).videoShift === 'both' ? (data as any).videoStartEve : undefined,
      close_evening: (data as any).videoShift === 'both' ? (data as any).videoEndEve : undefined
    })),
    schedule_home: ((data.homeDays as string[]) || []).map((d: string) => ({
      day: d,
      open: (data as any).homeStart || '',
      close: (data as any).homeEnd || '',
      open_evening: (data as any).homeShift === 'both' ? (data as any).homeStartEve : undefined,
      close_evening: (data as any).homeShift === 'both' ? (data as any).homeEndEve : undefined
    })),
    working_hours: wh,
    accepts_insurance: !data.cashOnly && (data.acceptedInsurance || []).length > 0,
    accepted_insurance: (data.acceptedInsurance || []).map((i: any) => i.companyId),
    insurance_plans: Object.fromEntries((data.acceptedInsurance || []).filter((i: any) => Array.isArray(i.plans) && i.plans.length).map((i: any) => [i.companyId, i.plans])),
    insurance_clinic: data.insuranceClinic,
    insurance_online: data.insuranceVideo,
    insurance_home: data.insuranceHome,
  });

  // The personal photo goes to its OWN field (provider card / booking profile), never into the clinic gallery.
  let profilePhoto: string | undefined;
  if (data.profilePhotoUri) profilePhoto = await uploads.file(data.profilePhotoUri, 'doctor_profile');
  const images: string[] = [];
  for (let i = 0; i < (data.clinicImagesUris || []).length; i++) {
    images.push(await uploads.file(data.clinicImagesUris[i], `clinic_${i}`));
  }

  await ProviderApi.step2({
    // Official identity (contracts/verification) + patient-facing display names.
    legal_name: data.legalName,
    name_ar: data.legalName,
    name_en: data.legalName,
    display_name_ar: data.nameAr,
    display_name_en: data.nameEn,
    region: (data as any).region,
    city: data.city,
    district: (data as any).district,
    // {lat,lng}; a draft saved before this change may hold the map's {latitude,longitude}.
    ...(clinicLocation(data.location) ? { location: clinicLocation(data.location) } : {}),
    address: data.address,
    accepts_cash: data.cashOnly,
    bio: data.bio,
    clinic_images: images,
    profile_photo: profilePhoto,
    languages: data.languages,
    ...vatStep2Fields(data.vatStatus, data.vatNumber),
  });
}

const NOTICE: NoticeText = {
  titleAr: 'نظام الموافقات', titleEn: 'Approval System',
  p1Ar: 'البيانات التي قمت بإدخالها تخضع لمراجعة الإدارة (الأدمن) ولن تنشر لجمهور المرضى حتى تتم الموافقة عليها. كذلك أي تعديلات مستقبلية على الأسعار والخدمات تخضع لنفس النظام.',
  p1En: 'Data entered is subject to Admin review and will not go live until approved. Future updates to pricing/services also follow this system.',
  p2Ar: '', p2En: '',
};

const DOCTOR_WIZARD: WizardConfig<DoctorRegData> = {
  init: INITIAL,
  pages: [
    {
      titleAr: 'الحساب والتوثيق', titleEn: 'Account & Licensing', subAr: 'بيانات الدخول والاسم الرسمي والمستندات', subEn: 'Login, official name & documents',
      sections: [
        { comp: Step1Basic, titleAr: 'المعلومات الأساسية', titleEn: 'Basic Info' },
        { comp: Step2KYC, titleAr: 'التوثيق والمستندات', titleEn: 'KYC & Documents' },
      ],
    },
    {
      titleAr: 'الملف المهني والخدمات', titleEn: 'Profile & Services', subAr: 'التخصص والصور وخدماتك وأسعارها', subEn: 'Specialty, photos, services & pricing',
      sections: [
        { comp: Step3Profile, titleAr: 'الملف الشخصي المهني', titleEn: 'Professional Profile' },
        { comp: Step4PricingAndLocation, titleAr: 'الخدمات والأسعار', titleEn: 'Services & Pricing' },
      ],
    },
    {
      titleAr: 'الجدولة والتأمين والعنوان', titleEn: 'Schedule, Insurance & Address', subAr: 'مواعيد العمل وشركات التأمين وموقع العيادة', subEn: 'Working hours, insurance & clinic address',
      sections: [
        { comp: Step5Schedule, titleAr: 'مواعيد العمل والجدولة', titleEn: 'Working Hours' },
        { comp: Step6Insurance, titleAr: 'التأمين وموقع تقديم الخدمة', titleEn: 'Insurance & Clinic Info' },
      ],
    },
  ],
  review: {
    providerType: 'doctor',
    headerAr: 'مراجعة وتوقيع العقد', headerEn: 'Review & Sign Contract',
    notice: NOTICE,
    signatoryRoleHint: { ar: 'مثل: مالك، مدير عام', en: 'e.g., Owner, General Manager' },
    declaration: {
      ar: 'بالتوقيع أدناه، أقر بأن جميع البيانات المدخلة صحيحة وأتحمل مسؤوليتها القانونية، وأوافق على شروط نبض بلس لاستخدام المنصة.',
      en: 'By signing below, I acknowledge that all provided data is correct, and I agree to Nabd+ terms of use.',
    },
    // owner decision B25 (2026-10-14): all six provider types accept the terms before submitting
    agree: { ar: 'أوافق على شروط وأحكام نبض بلس وسياسة الخصوصية، وأقر بصحة البيانات.', en: 'I agree to Nabd+ Terms & Conditions and Privacy Policy, and confirm all data is accurate.' },
    signatureTitle: { ar: 'التوقيع', en: 'Signature' },
    submitLabel: { ar: 'تأكيد وإرسال الطلب للإدارة', en: 'Submit for Admin Approval' },
    contractPricing: (d) => [
      { labelAr: 'كشف في العيادة', labelEn: 'Clinic Visit', price: d.clinicPrice || '0' },
      { labelAr: 'استشارة أونلاين', labelEn: 'Online Consultation', price: d.videoPrice || '0' },
      { labelAr: 'زيارة منزلية', labelEn: 'Home Visit', price: d.homePrice || '0' },
    ],
    run: sendDoctor,
    coords: (d) => ({ lat: d.lat, lng: d.lng }),
  },
};

export function DoctorRegistration(props: RegistrationProps<DoctorRegData>) {
  return <RegistrationWizard config={DOCTOR_WIZARD} {...props} />;
}

// ══════════════════════════════════════════════════════════════════════════════
function Step1Basic({ data, update, submitRef }: StepProps<DoctorRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const [errs, setErrs] = useState<any>({});

  const legalNameRef = useRef<any>(null);
  const nameArRef = useRef<any>(null);
  const nameEnRef = useRef<any>(null);
  const phoneRef = useRef<any>(null);
  const emailRef = useRef<any>(null);
  const passwordRef = useRef<any>(null);
  const confirmPassRef = useRef<any>(null);

  const validate = () => {
    const e: any = {};
    if (!data.legalName || String(data.legalName).trim().split(/\s+/).length < 2) e.legalName = tt('docreg.bc7b3437');
    if (!data.nameAr) e.nameAr = tt('docreg.b4bde92d');
    if (!data.nameEn) e.nameEn = tt('docreg.b4bde92d');
    if (!Validate.email(data.email)) e.email = tt('docreg.dcfb041e');
    if (!Validate.phone(data.phone)) e.phone = tt('docreg.10222dfa');
    if (!data.gender) e.gender = tt('docreg.b4bde92d');
    const ps = Validate.password(data.password);
    if (!ps.valid) e.password = AR ? ps.msgAr : ps.msgEn;
    if (data.password !== data.confirmPass) e.confirmPass = tt('docreg.4dda098a');
    setErrs(e); return Object.keys(e).length === 0;
  };

  const [loading, setLoading] = useState(false);

  const handleNext = async (): Promise<boolean> => {
    if (!validate()) return false;
    setLoading(true);
    try {
      const r = await startOnboardingAccount({
        phone: data.phone,
        password: data.password,
        // Account carries the OFFICIAL name; patients see display_name_ar/en instead.
        full_name: data.legalName,
        email: data.email,
        type: 'doctor',
      }, 'doctor');
      if (!r.ok) setErrs({ phone: r.message || 'Error' });
      return r.ok;
    } finally {
      setLoading(false);
    }
  };
  useStepSaver(submitRef, handleNext);

  return (
    <View>
      <NInput testID="reg-field-legal-name" innerRef={legalNameRef} label={tt('docreg.90a495ca')} value={data.legalName} onChange={v => update({ legalName: v })} required error={errs.legalName} returnKey="next" onSubmit={() => nameArRef.current?.focus()} />
      <Text style={{ fontSize: FS.xs, color: theme.textSub, marginTop: -SP.sm, marginBottom: SP.md, textAlign: AR ? 'right' : 'left', lineHeight: 18 }}>
        {tt('docreg.83336395')}
      </Text>
      <NInput testID="reg-field-name-ar" innerRef={nameArRef} label={tt('docreg.c98fb734')} value={data.nameAr} onChange={v => update({ nameAr: v })} required error={errs.nameAr} returnKey="next" onSubmit={() => nameEnRef.current?.focus()} />
      <NInput testID="reg-field-name-en" innerRef={nameEnRef} label={tt('docreg.637e03fb')} value={data.nameEn} onChange={v => update({ nameEn: v })} required error={errs.nameEn} returnKey="next" onSubmit={() => phoneRef.current?.focus()} />
      <Text style={{ fontSize: FS.xs, color: theme.textSub, marginTop: -SP.sm, marginBottom: SP.md, textAlign: AR ? 'right' : 'left', lineHeight: 18 }}>
        {tt('docreg.c6e2123d')}
      </Text>
      
      <NPhoneInput testID="reg-field-phone" innerRef={phoneRef} label={tt('docreg.42c8946e')} value={data.phone} onChange={v => update({ phone: v })} error={errs.phone} required />
      <NInput testID="reg-field-email" innerRef={emailRef} label={tt('docreg.8605844e')} value={data.email} onChange={v => update({ email: v })} kbType="email-address" caps="none" error={errs.email} required returnKey="next" onSubmit={() => passwordRef.current?.focus()} />
      
      <Text style={{ fontSize: FS.sm, color: theme.text, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>{tt('docreg.8640b000')} *</Text>
      <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginBottom: SP.lg }}>
        <TouchableOpacity testID="reg-gender-m" onPress={() => update({ gender: 'M' })} style={{ flex: 1, padding: SP.md, borderWidth: 1, borderColor: data.gender === 'M' ? theme.primary : theme.border, backgroundColor: data.gender === 'M' ? theme.primaryLight : theme.bg, borderRadius: R.md, alignItems: 'center' }}><Text style={{ color: data.gender === 'M' ? theme.primary : theme.text }}>{tt('docreg.38c7b72b')}</Text></TouchableOpacity>
        <TouchableOpacity testID="reg-gender-f" onPress={() => update({ gender: 'F' })} style={{ flex: 1, padding: SP.md, borderWidth: 1, borderColor: data.gender === 'F' ? theme.primary : theme.border, backgroundColor: data.gender === 'F' ? theme.primaryLight : theme.bg, borderRadius: R.md, alignItems: 'center' }}><Text style={{ color: data.gender === 'F' ? theme.primary : theme.text }}>{tt('docreg.dc8f800e')}</Text></TouchableOpacity>
      </View>

      <NInput testID="reg-field-password" innerRef={passwordRef} label={tt('docreg.password')} value={data.password} onChange={v => update({ password: v })} secure error={errs.password} required returnKey="next" onSubmit={() => confirmPassRef.current?.focus()} />
      <NPassStrength password={data.password} />
      <NInput testID="reg-field-confirm-pass" innerRef={confirmPassRef} label={tt('docreg.confirmPassword')} value={data.confirmPass} onChange={v => update({ confirmPass: v })} secure error={errs.confirmPass} required returnKey="done" onSubmit={handleNext} />
    </View>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
function Step2KYC({ data, update, submitRef, uploads }: StepProps<DoctorRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const { show } = useToast(); const AR = lang === 'ar';
  
  const pick = useDocumentPicker<DoctorRegData>(update);

  const [loading, setLoading] = useState(false);
  const [showExpiryCal, setShowExpiryCal] = useState(false);
  const [vatErrs, setVatErrs] = useState<Record<string, string>>({});
  const handleNext = async (): Promise<boolean> => {
    const vatErr = vatDeclarationError(data.vatStatus, data.vatNumber);
    setVatErrs(vatErr === 'status' ? { status: tt('wizard.vatStatusRequired') } : vatErr === 'number' ? { number: tt('wizard.vatNumberInvalid') } : {});
    if (vatErr) return false;
    if (!data.nationalId || !data.scfhsNumber || !data.idFrontUri || !data.scfhsDocUri) {
      show(tt('docreg.000cf245'), 'error');
      return false;
    }
    if (!isFutureLicenseDate(data.licenseExpiry)) {
      show(tt('docreg.fd1b1795'), 'error');
      return false;
    }
    if (!Validate.iban(data.iban)) {
      show(tt('docreg.53935c75'), 'error');
      return false;
    }
    setLoading(true);
    try {
      const idFrontUrl = await uploads.file(data.idFrontUri, 'id_front');
      const scfhsUrl = await uploads.file(data.scfhsDocUri, 'scfhs');
      const extraUrl = data.extraDocUri ? await uploads.file(data.extraDocUri, 'extra') : data.extraDocUri;

      await ProviderApi.step2({
        license_number: data.scfhsNumber,
        license_expiry_date: data.licenseExpiry,
        iban: data.iban,
        bank_account_name: data.accountHolderName || data.legalName || undefined,
        ...vatStep2Fields(data.vatStatus, data.vatNumber),
        license_documents: [idFrontUrl, scfhsUrl, extraUrl].filter(Boolean),
        // U-32: typed alongside — submit() turns each entry into a provider_documents KYC row.
        license_documents_typed: [
          idFrontUrl ? { doc_type: 'national_id', storage_id: idFrontUrl } : null,
          scfhsUrl ? { doc_type: 'medical_license', storage_id: scfhsUrl } : null,
          extraUrl ? { doc_type: 'other', storage_id: extraUrl } : null,
        ].filter(Boolean),
      });
      return true;
    } catch (e: any) {
      show(documentsStepError(e, AR), 'error');
      return false;
    } finally {
      setLoading(false);
    }
  };
  useStepSaver(submitRef, handleNext);

  return (
    <View>
      <NInput testID="reg-field-national-id" label={tt('docreg.bf13f762')} value={data.nationalId} onChange={v=>update({nationalId:v})} kbType="numeric" required />
      <NInput testID="reg-field-scfhs-number" label={tt('docreg.bf1d0b9f')} value={data.scfhsNumber} onChange={v=>update({scfhsNumber:v})} kbType="numeric" required />
      <TouchableOpacity testID="reg-field-license-expiry" onPress={() => setShowExpiryCal(true)}>
        <NInput label={tt('docreg.ee5f77aa')} placeholder={tt('docreg.e2701538')} value={data.licenseExpiry} onChange={() => {}} editable={false} icon="calendar" required hint={tt('docreg.d620e5a8')} />
      </TouchableOpacity>
      <NDatePickerSheet
        visible={showExpiryCal}
        value={data.licenseExpiry}
        onChange={(v: string) => {
          if (!isFutureLicenseDate(v)) { show(tt('docreg.8d54a6d7'), 'error'); return; }
          update({ licenseExpiry: v });
        }}
        onClose={() => setShowExpiryCal(false)}
        title={tt('docreg.50ede357')}
      />
      <NInput testID="reg-field-iban" label={tt('docreg.730b8353')} placeholder={tt('phx.8b707323')} value={data.iban} onChange={v=>update({iban:v.toUpperCase().replace(/\s/g,'')})} required maxLen={24} hint={tt('docreg.f8a55b7b')} />
      <NInput testID="reg-field-account-holder-name" label={tt('docreg.3f934541')} value={data.accountHolderName} onChange={v=>update({accountHolderName:v})} />
      <VatDeclarationField status={data.vatStatus} number={data.vatNumber}
        onStatus={v=>update({vatStatus:v})} onNumber={v=>update({vatNumber:v})}
        statusError={vatErrs.status} numberError={vatErrs.number} />

      <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, marginTop: SP.md, marginBottom: SP.sm, textAlign: AR ? 'right':'left' }}>{tt('docreg.821ad572')}</Text>
      <DocBtn testID="reg-doc-id-front-uri" label={tt('docreg.5125dcc5')} done={!!data.idFrontUri} onPress={() => pick('idFrontUri')} />
      <DocBtn testID="reg-doc-scfhs-doc-uri" label={tt('docreg.190277a4')} done={!!data.scfhsDocUri} onPress={() => pick('scfhsDocUri')} />
      <DocBtn testID="reg-doc-extra-doc-uri" label={tt('docreg.556e463a')} done={!!data.extraDocUri} onPress={() => pick('extraDocUri')} desc={tt('docreg.1f876656')} />
    </View>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
function Step3Profile({ data, update, submitRef }: StepProps<DoctorRegData>) {
  const uploadsOn = useUploadsEnabled();
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const { show } = useToast(); const AR = lang === 'ar';
  const specialties = useSpecialtiesCatalog();
  const [showRemoveBg, setShowRemoveBg] = useState(false);

  const handleNext = (): boolean => {
    if (!data.specialty || !data.degree) {
      show(tt('docreg.8c807e53'), 'error');
      return false;
    }
    if (splitSubSpecialties(data.subSpecialty).length === 0) {
      show(tt('docreg.0602177a'), 'error');
      return false;
    }
    return true;
  };
  useStepSaver(submitRef, handleNext);

  const pickPhoto = async () => {
    let result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (!result.canceled) update({ profilePhotoUri: result.assets[0].uri });
  };

  return (
    <View>
      <View style={{ alignItems: 'center', marginBottom: SP.md }}>
        {uploadsOn ? (
<TouchableOpacity testID="reg-photo-pick" onPress={pickPhoto} style={{ width: 100, height: 100, borderRadius: 50, backgroundColor: theme.surface2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: 2, borderColor: theme.primary }}>
          {data.profilePhotoUri ? <Image source={{ uri: data.profilePhotoUri }} style={{ width: 100, height: 100 }} /> : <I name="camera" size={32} color={theme.textSub} />}
        </TouchableOpacity>
) : <UploadsUnavailable />}
        <Text style={{ fontSize: FS.sm, color: theme.primary, marginTop: SP.sm, fontWeight: FW.bold }}>{tt('docreg.46fe39da')}</Text>
      </View>
      <View style={{ alignItems: 'center', marginBottom: SP.xl, paddingHorizontal: SP.md }}>
        <TouchableOpacity testID="reg-photo-remove-bg" onPress={() => setShowRemoveBg(true)} style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: 8, backgroundColor: theme.primary, paddingHorizontal: SP.xl, paddingVertical: SP.md, borderRadius: R.full, elevation: 2, shadowColor: theme.primary, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.2, shadowRadius: 4, marginBottom: SP.sm }}>
          <I name="image" size={20} color={theme.textInv} />
          <Text style={{ fontSize: FS.md, color: theme.textInv, fontWeight: FW.bold }}>{tt('docreg.b582d025')}</Text>
        </TouchableOpacity>
        <Text style={{ fontSize: FS.sm, color: theme.textSub, textAlign: 'center', lineHeight: 22, marginTop: SP.xs }}>
          {tt('docreg.e9cc39ca')}
        </Text>
      </View>

      <Modal visible={showRemoveBg} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowRemoveBg(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
          <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', padding: SP.md, backgroundColor: theme.surface2 }}>
            <Text style={{ color: theme.textInv, fontWeight: FW.bold }}>{tt('docreg.00ae2f17')}</Text>
            <TouchableOpacity testID="reg-photo-remove-bg-close" onPress={() => setShowRemoveBg(false)} style={{ padding: SP.xs }}>
              <Text style={{ color: theme.danger, fontWeight: FW.bold }}>{tt('docreg.e6d3a19e')}</Text>
            </TouchableOpacity>
          </View>
          <WebView source={{ uri: 'https://www.remove.bg/upload' }} style={{ flex: 1 }} />
        </SafeAreaView>
      </Modal>

      <NDropdown testID="reg-field-specialty"
        label={tt('docreg.de60b396')}
        value={data.specialty}
        options={specialties.map(s => ({ val: s.id, label: AR ? s.ar : s.en }))}
        onChange={v => update({ specialty: v })}
        placeholder={tt('docreg.bb74c97a')}
      />
      <View style={{ height: SP.sm }} />
      <NInput testID="reg-field-sub-specialty" label={tt('docreg.72b34c53')} value={data.subSpecialty} onChange={v=>update({subSpecialty:v})} required hint={tt('docreg.13c5df13')} />
      <View style={{ height: SP.sm }} />
      <NDropdown testID="reg-field-degree"
        label={tt('docreg.65dc76f9')}
        value={data.degree}
        options={DEGREES.map(d => ({ val: d.id, label: AR ? d.ar : d.en }))}
        onChange={v => update({ degree: v })}
        placeholder={tt('docreg.bc8c680e')}
      />
      <View style={{ height: SP.sm }} />
      <NInput testID="reg-field-years-exp" label={tt('docreg.4ca1465a')} value={data.yearsExp} onChange={v=>update({yearsExp:v})} kbType="numeric" required />
      <NInput testID="reg-field-bio" label={tt('docreg.d5e7f06d')} value={data.bio} onChange={v=>update({bio:v})} multi lines={4} placeholder={tt('docreg.6b088d3e')} />
      
      <View style={{ marginTop: SP.md }}>
        <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>
          {tt('docreg.e8b013e4')}
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SP.sm, paddingVertical: SP.sm, flexDirection: AR ? 'row-reverse' : 'row' }}>
          {uploadsOn ? (
<TouchableOpacity testID="reg-images-add" onPress={async () => {
            let result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, aspect: [4, 3], quality: 0.8, allowsMultipleSelection: true, selectionLimit: 5 });
            if (!result.canceled) {
              const uris = result.assets.map(a => a.uri);
              update({ clinicImagesUris: [...data.clinicImagesUris, ...uris].slice(0, 5) });
            }
          }} style={{ width: 80, height: 80, borderRadius: R.md, backgroundColor: theme.surface2, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderStyle: 'dashed', borderColor: theme.primary }}>
            <I name="addPhotoAlternate" size={32} color={theme.primary} />
          </TouchableOpacity>
) : <UploadsUnavailable />}
          {data.clinicImagesUris.map((uri: string, i: number) => (
            <View key={i} style={{ width: 80, height: 80, borderRadius: R.md, overflow: 'hidden' }}>
              <Image source={{ uri }} style={{ width: '100%', height: '100%' }} />
              <TouchableOpacity testID={`reg-image-remove-${i}`} onPress={() => update({ clinicImagesUris: data.clinicImagesUris.filter((_:any, idx:number) => idx !== i) })} style={{ position: 'absolute', top: 4, right: 4, backgroundColor: withAlpha(theme.text, 0.5), borderRadius: 12, padding: 2 }}>
                <I name="close" size={16} color={theme.textInv} />
              </TouchableOpacity>
            </View>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
function Step4PricingAndLocation({ data, update, submitRef }: StepProps<DoctorRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const { show } = useToast(); const AR = lang === 'ar';
  const [showMap, setShowMap] = useState(false);

  const validate = () => {
    const selected = [
      { enabled: data.offersClinic, price: data.clinicPrice, duration: data.clinicDuration, label: tt('docreg.7ac626ac') },
      { enabled: data.offersVideo, price: data.videoPrice, duration: data.videoDuration, label: tt('docreg.1a60b416') },
      { enabled: data.offersHome, price: data.homePrice, duration: data.homeDuration, label: tt('docreg.24e781e5') },
    ].filter(item => item.enabled);
    if (selected.length === 0) {
      show(tt('docreg.4ac7faff'), 'error');
      return false;
    }
    const incomplete = selected.find(item => !String(item.price || '').trim() || Number(item.price) < 0 || !String(item.duration || '').trim() || Number(item.duration) <= 0);
    if (incomplete) {
      show(tt('tpc.b75c17a6', { p1: String(incomplete.label) }), 'error');
      return false;
    }
    if (data.offersHome && (!Number(data.homeRadius) || data.homeRadius <= 0 || !data.lat || !data.lng)) {
      show(tt('docreg.0b8a356e'), 'error');
      return false;
    }
    return true;
  };

  const handleNext = (): boolean => {
    if (!validate()) return false;
    return true;
  };
  useStepSaver(submitRef, handleNext);

  return (
      <View>
        {/* Clinic */}
        <View style={{ backgroundColor: theme.surface2, padding: SP.md, borderRadius: R.md, marginBottom: SP.md }}>
          <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: data.offersClinic ? SP.md : 0 }}>
            <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text }}>{tt('docreg.e29f0bc5')}</Text>
            <Switch testID="reg-toggle-offers-clinic" value={data.offersClinic} onValueChange={v=>update({offersClinic:v})} />
          </View>
          {data.offersClinic && (
            <View>
              <NInput testID="reg-field-clinic-price" label={tt('docreg.b3395982')} value={data.clinicPrice} onChange={v=>update({clinicPrice:v})} kbType="numeric" />
              <NInput testID="reg-field-clinic-duration" label={tt('docreg.f3db4d8e')} value={data.clinicDuration} onChange={v=>update({clinicDuration:v})} kbType="numeric" />
            </View>
          )}
        </View>

        {/* Video */}
        <View style={{ backgroundColor: theme.surface2, padding: SP.md, borderRadius: R.md, marginBottom: SP.md }}>
          <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: data.offersVideo ? SP.md : 0 }}>
            <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text }}>{tt('docreg.4c6baf1c')}</Text>
            <Switch testID="reg-toggle-offers-video" value={data.offersVideo} onValueChange={v=>update({offersVideo:v})} />
          </View>
          {data.offersVideo && (
            <View>
              <NInput testID="reg-field-video-price" label={tt('docreg.a6697d10')} value={data.videoPrice} onChange={v=>update({videoPrice:v})} kbType="numeric" />
              <NInput testID="reg-field-video-duration" label={tt('docreg.d4281126')} value={data.videoDuration} onChange={v=>update({videoDuration:v})} kbType="numeric" />
            </View>
          )}
        </View>

        {/* Home Visit & Maps */}
        <View style={{ backgroundColor: theme.surface2, padding: SP.md, borderRadius: R.md, marginBottom: SP.md }}>
          <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: data.offersHome ? SP.md : 0 }}>
            <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text }}>{tt('docreg.dd755f3e')}</Text>
            <Switch testID="reg-toggle-offers-home" value={data.offersHome} onValueChange={v=>update({offersHome:v})} />
          </View>
          
          {data.offersHome && (
            <View>
              <NInput testID="reg-field-home-price" label={tt('docreg.184442eb')} value={data.homePrice} onChange={v=>update({homePrice:v})} kbType="numeric" />
              <NInput testID="reg-field-home-duration" label={tt('docreg.318d58f4')} value={data.homeDuration} onChange={v=>update({homeDuration:v})} kbType="numeric" />
              <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: SP.sm }}>
                <Text style={{ fontSize: FS.sm, color: theme.text }}>{tt('docreg.2c379867')}</Text>
                <Switch testID="reg-toggle-home-transport-fee" value={data.homeTransportFee} onValueChange={v=>update({homeTransportFee:v})} />
              </View>
              {data.homeTransportFee && (
                <NInput testID="reg-field-home-transport-price" label={tt('docreg.ffc709f9')} value={data.homeTransportPrice} onChange={v=>update({homeTransportPrice:v})} kbType="numeric" />
              )}
              
              <Text style={{ fontSize: FS.sm, color: theme.text, marginTop: SP.md, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left' }}>{tt('docreg.676725c1')}</Text>
              
              {/* +/- controls & text input */}
              <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md, marginBottom: SP.md }}>
                <TouchableOpacity testID="reg-radius-dec" 
                  onPress={() => update({ homeRadius: Math.max(1, data.homeRadius - 1) })}
                  style={{ width: 44, height: 44, borderRadius: R.md, backgroundColor: theme.surface3, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border }}
                >
                  <Text style={{ fontSize: 20, fontWeight: 'bold', color: theme.text }}>-</Text>
                </TouchableOpacity>
                <TextInput testID="reg-field-home-radius"
                  value={String(data.homeRadius)}
                  onChangeText={v => {
                    const num = parseInt(v.replace(/\D/g, '')) || 0;
                    update({ homeRadius: Math.min(100, Math.max(1, num)) });
                  }}
                  keyboardType="numeric"
                  style={{ flex: 1, height: 44, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.inputBg, borderRadius: R.md, color: theme.text, textAlign: 'center', fontSize: FS.md, fontWeight: 'bold' }}
                />
                <TouchableOpacity testID="reg-radius-inc" 
                  onPress={() => update({ homeRadius: Math.min(100, data.homeRadius + 1) })}
                  style={{ width: 44, height: 44, borderRadius: R.md, backgroundColor: theme.surface3, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border }}
                >
                  <Text style={{ fontSize: 20, fontWeight: 'bold', color: theme.text }}>+</Text>
                </TouchableOpacity>
                <Text style={{ color: theme.textSub, fontSize: FS.md }}>{tt('docreg.17e9ee72')}</Text>
              </View>

              {/* Fast presets */}
              <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.sm, marginBottom: SP.md }}>
                {[1, 5, 10, 20, 50].map(km => (
                  <TouchableOpacity testID={`reg-radius-${km}`} key={km} onPress={() => update({ homeRadius: km })} style={{ flex: 1, padding: SP.sm, borderWidth: 1, borderColor: data.homeRadius === km ? theme.primary : theme.border, backgroundColor: data.homeRadius === km ? theme.primaryLight : theme.bg, borderRadius: R.sm, alignItems: 'center' }}>
                    <Text style={{ color: data.homeRadius === km ? theme.primary : theme.textSub, fontWeight: FW.bold }}>{km} {tt('docreg.17e9ee72')}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={{ marginTop: SP.md }}>
                <TouchableOpacity testID="reg-map-open" onPress={() => setShowMap(true)} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: theme.surface3, padding: SP.md, borderRadius: R.md, borderWidth: 1, borderColor: theme.border }}>
                  <NIcon name="map" size={24} color={theme.primary} />
                  <Text style={{ flex: 1, marginHorizontal: SP.sm, color: theme.text, fontSize: FS.md, textAlign: AR ? 'right' : 'left' }}>
                    {tt('docreg.fd16e8ce')}
                  </Text>
                  <Text style={{ color: theme.primary, fontWeight: 'bold' }}>{tt('docreg.4cbb34bf')}</Text>
                </TouchableOpacity>
              </View>
              
              <LocationPickerModal
                visible={showMap}
                onClose={() => setShowMap(false)}
                initialLocation={{ lat: data.lat, lng: data.lng }}
                onSelectLocation={(loc) => {
                  update({ lat: loc.lat, lng: loc.lng });
                  setShowMap(false);
                }}
              />
            </View>
          )}
        </View>

      </View>
  );
}

/** The clinic point as step2 reads it ({lat,lng}); none when it was never set. */
function clinicLocation(loc: any): { lat: number; lng: number } | null {
  const lat = Number(loc?.lat ?? loc?.latitude), lng = Number(loc?.lng ?? loc?.longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0) ? { lat, lng } : null;
}

// ══════════════════════════════════════════════════════════════════════════════
function Step5Schedule({ data, update, submitRef }: StepProps<DoctorRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const [showVacationCal, setShowVacationCal] = useState(false);

  const handleNext = (): boolean => { return true; };
  useStepSaver(submitRef, handleNext);

  const toggleDay = (day: string, service: 'unified' | 'clinic' | 'video' | 'home') => {
    let daysKey = `${service}Days` as keyof DoctorRegData;
    if (service === 'unified') daysKey = 'unifiedDays' as keyof DoctorRegData;
    const current = (data[daysKey] as string[]) || [];
    const next = current.includes(day) ? current.filter(d => d !== day) : [...current, day];
    update({ [daysKey]: next } as any);
  };

  const renderServiceSchedule = (svcKey: 'clinic' | 'video' | 'home', title: string) => {
    const daysKey = `${svcKey}Days` as keyof DoctorRegData;
    const startKey = `${svcKey}Start` as keyof DoctorRegData;
    const endKey = `${svcKey}End` as keyof DoctorRegData;
    const startEveKey = `${svcKey}StartEve` as keyof DoctorRegData;
    const endEveKey = `${svcKey}EndEve` as keyof DoctorRegData;
    const shiftKey = `${svcKey}Shift` as keyof DoctorRegData;

    return (
      <View style={{ backgroundColor: theme.surface2, padding: SP.md, borderRadius: R.md, marginBottom: SP.md }}>
        <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.primary, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>{title}</Text>
        
        {/* Days checklist */}
        <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left' }}>{tt('docreg.43341b7f')}</Text>
        <View style={{ flexDirection: AR ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: 6, marginBottom: SP.md }}>
          {WORK_DAYS.map(day => {
            const active = ((data[daysKey] as string[]) || []).includes(day.k);
            return (
              <TouchableOpacity testID={`reg-day-${svcKey}-${day.k}`} key={day.k} onPress={() => toggleDay(day.k, svcKey)} style={{ paddingHorizontal: SP.sm, paddingVertical: 6, borderRadius: R.sm, borderWidth: 1, borderColor: active ? theme.primary : theme.border, backgroundColor: active ? theme.primaryLight : theme.bg }}>
                <Text style={{ fontSize: FS.xs, color: active ? theme.primary : theme.textSub }}>{AR ? day.ar : day.k}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <NDropdown testID={`reg-field-${svcKey}-shift`}
          label={tt('docreg.76c75903')}
          value={String(data[shiftKey] || '')}
          options={SHIFT_OPTIONS.map(s => ({ val: s.val, label: AR ? s.ar : s.en }))}
          onChange={v => update({ [shiftKey]: v } as any)}
        />

        {/* Times & shifts */}
        <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left', marginTop: SP.sm }}>
          {data[shiftKey] === 'both' ? (tt('docreg.cb086206')) : (tt('docreg.c3b82f1c'))}
        </Text>
        <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.sm, marginBottom: SP.sm }}>
          <View style={{ flex: 1 }}>
            <NDropdown testID={`reg-field-${svcKey}-start`} label={tt('docreg.ecdb7711')} value={String(data[startKey] || '')} options={HOURS} onChange={v => update({ [startKey]: v } as any)} />
          </View>
          <View style={{ flex: 1 }}>
            <NDropdown testID={`reg-field-${svcKey}-end`} label={tt('docreg.32c46ecf')} value={String(data[endKey] || '')} options={HOURS} onChange={v => update({ [endKey]: v } as any)} />
          </View>
        </View>

        {data[shiftKey] === 'both' && (
          <>
            <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left', marginTop: SP.sm }}>{tt('docreg.13027adb')}</Text>
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.sm, marginBottom: SP.sm }}>
              <View style={{ flex: 1 }}>
                <NDropdown testID={`reg-field-${svcKey}-start-eve`} label={tt('docreg.ecdb7711')} value={String(data[startEveKey] || '')} options={HOURS} onChange={v => update({ [startEveKey]: v } as any)} />
              </View>
              <View style={{ flex: 1 }}>
                <NDropdown testID={`reg-field-${svcKey}-end-eve`} label={tt('docreg.32c46ecf')} value={String(data[endEveKey] || '')} options={HOURS} onChange={v => update({ [endEveKey]: v } as any)} />
              </View>
            </View>
          </>
        )}

      </View>
    );
  };

  return (
    <View>
      <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginBottom: SP.lg }}>
        <TouchableOpacity testID="reg-schedule-type-unified" onPress={() => update({ scheduleType: 'unified' })} style={{ flex: 1, padding: SP.md, borderWidth: 1, borderColor: data.scheduleType === 'unified' ? theme.primary : theme.border, backgroundColor: data.scheduleType === 'unified' ? theme.primaryLight : theme.bg, borderRadius: R.md, alignItems: 'center' }}>
          <Text style={{ color: data.scheduleType === 'unified' ? theme.primary : theme.text, fontWeight: FW.bold }}>{tt('docreg.d87d4d8e')}</Text>
        </TouchableOpacity>
        <TouchableOpacity testID="reg-schedule-type-per_service" onPress={() => update({ scheduleType: 'per_service' })} style={{ flex: 1, padding: SP.md, borderWidth: 1, borderColor: data.scheduleType === 'per_service' ? theme.primary : theme.border, backgroundColor: data.scheduleType === 'per_service' ? theme.primaryLight : theme.bg, borderRadius: R.md, alignItems: 'center' }}>
          <Text style={{ color: data.scheduleType === 'per_service' ? theme.primary : theme.text, fontWeight: FW.bold }}>{tt('docreg.f95f92da')}</Text>
        </TouchableOpacity>
      </View>

      {data.scheduleType === 'unified' ? (
        <View style={{ backgroundColor: theme.surface2, padding: SP.md, borderRadius: R.md, marginBottom: SP.lg }}>
          <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left' }}>{tt('docreg.43341b7f')}</Text>
          <View style={{ flexDirection: AR ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: 6, marginBottom: SP.md }}>
            {WORK_DAYS.map(day => {
              const active = data.unifiedDays.includes(day.k);
              return (
                <TouchableOpacity testID={`reg-day-unified-${day.k}`} key={day.k} onPress={() => toggleDay(day.k, 'unified')} style={{ paddingHorizontal: SP.sm, paddingVertical: 6, borderRadius: R.sm, borderWidth: 1, borderColor: active ? theme.primary : theme.border, backgroundColor: active ? theme.primaryLight : theme.bg }}>
                  <Text style={{ fontSize: FS.xs, color: active ? theme.primary : theme.textSub }}>{AR ? day.ar : day.k}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <NDropdown testID="reg-field-unified-shift"
            label={tt('docreg.76c75903')}
            value={data.unifiedShift}
            options={SHIFT_OPTIONS.map(s => ({ val: s.val, label: AR ? s.ar : s.en }))}
            onChange={v => update({ unifiedShift: v })}
          />

          <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left', marginTop: SP.sm }}>
            {data.unifiedShift === 'both' ? (tt('docreg.cb086206')) : (tt('docreg.c3b82f1c'))}
          </Text>
          <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.sm, marginBottom: SP.sm }}>
            <View style={{ flex: 1 }}>
              <NDropdown testID="reg-field-unified-start" label={tt('docreg.ecdb7711')} value={data.unifiedStart} options={HOURS} onChange={v => update({ unifiedStart: v })} />
            </View>
            <View style={{ flex: 1 }}>
              <NDropdown testID="reg-field-unified-end" label={tt('docreg.32c46ecf')} value={data.unifiedEnd} options={HOURS} onChange={v => update({ unifiedEnd: v })} />
            </View>
          </View>

          {data.unifiedShift === 'both' && (
            <>
              <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left', marginTop: SP.sm }}>{tt('docreg.13027adb')}</Text>
              <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.sm, marginBottom: SP.sm }}>
                <View style={{ flex: 1 }}>
                  <NDropdown testID="reg-field-unified-start-eve" label={tt('docreg.ecdb7711')} value={data.unifiedStartEve} options={HOURS} onChange={v => update({ unifiedStartEve: v })} />
                </View>
                <View style={{ flex: 1 }}>
                  <NDropdown testID="reg-field-unified-end-eve" label={tt('docreg.32c46ecf')} value={data.unifiedEndEve} options={HOURS} onChange={v => update({ unifiedEndEve: v })} />
                </View>
              </View>
            </>
          )}
        </View>
      ) : (
        <View style={{ marginBottom: SP.md }}>
          {data.offersClinic && renderServiceSchedule('clinic', tt('docreg.427605ab'))}
          {data.offersVideo && renderServiceSchedule('video', tt('docreg.19645c19'))}
          {data.offersHome && renderServiceSchedule('home', tt('docreg.dd755f3e'))}
        </View>
      )}

      {/* Vacation Date Calendar */}
      <TouchableOpacity testID="reg-field-vacation-date" onPress={() => setShowVacationCal(true)}>
        <NInput label={tt('docreg.be8de242')} placeholder={tt('docreg.cf583776')} value={data.vacationDate} onChange={(val) => { update({ vacationDate: val }); setShowVacationCal(false); }} editable={false} icon="calendar" />
      </TouchableOpacity>

      <NDatePickerSheet
        visible={showVacationCal}
        value={data.vacationDate}
        onChange={(val) => { update({ vacationDate: val }); setShowVacationCal(false); }}
        onClose={() => setShowVacationCal(false)}
        title={tt('docreg.9f7cb31d')}
      />
    </View>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
function Step6Insurance({ data, update, submitRef }: StepProps<DoctorRegData>) {
 const insuranceCatalog = useInsuranceCatalog();
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const { show } = useToast(); const AR = lang === 'ar';

  // The clinic pin at the device's position (it used to drop a fixed Riyadh point).
  const useMyLocation = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') { show(tt('docreg.0c08083b'), 'error'); return; }
      const here = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      update({ location: { lat: here.coords.latitude, lng: here.coords.longitude } });
    } catch {
      show(tt('docreg.90f49dd0'), 'error');
    }
  };

  const toggleCompany = (coId: string) => {
    const current = data.acceptedInsurance || [];
    const index = current.findIndex(c => c.companyId === coId);
    if (index >= 0) {
      update({ acceptedInsurance: current.filter(c => c.companyId !== coId) });
    } else {
      update({ acceptedInsurance: [...current, { companyId: coId, plans: [] }] });
    }
  };

  const togglePlan = (coId: string, plan: string) => {
    const current = data.acceptedInsurance || [];
    const updated = current.map(item => {
      if (item.companyId === coId) {
        const nextPlans = item.plans.includes(plan)
          ? item.plans.filter(p => p !== plan)
          : [...item.plans, plan];
        return { ...item, plans: nextPlans };
      }
      return item;
    });
    update({ acceptedInsurance: updated });
  };

  const handleNext = (): boolean => {
    if (!data.city || !data.district || !data.address) {
      show(tt('docreg.b5e7e561'), 'error');
      return false;
    }
    if (!data.cashOnly && (!data.acceptedInsurance || data.acceptedInsurance.length === 0)) {
      show(tt('docreg.a0796c2a'), 'error');
      return false;
    }
    return true;
  };
  useStepSaver(submitRef, handleNext);

  return (
    <View>
      <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: theme.surface2, padding: SP.lg, borderRadius: R.md, marginBottom: SP.sm }}>
        <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text }}>{tt('docreg.e52fa8bf')}</Text>
        <Switch testID="reg-toggle-cash-only" value={data.cashOnly} onValueChange={v=>update({cashOnly:v})} />
      </View>

      {!data.cashOnly && (
        <View style={{ backgroundColor: theme.surface2, padding: SP.md, borderRadius: R.md, marginBottom: SP.lg }}>
          <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.primary, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>{tt('docreg.35f21824')}</Text>
          {data.offersClinic && (
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: SP.sm }}>
              <Text style={{ fontSize: FS.sm, color: theme.text }}>{tt('docreg.427605ab')}</Text>
              <Switch testID="reg-toggle-insurance-clinic" value={data.insuranceClinic} onValueChange={v=>update({insuranceClinic:v})} />
            </View>
          )}
          {data.offersVideo && (
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: SP.sm }}>
              <Text style={{ fontSize: FS.sm, color: theme.text }}>{tt('docreg.4c6baf1c')}</Text>
              <Switch testID="reg-toggle-insurance-video" value={data.insuranceVideo} onValueChange={v=>update({insuranceVideo:v})} />
            </View>
          )}
          {data.offersHome && (
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: FS.sm, color: theme.text }}>{tt('docreg.c1be7bcf')}</Text>
              <Switch testID="reg-toggle-insurance-home" value={data.insuranceHome} onValueChange={v=>update({insuranceHome:v})} />
            </View>
          )}
        </View>
      )}

      {!data.cashOnly && (
        <View style={{ marginBottom: SP.xl }}>
          <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left', marginBottom: SP.md }}>{tt('docreg.ee90cef5')}</Text>
          {insuranceCatalog.map(co => {
            const acceptedObj = data.acceptedInsurance?.find(c => c.companyId === co.id);
            const isAccepted = !!acceptedObj;

            return (
              <View key={co.id} style={{ backgroundColor: theme.surface2, padding: SP.md, borderRadius: R.md, marginBottom: SP.sm, borderWidth: 1, borderColor: isAccepted ? theme.primary : theme.border }}>
                <TouchableOpacity testID={`reg-insurance-company-${co.id}`} onPress={() => toggleCompany(co.id)} style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: FS.md, color: theme.text, fontWeight: FW.bold }}>{AR ? co.ar : co.en}</Text>
                  <View style={{ width: 22, height: 22, borderRadius: R.sm, borderWidth: 2, borderColor: isAccepted ? theme.primary : theme.border, backgroundColor: isAccepted ? theme.primary : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                    {isAccepted && <I name="check" size={12} color={theme.textInv} />}
                  </View>
                </TouchableOpacity>

                {isAccepted && (
                  <View style={{ marginTop: SP.sm, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: SP.sm }}>
                    <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left' }}>{tt('docreg.dbd051de')}</Text>
                    <View style={{ flexDirection: AR ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: 6 }}>
                      {co.plans.map(p => {
                        const hasPlan = acceptedObj.plans.includes(p);
                        return (
                          <TouchableOpacity testID={`reg-insurance-plan-${co.id}-${p}`} key={p} onPress={() => togglePlan(co.id, p)} style={{ paddingHorizontal: SP.sm, paddingVertical: 4, borderRadius: R.sm, borderWidth: 1, borderColor: hasPlan ? theme.primary : theme.border, backgroundColor: hasPlan ? theme.primaryLight : theme.bg }}>
                            <Text style={{ fontSize: FS.xs, color: hasPlan ? theme.primary : theme.textSub }}>{p}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}

      <NDivider label={tt('docreg.9e2f8de6')} />
      <View style={{ height: SP.sm }} />
      <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.text, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left' }}>{tt('docreg.5a85d253')}</Text>
      <GeoPicker value={{ region: (data as any).region, city: data.city, district: (data as any).district }} onChange={v => update(v as any)} locale={lang} />
      <View style={{ height: SP.sm }} />
      <NInput testID="reg-field-address" label={tt('docreg.05805aaf')} value={data.address} onChange={v=>update({address:v})} required />
      <NInput testID="reg-field-clinic-name" label={tt('docreg.14b8c03c')} value={data.clinicName} onChange={v=>update({clinicName:v})} />
      
      <View style={{ height: 200, borderRadius: R.lg, overflow: 'hidden', borderWidth: 1, borderColor: theme.border, marginTop: SP.md }}>
        <MapView
          style={{ flex: 1 }}
          initialRegion={{ latitude: 24.7136, longitude: 46.6753, latitudeDelta: 0.05, longitudeDelta: 0.05 }}
          onPress={(e) => update({ location: { lat: e.nativeEvent.coordinate.latitude, lng: e.nativeEvent.coordinate.longitude } })}
        >
          {data.location && <Marker coordinate={{ latitude: data.location.lat, longitude: data.location.lng }} />}
        </MapView>
        <TouchableOpacity testID="reg-use-my-location" 
          style={{ position: 'absolute', bottom: SP.md, right: SP.md, backgroundColor: theme.card, padding: SP.sm, borderRadius: R.full, elevation: 4, shadowColor: theme.text, shadowOpacity: 0.2, shadowRadius: 4, shadowOffset: {width:0, height:2} }}
          onPress={() => void useMyLocation()}
        >
          <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.primary }}>{tt('docreg.8c67be67')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

