import { startOnboardingAccount, firstMissingDoc, useStepSaver, documentsStepError, vatDeclarationError, vatStep2Fields } from '../registration/kit';
import type { StepProps, Uploader, RequiredDoc, VatStatusChoice } from '../registration/kit';
import { DocCard, LicenseExpiryField, NoticeSection, VatDeclarationField, licenseExpiryError, useDocumentPicker } from '../registration/WizardParts';
import type { NoticeText } from '../registration/WizardParts';
import { RegistrationWizard } from '../registration/RegistrationWizard';
import type { RegistrationProps, WizardConfig } from '../registration/RegistrationWizard';
import React, { useState, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Switch, TextInput, useWindowDimensions } from 'react-native';
import MapView, { Circle, Marker } from '../../components/PlatformMap';
import { ProviderApi } from '../../api/provider';
import { useInsuranceCatalog } from '../../api/catalogs';
import { useTheme, useLang, useToast } from '../../context';
import { tokens, withAlpha } from '../../theme/tokens';
import { NBtn, NCard, NInput, NPhoneInput, NPassStrength, NToggle, NDivider, NPriceInput, NDropdown, NDatePickerSheet } from '../../components/ui';
import { GeoPicker } from '../../components/GeoPicker';
import { Validate } from '../../security/Security';
import { SP, R, FS, FW, PHARMA_CATS, C, LANGS } from '../../constants';
import { translate } from '../../i18n';
import { OwnDeliveryFields } from './OwnDeliveryForm';
import { EMPTY_OWN_DELIVERY, ownDeliveryError, ownDeliveryPayload } from './ownDelivery';
import type { OwnDeliveryForm as OwnDeliveryFormState } from './ownDelivery';
import { LocationPickerModal } from '../../components/LocationPickerModal';
import { I } from '../../components/icons';


// ─── Types ────────────────────────────────────────────────────────────────────
const PHARMACY_TYPES = [
  { id:'community', icon:'pharmacy', ar:'صيدلية مجتمعية', en:'Community Pharmacy' },
  { id:'hospital', icon:'facility', ar:'صيدلية مستشفى', en:'Hospital Pharmacy' },
] as const;

const WORK_DAYS = [
  { k:'SUN', ar:'الأحد' }, { k:'MON', ar:'الاثنين' }, { k:'TUE', ar:'الثلاثاء' },
  { k:'WED', ar:'الأربعاء' }, { k:'THU', ar:'الخميس' }, { k:'FRI', ar:'الجمعة' }, { k:'SAT', ar:'السبت' },
] as const;

interface PharmacyRegData {
  // Step 1
  nameAr: string; nameEn: string; type: string; languages: string[];
  managerName: string; managerPhone: string; managerEmail: string;
  password: string; confirmPass: string; pharmacistName: string;
  // Step 2
  crNumber: string; mohLicense: string; sfdaNumber: string; licenseExpiry: string;
  iban: string; accountHolderName: string; taxNumber: string;
  /** C5 Saudi VAT declaration; taxNumber is the 15-digit VAT number when registered. */ vatStatus: VatStatusChoice;
  crUri: string; mohUri: string; sfdaUri: string; logoUri: string;
  // Step 3
  region: string; city: string; location: {lat: number; lng: number}; district: string; address: string;
  deliveryRadius: number; hasDelivery: boolean; ownDelivery: OwnDeliveryFormState;
  // Step 4
  workDays: string[]; hasNightShift?: boolean; is24_7: boolean; vacationDate: string;
  shiftType: 'morning' | 'evening' | 'both';
  openTime: string; closeTime: string;
  eveningOpenTime: string; eveningCloseTime: string;
  // Step 5
  enabledCategories: string[];
  rxDispensing: boolean; otcSelling: boolean;
  // Step 6
  minOrderSAR: string; deliveryFee: string; freeDeliveryAbove: string;
  expressDelivery: boolean; expressFee: string; expressMinutes: string;
  scheduledDelivery: boolean;
  cashOnly: boolean;
  acceptedInsurance: { companyId: string; plans: string[] }[];
  // Internal
  signatureData: string; signerName: string; signerRole: string;
  termsAgreed: boolean;
}

const INIT: PharmacyRegData = {
  
  nameAr:'', nameEn:'', type:'', languages: [], managerName:'', managerPhone:'',
  managerEmail:'', password:'', confirmPass:'', pharmacistName:'',
  crNumber:'', mohLicense:'', sfdaNumber:'', licenseExpiry:'', iban:'', taxNumber:'', vatStatus:'',
  crUri:'', mohUri:'', sfdaUri:'', logoUri:'',
  region:'', city:'', district:'', address:'', deliveryRadius: 0, hasDelivery: false, ownDelivery: { ...EMPTY_OWN_DELIVERY },
  workDays:[], is24_7: false, vacationDate: '',
  shiftType: 'morning', openTime:'', closeTime:'',
  eveningOpenTime:'', eveningCloseTime:'',
  enabledCategories: [], rxDispensing: false, otcSelling: false,
  minOrderSAR:'', deliveryFee:'', freeDeliveryAbove:'',
  expressDelivery: false, expressFee:'', expressMinutes:'',
  scheduledDelivery: false, cashOnly: false, acceptedInsurance: [],
  signatureData: '', signerName: '', signerRole: '',   termsAgreed: false, location: {lat: 0, lng: 0}, accountHolderName: ''
};

// ─── What the pharmacy sends when the application is submitted (same fields as before the shared wizard) ───
async function sendPharmacy(data: PharmacyRegData, uploads: Uploader): Promise<void> {
  const workingHours = data.is24_7 ? [
    { day: 'All', open: '00:00', close: '23:59', open_evening: null, close_evening: null, closed: false }
  ] : data.workDays.map((d: string) => ({
    day: d,
    open: data.shiftType === 'morning' || data.shiftType === 'both' ? data.openTime : null,
    close: data.shiftType === 'morning' || data.shiftType === 'both' ? data.closeTime : null,
    open_evening: data.shiftType === 'evening' || data.shiftType === 'both' ? data.eveningOpenTime : null,
    close_evening: data.shiftType === 'evening' || data.shiftType === 'both' ? data.eveningCloseTime : null,
    closed: false
  }));

  await ProviderApi.step3({
    // own couriers (owner decision 2026-11-02): the zone, fee and threshold are one object the server validates and mirrors
    ...(data.hasDelivery && data.ownDelivery.enabled
      ? { own_delivery: ownDeliveryPayload(data.ownDelivery) }
      : { own_delivery: ownDeliveryPayload(EMPTY_OWN_DELIVERY), has_own_delivery: false, delivery_radius_km: data.hasDelivery ? data.deliveryRadius : 0, delivery_fee: parseFloat(data.deliveryFee) || 0, free_delivery_above: parseFloat(data.freeDeliveryAbove) || 0 }),
    min_order_sar: parseFloat(data.minOrderSAR) || 0,
    express_delivery: data.expressDelivery || false,
    express_fee: parseFloat(data.expressFee) || 0,
    express_minutes: parseInt(data.expressMinutes, 10) || 0,
    working_hours: workingHours,
    vacation_date: data.vacationDate || undefined,
    accepts_insurance: !data.cashOnly,
    accepted_insurance: data.acceptedInsurance ? data.acceptedInsurance.map((ins: any) => ins.companyId) : [],
    insurance_plans: Object.fromEntries((data.acceptedInsurance || []).filter((ins: any) => Array.isArray(ins.plans) && ins.plans.length).map((ins: any) => [ins.companyId, ins.plans])),
    accepts_cash: true,
    rx_dispensing: data.rxDispensing || false,
    otc_selling: data.otcSelling || false,
    enabled_categories: data.enabledCategories || []
  });

  const docs: string[] = [];
  const docsTyped: Array<{ doc_type: string; storage_id: string }> = [];
  if (data.crUri) { const u = await uploads.file(data.crUri, 'cr'); docs.push(u); docsTyped.push({ doc_type: 'commercial_registration', storage_id: u }); }
  if (data.mohUri) { const u = await uploads.file(data.mohUri, 'moh'); docs.push(u); docsTyped.push({ doc_type: 'facility_license', storage_id: u }); }
  if (data.sfdaUri) { const u = await uploads.file(data.sfdaUri, 'sfda'); docs.push(u); docsTyped.push({ doc_type: 'other', storage_id: u }); }

  // The pharmacy logo goes to its OWN field: it is the brand mark, not a gallery photo.
  let logo: string | undefined;
  if (data.logoUri) logo = await uploads.file(data.logoUri, 'logo');

  await ProviderApi.step2({
      name_ar: data.nameAr,
      name_en: data.nameEn,
      pharmacist_name: data.pharmacistName,
      city: data.city,
      location: data.location,
      district: data.district,
      address: data.address,
      pharmacy_type: data.type,
      cr_number: data.crNumber,
      moh_license_number: data.mohLicense,
      sfda_license_number: data.sfdaNumber,
      license_expiry_date: data.licenseExpiry,
      tax_number: data.vatStatus === 'registered' ? data.taxNumber : '',
      ...vatStep2Fields(data.vatStatus, data.taxNumber),
      license_documents: docs,
      license_documents_typed: docsTyped,
      logo,
      languages: data.languages,
    });
}

const REQUIRED_DOCS: RequiredDoc<PharmacyRegData>[] = [
  { field: 'crUri', ar: 'السجل التجاري', en: 'CR document' },
  { field: 'mohUri', ar: 'ترخيص MOH', en: 'MOH licence' },
  { field: 'sfdaUri', ar: 'ترخيص SFDA', en: 'SFDA licence' },
];

const NOTICE: NoticeText = {
  titleAr: 'تنبيه هام جداً', titleEn: 'IMPORTANT NOTICE',
  p1Ar: 'يرجى العلم أن حساب الصيدلية، وفئات المنتجات، وأسعار التوصيل، لن تظهر فوراً للجمهور بعد استكمال التسجيل.',
  p1En: 'Your pharmacy profile, delivery terms, and product categories will NOT go live immediately.',
  p2Ar: 'أي تعديل مستقبلي للمخزون أو الأسعار أو الحدود المالية يخضع لمراجعة الأدمن للموافقة عليه لضمان الجودة ومطابقة لوائح هيئة الغذاء والدواء SFDA.',
  p2En: 'Any future updates to inventory, delivery parameters, or listings must be approved by the Admin first.',
};

const PharmacyNotice = (p: StepProps<PharmacyRegData>) => <NoticeSection<PharmacyRegData> text={NOTICE} submitRef={p.submitRef} />;

const PHARMACY_WIZARD: WizardConfig<PharmacyRegData> = {
  init: INIT,
  pages: [
    {
      titleAr: 'بيانات الصيدلية والتراخيص', titleEn: 'Pharmacy & Licenses', subAr: 'بيانات الدخول والسجل والتراخيص', subEn: 'Login, CR & licenses',
      sections: [
        { comp: PStep1Basic, titleAr: 'بيانات الصيدلية', titleEn: 'Pharmacy Basic Info' },
        { comp: PStep2Legal, titleAr: 'التراخيص والوثائق', titleEn: 'Licenses & Documents' },
      ],
    },
    {
      titleAr: 'الموقع وأوقات العمل', titleEn: 'Location & Working Hours', subAr: 'موقع الصيدلية ونطاق التوصيل والدوام', subEn: 'Location, delivery zone & schedule',
      sections: [
        { comp: PStep3Location, titleAr: 'الموقع ونطاق التوصيل', titleEn: 'Location & Delivery Zone' },
        { comp: PStep4Hours, titleAr: 'أوقات العمل والجدولة', titleEn: 'Working Hours' },
      ],
    },
    {
      titleAr: 'الكتالوج والتوصيل والتأمين', titleEn: 'Catalog, Delivery & Insurance', subAr: 'فئات المنتجات وشروط التوصيل', subEn: 'Product categories & delivery terms',
      sections: [
        { comp: PStep5Catalog, titleAr: 'كتالوج المنتجات', titleEn: 'Product Catalog' },
        { comp: PStep6Delivery, titleAr: 'شروط التوصيل والتأمين', titleEn: 'Delivery & Insurance' },
        { comp: PharmacyNotice, titleAr: 'نظام الموافقات', titleEn: 'Approval System' },
      ],
    },
  ],
  review: {
    providerType: 'pharmacy',
    headerAr: 'مراجعة وإرسال', headerEn: 'Review & Submit',
    summary: {
      titleAr: 'ملخص ملف الصيدلية', titleEn: 'Pharmacy Summary',
      rows: (d, AR, tt) => [
        { label: tt('preg.6afcc485'), value: d.nameAr || '—' },
        { label: tt('preg.518e68b1'), value: d.type },
        { label: tt('preg.095d1753'), value: d.city },
        { label: tt('preg.421086ef'), value: d.hasDelivery ? `${d.deliveryRadius} كم` : (tt('preg.2f859658')) },
      ],
    },
    signatoryRoleHint: { ar: 'مثال: المالك، المدير التنفيذي', en: 'e.g. Owner, CEO' },
    signatureTitle: { ar: 'توقيع الممثل المفوض', en: 'Authorized Signature' },
    agree: { ar: 'أوافق على شروط وأحكام نبض بلس وسياسة الخصوصية، وأقر بصحة البيانات.', en: 'I agree to terms & conditions.' },
    submitLabel: { ar: 'إرسال ملف الصيدلية للمراجعة', en: 'Submit Pharmacy Application' },
    precheck: (d, AR, tt) => {
      if (!d.nameAr.trim() || !d.nameEn.trim() || !d.type || !d.city.trim() || !d.address.trim()) {
        return tt('preg.2bb3d40e');
      }
      if (!d.location?.lat || !d.location?.lng) return tt('preg.2ea61425');
      if (!d.enabledCategories.length || (!d.rxDispensing && !d.otcSelling)) {
        return tt('preg.2cdc0815');
      }
      if (d.hasDelivery && d.ownDelivery.enabled && ownDeliveryError(d.ownDelivery)) return translate(AR ? 'ar' : 'en', ownDeliveryError(d.ownDelivery)!);
      if (d.hasDelivery && ((!d.ownDelivery.enabled && (!Number(d.deliveryRadius) || d.deliveryRadius <= 0)) || !d.workDays.length || !d.openTime || !d.closeTime)) {
        return tt('preg.e7d66b9d');
      }
      return null;
    },
    run: sendPharmacy,
    coords: (d) => ({ lat: d.location?.lat || 0, lng: d.location?.lng || 0 }),
  },
};

export function PharmacyRegistration(props: RegistrationProps<PharmacyRegData>) {
  return <RegistrationWizard config={PHARMACY_WIZARD} {...props} />;
}

// ══════════════════════════════════════════════════════════════════════════════
function PStep1Basic({ data, update, submitRef }: StepProps<PharmacyRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const [errs, setErrs] = useState<Record<string,string>>({});

  const nameArRef = useRef<any>(null);
  const nameEnRef = useRef<any>(null);
  const pharmaRef = useRef<any>(null);
  const mgrNameRef = useRef<any>(null);
  const emailRef = useRef<any>(null);
  const phoneRef = useRef<any>(null);
  const passwordRef = useRef<any>(null);
  const confirmPassRef = useRef<any>(null);

  const validate = () => {
    const e: Record<string,string> = {};
    if (!data.nameAr.trim()) e.nameAr = tt('phreg.b4bde92d');
    if (!data.type) e.type = tt('phreg.fcfb3aee');
    if (!data.managerName.trim()) e.mgr = tt('phreg.b4bde92d');
    if (!Validate.email(data.managerEmail)) e.email = tt('phreg.dcfb041e');
    if (!Validate.phone(data.managerPhone)) e.phone = tt('phreg.10222dfa');
    if (!data.pharmacistName.trim()) e.pharma = tt('phreg.b4bde92d');
    const ps = Validate.password(data.password);
    if (!ps.valid) e.pass = AR ? ps.msgAr : ps.msgEn;
    if (data.password !== data.confirmPass) e.conf = tt('phreg.passwordsMismatch');
    setErrs(e);
    return Object.keys(e).length === 0;
  };

  const [loading, setLoading] = useState(false);
  
    const handleNext = async (): Promise<boolean> => {
    if (!validate()) return false;
    setLoading(true);
    try {
      const r = await startOnboardingAccount({
        phone: data.managerPhone,
        password: data.password,
        full_name: data.managerName,
        email: data.managerEmail,
        type: 'pharmacy',
      }, 'pharmacy');
      if (!r.ok) setErrs({ phone: r.message || 'Error' });
      return r.ok;
    } finally {
      setLoading(false);
    }
  };
  useStepSaver(submitRef, handleNext);

  return (
    <View>

      <Text style={[s.label, { color:theme.text, textAlign:AR?'right':'left' }]}>{tt('phreg.dad0a6a0')} *</Text>
      <View style={{ gap:SP.sm, marginBottom:SP.xl }}>
        {PHARMACY_TYPES.map(pt => {
          const sel = data.type === pt.id;
          return (
            <TouchableOpacity testID={`reg-kind-${pt.id}`} key={pt.id} onPress={() => update({ type:pt.id })} style={[s.typeRow, { backgroundColor: sel ? theme.primaryLight : theme.surface2, borderColor: sel ? theme.primary : theme.border, flexDirection: AR?'row-reverse':'row' }]}>
              <I name={pt.icon} size={22} color={sel ? theme.primary : theme.textSub} />
              <Text style={{ flex:1, fontSize:FS.md, color:sel?theme.primary:theme.text, fontWeight:sel?FW.bold:FW.reg, textAlign:AR?'right':'left' }}>{AR?pt.ar:pt.en}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <NInput testID="reg-field-name-ar" innerRef={nameArRef} label={tt('phreg.8c0089ab')} placeholder={tt('phreg.91bfb7cc')} value={data.nameAr} onChange={v=>update({nameAr:v})} required error={errs.nameAr} caps="words" returnKey="next" onSubmit={() => nameEnRef.current?.focus()} />
      <NInput testID="reg-field-name-en" innerRef={nameEnRef} label={tt('phreg.18677482')} placeholder={tt('phx.78be9f17')} value={data.nameEn} onChange={v=>update({nameEn:v})} caps="words" returnKey="next" onSubmit={() => pharmaRef.current?.focus()} />

      <NDivider label={tt('phreg.ce98e822')} style={{ marginVertical:SP.lg }} />
      <NInput testID="reg-field-pharmacist-name" innerRef={pharmaRef} label={tt('phreg.e251ab31')} placeholder={tt('phreg.5238c2fa')} value={data.pharmacistName} onChange={v=>update({pharmacistName:v})} required error={errs.pharma} caps="words" hint={tt('phreg.b4a73289')} returnKey="next" onSubmit={() => mgrNameRef.current?.focus()} />
      
      <NDivider label={tt('phreg.0b853973')} style={{ marginVertical:SP.lg }} />
      <NInput testID="reg-field-manager-name" innerRef={mgrNameRef} label={tt('phreg.ecf7698a')} placeholder={tt('phreg.acbee32f')} value={data.managerName} onChange={v=>update({managerName:v})} required error={errs.mgr} caps="words" returnKey="next" onSubmit={() => emailRef.current?.focus()} />
      <NInput testID="reg-field-manager-email" innerRef={emailRef} label={tt('phreg.8605844e')} placeholder="pharmacy@email.com" value={data.managerEmail} onChange={v=>update({managerEmail:v.toLowerCase()})} required error={errs.email} kbType="email-address" returnKey="next" onSubmit={() => phoneRef.current?.focus()} />
      <NPhoneInput testID="reg-field-manager-phone" innerRef={phoneRef} label={tt('phreg.42c8946e')} value={data.managerPhone} onChange={v=>update({managerPhone:v})} required error={errs.phone} />
      <NInput testID="reg-field-password" innerRef={passwordRef} label={tt('phreg.password')} placeholder="••••••••" value={data.password} onChange={v=>update({password:v})} secure required error={errs.pass} hint={tt('phreg.eee78da7')} returnKey="next" onSubmit={() => confirmPassRef.current?.focus()} />
      <NPassStrength password={data.password} />
      <NInput testID="reg-field-confirm-pass" innerRef={confirmPassRef} label={tt('phreg.confirmPassword')} placeholder="••••••••" value={data.confirmPass} onChange={v=>update({confirmPass:v})} secure required error={errs.conf} returnKey="done" onSubmit={handleNext} />

      <Text style={{ fontSize: 13, fontWeight: '700', color: theme.text, marginTop: 12, marginBottom: 6, textAlign: AR ? 'right' : 'left' }}>{tt('phreg.217eba4d')}</Text>
      <View style={{ flexDirection: AR ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        {LANGS.map(l => {
          const on = (data.languages || []).includes(l.id);
          return (
            <TouchableOpacity testID={`reg-language-${l.id}`} key={l.id} onPress={() => update({ languages: on ? data.languages.filter((x: string) => x !== l.id) : [...(data.languages || []), l.id] })}
              style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: on ? theme.primary : theme.border, backgroundColor: on ? theme.primaryLight : theme.bg }}>
              <Text style={{ fontSize: 13, color: on ? theme.primary : theme.text }}>{AR ? l.ar : l.en}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
function PStep2Legal({ data, update, submitRef, uploads }: StepProps<PharmacyRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const { show } = useToast(); const AR = lang === 'ar';
  const [errs, setErrs] = useState<Record<string,string>>({});
  const [loading, setLoading] = useState(false);

  const validate = () => {
    const e: Record<string,string> = {};
    if (!Validate.cr(data.crNumber)) e.cr = tt('phreg.3d1b511a');
    if (!data.mohLicense.trim()) e.moh = tt('phreg.b4bde92d');
    if (!data.sfdaNumber.trim()) e.sfda = tt('phreg.cee7dc79');
    const expiryErr = licenseExpiryError(data.licenseExpiry, AR, tt); if (expiryErr) e.expiry = expiryErr;
    if (!Validate.iban(data.iban)) e.iban = tt('phreg.53935c75');
    const vatErr = vatDeclarationError(data.vatStatus, data.taxNumber);
    if (vatErr === 'status') e.vatStatus = tt('wizard.vatStatusRequired');
    if (vatErr === 'number') e.vatNumber = tt('wizard.vatNumberInvalid');
    setErrs(e); return Object.keys(e).length === 0;
  };

  const pick = useDocumentPicker<PharmacyRegData>(update);

  const handleNext = async (): Promise<boolean> => {
    if (!validate()) return false;
    const missing = firstMissingDoc(data, REQUIRED_DOCS);
    if (missing) { show(AR ? `أرفق ${missing.ar}` : `Attach the ${missing.en}`, 'error'); return false; }
    setLoading(true);
    try {
      const crUrl = await uploads.file(data.crUri, 'cr');
      const mohUrl = await uploads.file(data.mohUri, 'moh');
      const sfdaUrl = await uploads.file(data.sfdaUri, 'sfda');

      await ProviderApi.step2({
        license_number: data.crNumber,
        ...vatStep2Fields(data.vatStatus, data.taxNumber),
        license_documents: [crUrl, mohUrl, sfdaUrl],
        // U-32: typed alongside — submit() turns each entry into a provider_documents KYC row.
        license_documents_typed: [
          crUrl ? { doc_type: 'commercial_registration', storage_id: crUrl } : null,
          mohUrl ? { doc_type: 'facility_license', storage_id: mohUrl } : null,
          sfdaUrl ? { doc_type: 'other', storage_id: sfdaUrl } : null,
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
      <NInput testID="reg-field-cr-number" label={tt('phreg.09540875')} placeholder="1234567890" value={data.crNumber} onChange={v=>update({crNumber:v.replace(/\D/g,'')})} required error={errs.cr} kbType="numeric" maxLen={10} />
      <NInput testID="reg-field-moh-license" label={tt('phreg.a80db342')} placeholder={tt('phx.5b9a7569')} value={data.mohLicense} onChange={v=>update({mohLicense:v})} required error={errs.moh} hint={tt('phreg.8657e8d2')} />
      <NInput testID="reg-field-sfda-number" label={tt('phreg.b13a67b8')} placeholder={tt('phx.99185f24')} value={data.sfdaNumber} onChange={v=>update({sfdaNumber:v})} required error={errs.sfda} hint={tt('phreg.e1f1d5f7')} />
      <LicenseExpiryField testID="reg-field-license-expiry" value={data.licenseExpiry} onChange={v=>update({licenseExpiry:v})} error={errs.expiry} />
      <NInput testID="reg-field-iban" label={tt('phreg.730b8353')} placeholder={tt('phx.8b707323')} value={data.iban} onChange={v=>update({iban:v.toUpperCase().replace(/\s/g,'')})} required error={errs.iban} maxLen={24} hint={tt('phreg.f8a55b7b')} />
      <VatDeclarationField status={data.vatStatus} number={data.taxNumber}
        onStatus={v=>update({vatStatus:v})} onNumber={v=>update({taxNumber:v})}
        statusError={errs.vatStatus} numberError={errs.vatNumber} />

      <Text style={[s.sectionTitle, { color:theme.text, textAlign:AR?'right':'left', marginTop: SP.md }]}>{tt('phreg.79461c83')}</Text>
      <View style={s.docGrid}>
        <DocCard testID="reg-doc-cr-uri" label={tt('phreg.4f5b2580')} done={!!data.crUri} onPress={() => pick('crUri')} required />
        <DocCard testID="reg-doc-moh-uri" label={tt('phreg.d79ac71e')} done={!!data.mohUri} onPress={() => pick('mohUri')} required />
        <DocCard testID="reg-doc-sfda-uri" label={tt('phreg.32fb853d')} done={!!data.sfdaUri} onPress={() => pick('sfdaUri')} required />
        <DocCard testID="reg-doc-logo-uri" label={tt('phreg.7d87fb6f')} done={!!data.logoUri} onPress={() => pick('logoUri')} />
      </View>
    </View>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
function PStep3Location({ data, update, submitRef }: StepProps<PharmacyRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const [showMap, setShowMap] = useState(false);
  const [errs, setErrs] = useState<Record<string,string>>({});

  const validate = () => {
    const e: Record<string,string> = {};
    if (!data.region) e.city = tt('phreg.a138dac5');
    else if (!data.city) e.city = tt('phreg.99ecd66a');
    else if (!data.district) e.city = tt('phreg.ac994991');
    if (!data.address.trim()) e.address = tt('phreg.49a2e744');
    setErrs(e); return Object.keys(e).length === 0;
  };

  const handleNext = (): boolean => {
    if (!validate()) return false;
    return true;
  };
  useStepSaver(submitRef, handleNext);

  return (
    <View>
      <Text style={[s.label, { color:theme.text, textAlign:AR?'right':'left' }]}>{tt('phreg.5a85d253')} *</Text>
      <GeoPicker value={{ region: data.region, city: data.city, district: data.district }} onChange={v=>update({ region: v.region, city: v.city, district: v.district })} locale={lang} />
      {errs.city && <Text style={s.err}>{errs.city}</Text>}
      <NInput testID="reg-field-address" label={tt('phreg.e2bff93c')} placeholder={tt('phreg.c2230806')} value={data.address} onChange={v=>update({address:v})} required error={errs.address} multi lines={2} />
      <NBtn testID="reg-map-open" label={data.location?.lat ? (tt('phreg.dcb243b1')) : (tt('phreg.c3bbf60a'))} variant="outline" onPress={() => setShowMap(true)} style={{ marginBottom: SP.xl }} />
      <LocationPickerModal visible={showMap} onClose={() => setShowMap(false)} initialLocation={data.location?.lat ? data.location : undefined} onSelectLocation={(loc: any) => { update({ location: { lat: loc.lat, lng: loc.lng } }); setShowMap(false); }} />

      {/* Delivery Zone with Interactive Map Circle */}
      <NCard style={{ marginBottom:SP.xl, marginTop: SP.md }}>
        <NToggle testID="reg-toggle-has-delivery" label={tt('phreg.699dae00')} sub={tt('phreg.df4dd0aa')} value={data.hasDelivery} onChange={v=>update({hasDelivery:v})} />

        {data.hasDelivery && (
          <View style={{ marginTop:SP.lg }}>
            <OwnDeliveryFields value={data.ownDelivery} onChange={(patch) => update({ ownDelivery: { ...data.ownDelivery, ...patch } })} cityCode={data.city || undefined} />

            {!data.ownDelivery.enabled && (<>
            <Text style={[s.label, { color:theme.text, textAlign:AR?'right':'left' }]}>{tt('phreg.0c2459e1')}</Text>
            
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md, marginBottom: SP.md }}>
              <TouchableOpacity testID="reg-radius-dec" 
                onPress={() => update({ deliveryRadius: Math.max(1, data.deliveryRadius - 1) })}
                style={{ width: 44, height: 44, borderRadius: R.md, backgroundColor: theme.surface3, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border }}
              >
                <Text style={{ fontSize: 20, fontWeight: 'bold', color: theme.text }}>-</Text>
              </TouchableOpacity>
              <TextInput testID="reg-field-delivery-radius"
                value={String(data.deliveryRadius)}
                onChangeText={v => {
                  const num = parseInt(v.replace(/\D/g, '')) || 0;
                  update({ deliveryRadius: Math.min(100, Math.max(1, num)) });
                }}
                keyboardType="numeric"
                style={{ flex: 1, height: 44, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.inputBg, borderRadius: R.md, color: theme.text, textAlign: 'center', fontSize: FS.md, fontWeight: 'bold' }}
              />
              <TouchableOpacity testID="reg-radius-inc" 
                onPress={() => update({ deliveryRadius: Math.min(100, data.deliveryRadius + 1) })}
                style={{ width: 44, height: 44, borderRadius: R.md, backgroundColor: theme.surface3, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border }}
              >
                <Text style={{ fontSize: 20, fontWeight: 'bold', color: theme.text }}>+</Text>
              </TouchableOpacity>
              <Text style={{ color: theme.textSub, fontSize: FS.md }}>{tt('phreg.17e9ee72')}</Text>
            </View>

            <View style={{ flexDirection:'row', flexWrap:'wrap', gap:SP.sm, marginBottom:SP.md }}>
              {[2, 4, 6, 8, 10, 15, 20, 50].map(r => (
                <TouchableOpacity testID={`reg-radius-${r}`} key={r} onPress={() => update({ deliveryRadius:r })} style={[s.radiusChip, { backgroundColor: data.deliveryRadius===r ? theme.primary : theme.surface2, borderColor: data.deliveryRadius===r ? theme.primary : theme.border }]}>
                  <Text style={{ color:data.deliveryRadius===r?theme.textInv:theme.text, fontWeight:FW.semi }}>{r} {tt('qqcd.43b7eb43')}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={{ height: 200, borderRadius: R.lg, overflow: 'hidden', borderWidth: 1, borderColor: theme.border, marginBottom: SP.md }}>
              <MapView
                style={{ flex: 1 }}
                initialRegion={{ latitude: 24.7136, longitude: 46.6753, latitudeDelta: 0.2, longitudeDelta: 0.2 }}
              >
                <Marker coordinate={{ latitude: 24.7136, longitude: 46.6753 }} />
                <Circle
                  center={{ latitude: 24.7136, longitude: 46.6753 }}
                  radius={data.deliveryRadius * 1000}
                  strokeColor={theme.primary}
                  fillColor={withAlpha(tokens.warning, 0.2)}
                />
              </MapView>
            </View>

            <NCard style={{ backgroundColor:theme.infoBg, padding:SP.md }}>
              <Text style={{ fontSize:FS.xs, color:theme.info, lineHeight:18, textAlign:AR?'right':'left' }}>
                {tt('tpae.50359c66', { p1: String(data.deliveryRadius) })}
              </Text>
            </NCard>
            </>)}
          </View>
        )}
      </NCard>
    </View>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
function PStep4Hours({ data, update, submitRef }: StepProps<PharmacyRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const [showVacationCal, setShowVacationCal] = useState(false);

  const HOURS = Array.from({length:24}, (_,i) => {
    const h = i.toString().padStart(2,'0');
    const label = i < 12 ? `${i===0?12:i}:00 AM` : `${i===12?12:i-12}:00 PM`;
    return { val:`${h}:00`, label };
  });

  const toggleDay = (k:string) => {
    const days = data.workDays.includes(k) ? data.workDays.filter(d=>d!==k) : [...data.workDays, k];
    update({ workDays:days });
  };

  const handleNext = (): boolean => { return true; };
  useStepSaver(submitRef, handleNext);

  return (
    <View>

      <NCard style={{ marginBottom:SP.xl }}>
        <NToggle testID="reg-toggle-is24_7" label={tt('phreg.4139f1f5')} sub={tt('phreg.c2784b0e')} value={data.is24_7} onChange={v => update({ is24_7:v, workDays: v? ['SUN','MON','TUE','WED','THU','FRI','SAT']: data.workDays })} />
      </NCard>

      {!data.is24_7 && (
        <>
          <Text style={[s.sectionTitle, { color:theme.text, textAlign:AR?'right':'left' }]}>{tt('phreg.e08c2505')}</Text>
          <View style={{ flexDirection:'row', flexWrap:'wrap', gap:SP.sm, marginBottom:SP.xl }}>
            {WORK_DAYS.map(d => {
              const active = data.workDays.includes(d.k);
              return (
                <TouchableOpacity testID={`reg-day-${d.k}`} key={d.k} onPress={() => toggleDay(d.k)} style={[s.dayChip, { backgroundColor: active ? theme.primary : theme.surface2, borderColor: active ? theme.primary : theme.border }]}>
                  <Text style={{ color:active?theme.textInv:theme.text, fontSize:FS.sm, fontWeight:FW.semi }}>{AR?d.ar:d.k}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

                    <NCard style={{ marginBottom:SP.xl }}>
            <Text style={[s.sectionTitle, { color:theme.text, textAlign:AR?'right':'left', marginBottom:SP.lg }]}>{tt('phreg.3b9aca5f')}</Text>
            
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginBottom: SP.md }}>
              {['morning', 'evening', 'both'].map((type) => (
                <TouchableOpacity testID={`reg-shift-${type}`}
                  key={type}
                  onPress={() => update({ shiftType: type as any })}
                  style={{ flex: 1, padding: SP.sm, borderRadius: R.md, borderWidth: 1.5, borderColor: data.shiftType === type ? theme.primary : theme.border, backgroundColor: data.shiftType === type ? theme.primary + '11' : theme.surface2, alignItems: 'center' }}>
                  <Text style={{ color: data.shiftType === type ? theme.primary : theme.textSub, fontWeight: FW.bold, fontSize: FS.sm }}>
                    {(type === 'morning' ? tt('nng.b31948df') : type === 'evening' ? tt('nng.b3fff297') : tt('nng.6411a195'))}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {(data.shiftType === 'morning' || data.shiftType === 'both') && (
              <View style={{ marginBottom: SP.md }}>
                <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.text, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>{tt('phreg.cb086206')}</Text>
                <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md }}>
                  <View style={{ flex: 1 }}><NDropdown testID="reg-field-open-time" label={tt('phreg.ecdb7711')} value={data.openTime} options={HOURS} onChange={v=>update({openTime:v})} /></View>
                  <View style={{ flex: 1 }}><NDropdown testID="reg-field-close-time" label={tt('phreg.32c46ecf')} value={data.closeTime} options={HOURS} onChange={v=>update({closeTime:v})} /></View>
                </View>
              </View>
            )}

            {(data.shiftType === 'evening' || data.shiftType === 'both') && (
              <View>
                <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.text, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>{tt('phreg.13027adb')}</Text>
                <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md }}>
                  <View style={{ flex: 1 }}><NDropdown testID="reg-field-evening-open-time" label={tt('phreg.ecdb7711')} value={data.eveningOpenTime} options={HOURS} onChange={v=>update({eveningOpenTime:v})} /></View>
                  <View style={{ flex: 1 }}><NDropdown testID="reg-field-evening-close-time" label={tt('phreg.32c46ecf')} value={data.eveningCloseTime} options={HOURS} onChange={v=>update({eveningCloseTime:v})} /></View>
                </View>
              </View>
            )}
          </NCard>

          <NCard style={{ marginBottom:SP.xl, display: 'none' }}>
            <NToggle testID="reg-toggle-has-night-shift" label={tt('phreg.d765d626')} sub={tt('phreg.639e803e')} value={data.hasNightShift} onChange={v=>update({hasNightShift:v})} />
          </NCard>
        </>
      )}

      <TouchableOpacity testID="reg-field-vacation-date" onPress={() => setShowVacationCal(true)}>
        <NInput label={tt('phreg.8575bc1a')} placeholder={tt('phreg.e2701538')} value={data.vacationDate} onChange={() => {}} editable={false} icon="calendar" />
      </TouchableOpacity>

      <NDatePickerSheet
        visible={showVacationCal}
        value={data.vacationDate}
        onChange={(v: string) => update({ vacationDate: v })}
        onClose={() => setShowVacationCal(false)}
        title={tt('phreg.8ed38ddc')}
      />
    </View>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
function PStep5Catalog({ data, update, submitRef }: StepProps<PharmacyRegData>) {
  const { width: W } = useWindowDimensions();
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const { show } = useToast(); const AR = lang === 'ar';

  const toggleCat = (id:string) => {
    const cats = data.enabledCategories.includes(id) ? data.enabledCategories.filter(c=>c!==id) : [...data.enabledCategories, id];
    update({ enabledCategories:cats });
  };

  const handleNext = (): boolean => {
    if (!data.enabledCategories || data.enabledCategories.length === 0) {
      show(tt('phreg.06829d11'), 'error');
      return false;
    }
    return true;
  };
  useStepSaver(submitRef, handleNext);

  return (
    <View>

      <NCard style={{ marginBottom:SP.xl }}>
        <Text style={[s.sectionTitle, { color:theme.text, textAlign:AR?'right':'left', marginBottom:SP.lg }]}>{tt('phreg.19854933')}</Text>
        <NToggle testID="reg-toggle-rx-dispensing" label={tt('phreg.5b8f30d5')} sub={tt('phreg.e94a5a84')} value={data.rxDispensing} onChange={v=>update({rxDispensing:v})} />
        <NToggle testID="reg-toggle-otc-selling" label={tt('phreg.30c64d6a')} sub={tt('phreg.c7af7422')} value={data.otcSelling} onChange={v=>update({otcSelling:v})} />
      </NCard>

      <Text style={[s.sectionTitle, { color:theme.text, textAlign:AR?'right':'left' }]}>{tt('phreg.d50b8afe')}</Text>
      <View style={{ flexDirection:'row', flexWrap:'wrap', gap:SP.md, marginBottom:SP.xl }}>
        {PHARMA_CATS.map(cat => {
          const active = data.enabledCategories.includes(cat.id);
          return (
            <TouchableOpacity testID={`reg-category-${cat.id}`} key={cat.id} onPress={() => toggleCat(cat.id)} style={[s.catCard, { backgroundColor: active ? theme.primaryLight : theme.surface2, borderColor: active ? theme.primary : theme.border, width: (W - SP.xl*2 - SP.md*2) / 3 - 1 }]}>
              <View style={{ marginBottom:SP.xs }}><I name={cat.icon} size={22} color={active ? theme.primary : theme.textSub} /></View>
              <Text style={{ fontSize:FS.xs, color:active?theme.primary:theme.text, fontWeight:active?FW.bold:FW.reg, textAlign:'center', lineHeight:16 }}>{AR?cat.ar:cat.en}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={{ flexDirection:AR?'row-reverse':'row', gap:SP.md, marginBottom:SP.xl }}>
        <View style={{ flex:1 }}><NBtn testID="reg-select-all" label={tt('phreg.ac65a989')} variant="outline" size="sm" onPress={() => update({ enabledCategories: PHARMA_CATS.map(c=>c.id) })} /></View>
        <View style={{ flex:1 }}><NBtn testID="reg-select-none" label={tt('phreg.a007f1de')} variant="secondary" size="sm" onPress={() => update({ enabledCategories:[] })} /></View>
      </View>
    </View>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
function PStep6Delivery({ data, update, submitRef }: StepProps<PharmacyRegData>) {
 const insuranceCatalog = useInsuranceCatalog();
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';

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
        const nextPlans = item.plans.includes(plan) ? item.plans.filter(p => p !== plan) : [...item.plans, plan];
        return { ...item, plans: nextPlans };
      }
      return item;
    });
    update({ acceptedInsurance: updated });
  };

  const handleNext = (): boolean => { return true; };
  useStepSaver(submitRef, handleNext);

  return (
    <View>

      {data.hasDelivery && (
        <NCard style={{ marginBottom:SP.xl }}>
          <Text style={[s.sectionTitle, { color:theme.text, textAlign:AR?'right':'left', marginBottom:SP.lg }]}>{tt('phreg.73b58846')}</Text>
          {!data.ownDelivery.enabled && <NPriceInput testID="reg-field-delivery-fee" label={tt('phreg.08e8d9d3')} value={data.deliveryFee} onChange={v=>update({deliveryFee:v})} required />}
          {!data.ownDelivery.enabled && <NPriceInput testID="reg-field-free-delivery-above" label={tt('phreg.b00bad4a')} value={data.freeDeliveryAbove} onChange={v=>update({freeDeliveryAbove:v})} />}
          <NPriceInput testID="reg-field-min-order-sar" label={tt('phreg.d7bb6124')} value={data.minOrderSAR} onChange={v=>update({minOrderSAR:v})} required />
          
          <NToggle testID="reg-toggle-express-delivery" label={tt('phreg.75b7c909')} sub={tt('phreg.33ff4303')} value={data.expressDelivery} onChange={v=>update({expressDelivery:v})} />
          {data.expressDelivery && (
            <View style={{ marginTop:SP.md, gap:SP.sm }}>
              <NPriceInput testID="reg-field-express-fee" label={tt('phreg.a7e32cb1')} value={data.expressFee} onChange={v=>update({expressFee:v})} required />
              <NInput testID="reg-field-express-minutes" label={tt('phreg.120a94dc')} placeholder="30" value={data.expressMinutes} onChange={v=>update({expressMinutes:v.replace(/\D/g,'')})} kbType="numeric" maxLen={3} />
            </View>
          )}
        </NCard>
      )}

      <NCard style={{ marginBottom:SP.xl }}>
        <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: SP.md }}>
          <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text }}>{tt('phreg.e29be897')}</Text>
          <Switch testID="reg-toggle-cash-only" value={!data.cashOnly} onValueChange={v=>update({cashOnly:!v})} />
        </View>

        {!data.cashOnly && (
          <View style={{ marginTop: SP.md }}>
            <Text style={{ fontSize: FS.sm, color: theme.textSub, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>{tt('phreg.654a2a7f')}</Text>
            {insuranceCatalog.map(co => {
              const acceptedObj = data.acceptedInsurance?.find(c => c.companyId === co.id);
              const isAccepted = !!acceptedObj;

              return (
                <View key={co.id} style={{ backgroundColor: theme.surface, padding: SP.md, borderRadius: R.md, marginBottom: SP.sm, borderWidth: 1, borderColor: isAccepted ? theme.primary : theme.border }}>
                  <TouchableOpacity testID={`reg-insurance-company-${co.id}`} onPress={() => toggleCompany(co.id)} style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: FS.md, color: theme.text, fontWeight: FW.bold }}>{AR ? co.ar : co.en}</Text>
                    <View style={{ width: 22, height: 22, borderRadius: R.sm, borderWidth: 2, borderColor: isAccepted ? theme.primary : theme.border, backgroundColor: isAccepted ? theme.primary : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                      {isAccepted && <I name="check" size={12} color={theme.textInv} />}
                    </View>
                  </TouchableOpacity>

                  {isAccepted && (
                    <View style={{ marginTop: SP.sm, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: SP.sm }}>
                      <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left' }}>{tt('phreg.c2862f7b')}</Text>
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
      </NCard>
    </View>
  );
}

// ══════════════════════════════════════════════════════════════════════════════

// ─── Styles ───────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  label: { fontSize:FS.sm, fontWeight:FW.semi, marginBottom:SP.xs },
  err: { fontSize:FS.xs, color:C.red500, marginTop:SP.xs, marginBottom:SP.sm },
  sectionTitle:{ fontSize:FS.md, fontWeight:FW.bold, marginBottom:SP.md },
  typeRow: { borderRadius:R.lg, borderWidth:1.5, padding:SP.lg, gap:SP.md, alignItems:'center', marginBottom:SP.sm },
  docCard: { borderRadius:R.xl, borderWidth:2, padding:SP.lg, alignItems:'center', justifyContent:'center', flex:1, minHeight: 90, marginHorizontal: 2 },
  docGrid: { flexDirection:'row', flexWrap:'wrap', gap:SP.sm, marginBottom:SP.xl },
  cityChip: { paddingHorizontal:SP.lg, paddingVertical:SP.sm, borderRadius:R.full, borderWidth:1.5 },
  mapBox: { borderRadius:R.xl, borderWidth:2, borderStyle:'dashed', padding:SP.xxl, alignItems:'center' },
  radiusChip: { paddingHorizontal:SP.lg, paddingVertical:SP.sm, borderRadius:R.full, borderWidth:1.5, marginBottom: 4 },
  dayChip: { paddingHorizontal:SP.lg, paddingVertical:SP.sm, borderRadius:R.full, borderWidth:1.5 },
  catCard: { padding: SP.sm, borderWidth: 1.5, borderRadius: R.lg, alignItems: 'center', justifyContent: 'center', minHeight: 80, position: 'relative' },
  catCheck: { position: 'absolute', top: 6, right: 6, width: 14, height: 14, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  sumRow: { flexDirection: 'row', alignItems: 'center', gap: SP.md, paddingVertical: SP.sm },
});
