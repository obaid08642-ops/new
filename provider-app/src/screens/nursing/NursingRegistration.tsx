import { startOnboardingAccount, firstMissingDoc, useStepSaver, documentsStepError, vatDeclarationError, vatStep2Fields } from '../registration/kit';
import type { StepProps, Uploader, RequiredDoc, VatStatusChoice } from '../registration/kit';
import { DocCard, LicenseExpiryField, NoticeSection, VatDeclarationField, licenseExpiryError, useDocumentPicker } from '../registration/WizardParts';
import type { NoticeText } from '../registration/WizardParts';
import { RegistrationWizard } from '../registration/RegistrationWizard';
import type { RegistrationProps, WizardConfig } from '../registration/RegistrationWizard';
import React, { useState, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Switch, Alert, TextInput } from 'react-native';
import { ProviderApi } from '../../api/provider';
import { useInsuranceCatalog, useServicesCatalog } from '../../api/catalogs';
import { useTheme, useLang, useToast } from '../../context';
import { NBtn, NCard, NInput, NPhoneInput, NPassStrength, NCheckbox, NToggle, NDivider, NPriceInput, NDatePickerSheet } from '../../components/ui';
import { I, IBg } from '../../components/icons';
import { Validate } from '../../security/Security';
import { parsePrice } from '../shared/myServicesLogic';
import { SP, R, FS, FW, LANGS } from '../../constants';
import { LocationPickerModal } from '../../components/LocationPickerModal';
import { GeoPicker } from '../../components/GeoPicker';
import { tokens, withAlpha } from '../../theme/tokens';


const PROVIDER_MODES = [
  { id:'individual', ar:'ممرض/ممرضة مستقل', en:'Independent Nurse', color:tokens.pink },
  { id:'company', ar:'شركة تمريض منزلي', en:'Nursing Company', color:tokens.purple },
] as const;

const PRICING_MODELS = [
  { id:'per_visit', ar:'بالزيارة', en:'Per Visit', hint_ar:'زيارة واحدة', hint_en:'Single visit' },
  { id:'per_hour', ar:'بالساعة', en:'Per Hour', hint_ar:'سعر الساعة الواحدة', hint_en:'Hourly rate' },
  { id:'per_day', ar:'باليوم', en:'Per Day', hint_ar:'إقامة يومية كاملة', hint_en:'Full day (24h) rate' },
  { id:'per_month', ar:'بالشهر', en:'Per Month', hint_ar:'عقد شهري متواصل', hint_en:'Monthly contract rate' },
] as const;

const WORK_DAYS = [
  { k: 'SUN', ar: 'الأحد', en: 'Sun' },
  { k: 'MON', ar: 'الاثنين', en: 'Mon' },
  { k: 'TUE', ar: 'الثلاثاء', en: 'Tue' },
  { k: 'WED', ar: 'الأربعاء', en: 'Wed' },
  { k: 'THU', ar: 'الخميس', en: 'Thu' },
  { k: 'FRI', ar: 'الجمعة', en: 'Fri' },
  { k: 'SAT', ar: 'السبت', en: 'Sat' },
] as const;

interface NurseRegData {
  mode: 'individual' | 'company';
  nameAr: string; nameEn: string;
  gender: string;
  languages: string[];
  managerName: string; managerPhone: string; managerEmail: string;
  password: string; confirmPass: string;
  // KYC
  scfhsNumber: string; scfhsExpiry: string; nationalId: string;
  crNumber: string; mohLicense: string; iban: string; accountHolderName: string;
  /** C5 Saudi VAT declaration (individual and company alike); approval is blocked until it is made. */ vatStatus: VatStatusChoice; vatNumber: string;
  scfhsUri: string; crUri: string; mohUri: string; photoUri: string;
  // Services
  enabledServices: string[];
  servicePrices: Record<string, string>; // own price per chosen service (SAR), what the patient pays
  // Pricing
  pricingModels: string[];
  priceVisit: string; priceHour: string; priceDay: string; priceMonth: string;
  // Coverage & Map
  region?: string; city: string; location: {lat: number; lng: number}; district: string; address: string;
  coverageRadius: number;
  // Schedule
  workDays: string[]; shiftType: 'morning' | 'evening' | 'both'; openTime: string; closeTime: string; eveningOpenTime: string; eveningCloseTime: string; is24_7: boolean; vacationDate: string;
  // Insurance
  cashOnly: boolean;
  acceptedInsurance: { companyId: string; plans: string[] }[];
  // Submit
  signatureData: string; signerName: string; signerRole: string;
  termsAgreed: boolean;
}

const INIT: NurseRegData = {
  mode: 'individual', nameAr: '', nameEn: '', gender: '', managerName: '', managerPhone: '', managerEmail: '', password: '', confirmPass: '',
  scfhsNumber: '', scfhsExpiry: '', nationalId: '', crNumber: '', languages: [], mohLicense: '', iban: '', accountHolderName: '', vatStatus: '', vatNumber: '',
  scfhsUri: '', crUri: '', mohUri: '', photoUri: '',
  enabledServices: [], servicePrices: {},
  pricingModels: [], priceVisit: '', priceHour: '', priceDay: '', priceMonth: '',
  city: '', location: { lat: 0, lng: 0 }, district: '', address: '', coverageRadius: 0,
  workDays: [], shiftType: 'morning', openTime: '', closeTime: '', eveningOpenTime: '', eveningCloseTime: '', is24_7: false, vacationDate: '',
  cashOnly: false, acceptedInsurance: [],
  signatureData: '', signerName: '', signerRole: '', termsAgreed: false,
};

// ─── What the nurse / nursing company sends when the application is submitted (same fields as before) ───
async function sendNursing(data: NurseRegData, uploads: Uploader): Promise<void> {
  const docs: string[] = [];
  const docsTyped: Array<{ doc_type: string; storage_id: string }> = [];
  if (data.crUri) { const u = await uploads.file(data.crUri, 'cr'); docs.push(u); docsTyped.push({ doc_type: 'commercial_registration', storage_id: u }); }
  if (data.mohUri) { const u = await uploads.file(data.mohUri, 'moh'); docs.push(u); docsTyped.push({ doc_type: 'facility_license', storage_id: u }); }
  if (data.scfhsUri) { const u = await uploads.file(data.scfhsUri, 'scfhs'); docs.push(u); docsTyped.push({ doc_type: 'medical_license', storage_id: u }); }
  const photoUrl = data.photoUri ? await uploads.file(data.photoUri, 'photo') : undefined;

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
    nursing_services: data.enabledServices.map((id: string) => {
      const price = parsePrice(data.servicePrices?.[id] ?? '');
      if (price === null) throw new Error('nursing_service_price_required'); // the pre-check and step 3 stop this first
      return { key: id, name_ar: id, price };
    }),
    home_visit_radius_km: data.coverageRadius,
    working_hours: workingHours,
    pricingModel: data.pricingModels,
    priceVisit: parseFloat(data.priceVisit) || 0,
    priceHour: parseFloat(data.priceHour) || 0,
    priceDay: parseFloat(data.priceDay) || 0,
    priceMonth: parseFloat(data.priceMonth) || 0,
    gender: data.mode === 'individual' ? data.gender : undefined,
    vacation_date: data.vacationDate || undefined,
    insurance_plans: Object.fromEntries((data.acceptedInsurance || []).filter((ins) => Array.isArray(ins.plans) && ins.plans.length).map((ins) => [ins.companyId, ins.plans])),
  });

  await ProviderApi.step2({
    name_ar: data.nameAr,
    name_en: data.nameEn,
    city: data.city,
    location: data.location,
    district: data.district,
    address: data.address,
    accepts_cash: data.cashOnly,
    accepts_insurance: !data.cashOnly && data.acceptedInsurance.length > 0,
    accepted_insurance: data.acceptedInsurance ? data.acceptedInsurance.map((ins: any) => ins.companyId) : [],
    cr_number: data.crNumber,
    moh_license_number: data.mohLicense,
    scfhs_license_number: data.scfhsNumber,
    scfhs_expiry: data.scfhsExpiry || undefined,
    license_expiry_date: data.scfhsExpiry,
    license_documents: docs,
    license_documents_typed: docsTyped,
    profile_photo: data.photoUri ? photoUrl : undefined,
    ...vatStep2Fields(data.vatStatus, data.vatNumber),
  });
}

const INDIVIDUAL_DOCS: RequiredDoc<NurseRegData>[] = [
  { field: 'scfhsUri', ar: 'ترخيص SCFHS', en: 'SCFHS licence' },
  { field: 'photoUri', ar: 'الصورة الشخصية', en: 'profile photo' },
];
const COMPANY_DOCS: RequiredDoc<NurseRegData>[] = [
  { field: 'crUri', ar: 'السجل التجاري', en: 'CR document' },
  { field: 'mohUri', ar: 'ترخيص MOH', en: 'MOH licence' },
];

const NOTICE: NoticeText = {
  titleAr: 'تنبيه هام جداً', titleEn: 'IMPORTANT NOTICE',
  p1Ar: 'الأسعار والخدمات التمريضية التي حددتها لن تُنشر للجمهور فور اكتمال التسجيل.',
  p1En: 'Your nursing rates, services, and profile will NOT go live immediately.',
  p2Ar: 'مستقبلاً، أي تعديل للأسعار أو تغيير لنطاق التغطية سيتطلب موافقة الأدمن للتأكد من مطابقة تراخيص التمريض المنزلي.',
  p2En: 'Future changes to nursing fees or coverage radius must be reviewed and approved by the Admin first.',
};
const NursingNotice = (p: StepProps<NurseRegData>) => <NoticeSection<NurseRegData> text={NOTICE} submitRef={p.submitRef} />;

const NURSING_WIZARD: WizardConfig<NurseRegData> = {
  init: INIT,
  pages: [
    {
      titleAr: 'الحساب والتراخيص', titleEn: 'Account & Licensing', subAr: 'بيانات الدخول ثم التراخيص والوثائق الرسمية', subEn: 'Login details, then licenses & official documents',
      sections: [
        { comp: NS1, titleAr: 'المعلومات الأساسية', titleEn: 'Basic Info' },
        { comp: NS2, titleAr: 'التراخيص والوثائق', titleEn: 'Licenses & KYC' },
      ],
    },
    {
      titleAr: 'الخدمات والأسعار', titleEn: 'Services & Pricing', subAr: 'حدد خدماتك التمريضية ونماذج التسعير', subEn: 'Select your nursing services and pricing models',
      sections: [
        { comp: NS3, titleAr: 'الخدمات التمريضية', titleEn: 'Nursing Services' },
        { comp: NS4, titleAr: 'نموذج التسعير', titleEn: 'Pricing Model' },
      ],
    },
    {
      titleAr: 'التغطية والجدولة والتأمين', titleEn: 'Coverage, Schedule & Insurance', subAr: 'نطاق التغطية وساعات العمل وشركات التأمين', subEn: 'Coverage area, working hours & insurance',
      sections: [
        { comp: NS5, titleAr: 'نطاق التغطية', titleEn: 'Coverage Area' },
        { comp: NS6, titleAr: 'الجدولة والتأمين', titleEn: 'Schedule & Insurance' },
        { comp: NursingNotice, titleAr: 'تنبيه هام', titleEn: 'Important Notice' },
      ],
    },
  ],
  review: {
    providerType: 'nursing',
    headerAr: 'مراجعة وإرسال', headerEn: 'Review & Submit',
    banner: (d) => (d.cashOnly ? { ar: 'خدمات التمريض المنزلي تعمل بنظام الدفع النقدي فقط — لا يوجد تأمين صحي.', en: 'Home nursing services operate on cash-only basis — no health insurance.' } : null),
    summary: {
      titleAr: 'ملخص الطلب', titleEn: 'Application Summary',
      rows: (d, AR, tt) => {
        const pm = PROVIDER_MODES.find((m) => m.id === d.mode);
        const prices = PRICING_MODELS.filter((m) => d.pricingModels.includes(m.id)).map((m) => (AR ? m.ar : m.en)).join(' / ');
        return [
          { label: tt('nreg.78e727ee'), value: d.nameAr || '—' },
          { label: tt('nreg.518e68b1'), value: pm ? (AR ? pm.ar : pm.en) : '—' },
          { label: tt('nreg.095d1753'), value: [d.region, d.city, d.district].filter(Boolean).join(' / ') || '—' },
          { label: tt('nreg.4e1c5cae'), value: `${d.enabledServices.length}` },
          { label: tt('nreg.d6702eb6'), value: prices || '—' },
          { label: tt('nreg.d39f530f'), value: `${d.coverageRadius} km` },
          { label: tt('nreg.c79563f6'), value: d.cashOnly ? (tt('nreg.f2447cd4')) : (tt('nreg.4c580f5b')) },
        ];
      },
    },
    signatoryRoleHint: { ar: 'مثال: المالك، المدير التنفيذي', en: 'e.g. Owner, CEO' },
    signatureTitle: { ar: 'توقيع الممثل المفوض', en: 'Authorized Signature' },
    agree: { ar: 'أوافق على شروط وأحكام نبض بلس وسياسة الخصوصية.', en: 'I agree to Nabd+ Terms & Privacy Policy.' },
    submitLabel: { ar: 'إرسال الطلب للمراجعة', en: 'Submit Application' },
    precheck: (data, AR, tt) => {
      if (!data.nameAr.trim() || !data.nameEn.trim() || !data.managerEmail.trim() || !data.city.trim() || !data.address.trim()) {
        return tt('nreg.d9e47bf9');
      }
      if (!data.location?.lat || !data.location?.lng) {
        return tt('nreg.48d20ddb');
      }
      if (!data.enabledServices.length || !data.pricingModels.length) {
        return tt('nreg.fd6cc3d2');
      }
      if (data.enabledServices.some((id: string) => parsePrice(data.servicePrices?.[id] ?? '') === null)) {
        return tt('nreg.bcabe5ed');
      }
      const priceByModel: Record<string, string> = { per_visit: data.priceVisit, per_hour: data.priceHour, per_day: data.priceDay, per_month: data.priceMonth };
      const missingPrice = data.pricingModels.find((model: string) => !String(priceByModel[model] || '').trim() || Number(priceByModel[model]) <= 0);
      if (missingPrice) {
        return tt('nreg.50608b2a');
      }
      if (!Number(data.coverageRadius) || data.coverageRadius <= 0 || (!data.is24_7 && (!data.workDays.length || !data.openTime || !data.closeTime))) {
        return tt('nreg.5ce9ecac');
      }
      return null;
    },
    run: sendNursing,
    coords: (d) => ({ lat: d.location?.lat || 0, lng: d.location?.lng || 0 }),
  },
};

export function NursingRegistration(props: RegistrationProps<NurseRegData>) {
  return <RegistrationWizard config={NURSING_WIZARD} {...props} />;
}

// ── STEP 1: BASIC INFO ──────────────────────────────────────────
function NS1({ data, update, submitRef }: StepProps<NurseRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [showLocModal, setShowLocModal] = useState(false);

  const nameArRef = useRef<any>(null);
  const nameEnRef = useRef<any>(null);
  const mgrNameRef = useRef<any>(null);
  const emailRef = useRef<any>(null);
  const phoneRef = useRef<any>(null);
  const passwordRef = useRef<any>(null);
  const confirmPassRef = useRef<any>(null);
  
  const validate = () => {
    const e: Record<string, string> = {};
    if (!data.mode) e.mode = tt('nurreg.95c22936');
    if (!data.nameAr.trim()) e.name = tt('nurreg.b4bde92d');
    if (!data.managerName.trim()) e.mgr = tt('nurreg.b4bde92d');
    if (!Validate.email(data.managerEmail)) e.email = tt('nurreg.dcfb041e');
    if (!Validate.phone(data.managerPhone)) e.phone = tt('nurreg.10222dfa');
    const ps = Validate.password(data.password);
    if (!ps.valid) e.pass = AR ? ps.msgAr : ps.msgEn;
    if (data.password !== data.confirmPass) e.conf = tt('nurreg.4dda098a');
    setErrs(e); return Object.keys(e).length === 0;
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
        // X-3 (audit4): the mode picker IS the type choice — an independent nurse is a
        // `nursing` account (its own backend doc set + step3 whitelist); only a company
        // is `home_care`. The hardcoded home_care registered individuals against the
        // company KYC set under the wrong type.
        type: data.mode === 'individual' ? 'nursing' : 'home_care',
      }, data.mode === 'individual' ? 'nursing' : 'home_care');
      if (!r.ok) setErrs({ phone: r.message || 'Error' });
      return r.ok;
    } finally {
      setLoading(false);
    }
  };
  useStepSaver(submitRef, handleNext);

  return (
    <View>

      <View style={{ marginBottom: SP.xl }}>
        <Text style={[st.label, { color: theme.text, textAlign: AR ? 'right' : 'left' }]}>{tt('nurreg.5b2ea22b')}<Text style={{ color: theme.danger }}> *</Text></Text>
        {PROVIDER_MODES.map(pm => {
          const sel = data.mode === pm.id;
          return (
            <TouchableOpacity testID={`reg-mode-${pm.id}`} key={pm.id} onPress={() => update({ mode: pm.id })}
              style={[st.typeRow, { backgroundColor: sel ? `${pm.color}10` : theme.surface2, borderColor: sel ? pm.color : theme.border, flexDirection: AR ? 'row-reverse' : 'row' }]}>
              <IBg name="nursing" size={18} color={pm.color} bg={`${pm.color}20`} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: FS.md, fontWeight: sel ? FW.bold : FW.reg, color: sel ? pm.color : theme.text, textAlign: AR ? 'right' : 'left' }}>{AR ? pm.ar : pm.en}</Text>
                <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left', marginTop: 4 }}>
                  {pm.id === 'individual' ? (tt('nurreg.d0d868f6')) : (tt('nurreg.7e98d818'))}
                </Text>
              </View>
              {sel && <I name="check" size={18} color={pm.color} />}
            </TouchableOpacity>
          );
        })}
        {errs.mode && <Text style={{ fontSize: FS.xs, color: theme.danger, marginTop: SP.xs }}>{errs.mode}</Text>}
      </View>

      <NInput testID="reg-field-name-ar" innerRef={nameArRef} label={tt('nurreg.7529830f')} placeholder={(data.mode === 'company' ? tt('nne.e3323634') : tt('nne.d1dcb32c'))} value={data.nameAr} onChange={v => update({ nameAr: v })} required error={errs.name} caps="words" returnKey="next" onSubmit={() => nameEnRef.current?.focus()} />
      <NInput testID="reg-field-name-en" innerRef={nameEnRef} label={tt('nurreg.13027225')} placeholder={tt('phx.b854c30f')} value={data.nameEn} onChange={v => update({ nameEn: v })} caps="words" returnKey="next" onSubmit={() => mgrNameRef.current?.focus()} />
      
      {data.mode === 'individual' && (
        <View style={{ marginBottom: SP.lg }}>
          <Text style={[st.label, { color: theme.text, textAlign: AR ? 'right' : 'left' }]}>{tt('nurreg.8640b000')}</Text>
          <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md }}>
            {[
              { id: 'male', ar: 'ذكر', en: 'Male', icon: 'male' },
              { id: 'female', ar: 'أنثى', en: 'Female', icon: 'female' }
            ].map(g => {
              const sel = data.gender === g.id;
              return (
                <TouchableOpacity testID={`reg-gender-${g.id}`} key={g.id} onPress={() => update({ gender: g.id })} style={{ flex: 1, flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: SP.md, borderRadius: R.md, borderWidth: 1, borderColor: sel ? theme.primary : theme.border, backgroundColor: sel ? `${theme.primary}10` : theme.surface }}>
                  <Text style={{ fontSize: FS.md, fontWeight: sel ? FW.bold : FW.reg, color: sel ? theme.primary : theme.text }}>{AR ? g.ar : g.en}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}

      <NDivider label={tt('nurreg.ff847194')} style={{ marginVertical: SP.lg }} />
      <NInput testID="reg-field-manager-name" innerRef={mgrNameRef} label={tt('nurreg.1a0a403e')} value={data.managerName} onChange={v => update({ managerName: v })} required error={errs.mgr} caps="words" returnKey="next" onSubmit={() => emailRef.current?.focus()} />
      <NInput testID="reg-field-manager-email" innerRef={emailRef} label={tt('nurreg.8605844e')} placeholder="nurse@email.com" value={data.managerEmail} onChange={v => update({ managerEmail: v.toLowerCase() })} required error={errs.email} kbType="email-address" returnKey="next" onSubmit={() => phoneRef.current?.focus()} />
      <NPhoneInput testID="reg-field-manager-phone" innerRef={phoneRef} label={tt('nurreg.098e976b')} value={data.managerPhone} onChange={v => update({ managerPhone: v })} required error={errs.phone} />
      <NInput testID="reg-field-password" innerRef={passwordRef} label={tt('nurreg.password')} placeholder="••••••••" value={data.password} onChange={v => update({ password: v })} secure required error={errs.pass} returnKey="next" onSubmit={() => confirmPassRef.current?.focus()} />
      <NPassStrength password={data.password} />
      <NInput testID="reg-field-confirm-pass" innerRef={confirmPassRef} label={tt('nurreg.confirmPassword')} placeholder="••••••••" value={data.confirmPass} onChange={v => update({ confirmPass: v })} secure required error={errs.conf} returnKey="done" onSubmit={handleNext} />
      
      <Text style={{ fontSize: 13, fontWeight: '700', color: theme.text, marginTop: 12, marginBottom: 6, textAlign: AR ? 'right' : 'left' }}>{tt('nurreg.93dfda41')}</Text>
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

// ── STEP 2: KYC ─────────────────────────────────────────────────
function NS2({ data, update, submitRef, uploads }: StepProps<NurseRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const { show } = useToast(); const AR = lang === 'ar';
  const isIndiv = data.mode === 'individual';
  const [errs, setErrs] = useState<Record<string, string>>({});

  const validate = () => {
    const e: Record<string, string> = {};
    if (isIndiv && !data.scfhsNumber.trim()) e.scfhs = tt('nurreg.c67a5627');
    if (!isIndiv && !Validate.cr(data.crNumber)) e.cr = tt('nurreg.52d01160');
    const expiryErr = licenseExpiryError(data.scfhsExpiry, AR, tt); if (expiryErr) e.expiry = expiryErr;
    if (!Validate.iban(data.iban)) e.iban = tt('nurreg.20b4266b');
    const vatErr = vatDeclarationError(data.vatStatus, data.vatNumber);
    if (vatErr === 'status') e.vatStatus = tt('wizard.vatStatusRequired');
    if (vatErr === 'number') e.vatNumber = tt('wizard.vatNumberInvalid');
    setErrs(e); return Object.keys(e).length === 0;
  };

  const pick = useDocumentPicker<NurseRegData>(update);

  const [loading, setLoading] = useState(false);
  const handleNext = async (): Promise<boolean> => {
    if (!validate()) return false;
    const missing = firstMissingDoc(data, isIndiv ? INDIVIDUAL_DOCS : COMPANY_DOCS);
    if (missing) { show(AR ? `أرفق ${missing.ar}` : `Attach the ${missing.en}`, 'error'); return false; }
    setLoading(true);
    try {
      const urls: string[] = [];
      const urlsTyped: Array<{ doc_type: string; storage_id: string }> = [];
      if (isIndiv) {
        const scfhs = await uploads.file(data.scfhsUri, 'scfhs'); urls.push(scfhs); if (scfhs) urlsTyped.push({ doc_type: 'medical_license', storage_id: scfhs });
        const photo = await uploads.file(data.photoUri, 'photo'); urls.push(photo); if (photo) urlsTyped.push({ doc_type: 'profile_photo', storage_id: photo });
      } else {
        const cr = await uploads.file(data.crUri, 'cr'); urls.push(cr); if (cr) urlsTyped.push({ doc_type: 'commercial_registration', storage_id: cr });
        const moh = await uploads.file(data.mohUri, 'moh'); urls.push(moh); if (moh) urlsTyped.push({ doc_type: 'facility_license', storage_id: moh });
      }

      await ProviderApi.step2({
        license_number: isIndiv ? data.scfhsNumber : data.crNumber,
        license_documents: urls.filter(Boolean),
        // U-32: typed alongside — submit() turns each entry into a provider_documents KYC row.
        license_documents_typed: urlsTyped,
        national_id: isIndiv ? data.nationalId : undefined,
        scfhs_license_number: isIndiv ? data.scfhsNumber : undefined,
        cr_number: !isIndiv ? data.crNumber : undefined,
        moh_license_number: !isIndiv ? data.mohLicense : undefined,
        gender: data.gender || undefined,
        languages: data.languages,
        ...vatStep2Fields(data.vatStatus, data.vatNumber),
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

      <NCard style={{ backgroundColor: theme.infoBg, marginBottom: SP.xl }}>
        <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'flex-start', gap: SP.md }}>
          <I name="lock" size={16} color={theme.info} />
          <Text style={{ flex: 1, fontSize: FS.sm, color: theme.info, lineHeight: 20, textAlign: AR ? 'right' : 'left' }}>
            {isIndiv ? (tt('nurreg.9277ccf6'))
              : (tt('nurreg.0c2e2193'))}
          </Text>
        </View>
      </NCard>

      {isIndiv ? (
        <>
          <NInput testID="reg-field-scfhs-number" label={tt('nurreg.b2be4a99')} placeholder="123456" value={data.scfhsNumber} onChange={v => update({ scfhsNumber: v.replace(/\D/g, '') })} required error={errs.scfhs} kbType="numeric" maxLen={8} />
          <NInput testID="reg-field-national-id" label={tt('nurreg.165b2b1d')} placeholder={tt('phx.cbc7b8cf')} value={data.nationalId} onChange={v => update({ nationalId: v.replace(/\D/g, '') })} kbType="numeric" maxLen={10} />
        </>
      ) : (
        <>
          <NInput testID="reg-field-cr-number" label={tt('nurreg.09540875')} placeholder="1234567890" value={data.crNumber} onChange={v => update({ crNumber: v.replace(/\D/g, '') })} required error={errs.cr} kbType="numeric" maxLen={10} />
          <NInput testID="reg-field-moh-license" label={tt('nurreg.d4a0f043')} placeholder={tt('phx.c0ed7415')} value={data.mohLicense} onChange={v => update({ mohLicense: v })} required />
        </>
      )}

      <LicenseExpiryField testID="reg-field-scfhs-expiry" value={data.scfhsExpiry} onChange={v => update({ scfhsExpiry: v })} error={errs.expiry} />

      <NInput testID="reg-field-iban" label={tt('nurreg.730b8353')} placeholder={tt('phx.8b707323')} value={data.iban} onChange={v => update({ iban: v.toUpperCase().replace(/\s/g, '') })} required error={errs.iban} maxLen={24} />

      <VatDeclarationField status={data.vatStatus} number={data.vatNumber}
        onStatus={v => update({ vatStatus: v })} onNumber={v => update({ vatNumber: v })}
        statusError={errs.vatStatus} numberError={errs.vatNumber} />

      <Text style={[st.secTitle, { color: theme.text, textAlign: AR ? 'right' : 'left', marginTop: SP.md }]}>{tt('nurreg.523c377d')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.md, marginBottom: SP.xl }}>
        {isIndiv ? (
          <>
            <DocCard testID="reg-doc-scfhs-uri" label={tt('qqbr.d1f5270a')} done={!!data.scfhsUri} onPress={() => pick('scfhsUri')} />
            <DocCard testID="reg-doc-photo-uri" label={tt('qqbr.c721299d')} done={!!data.photoUri} onPress={() => pick('photoUri')} />
          </>
        ) : (
          <>
            <DocCard testID="reg-doc-cr-uri" label={tt('qqbr.e6133586')} done={!!data.crUri} onPress={() => pick('crUri')} />
            <DocCard testID="reg-doc-moh-uri" label={tt('qqbr.bade04d5')} done={!!data.mohUri} onPress={() => pick('mohUri')} />
          </>
        )}
      </View>
    </View>
  );
}

// ── STEP 3: SERVICES SETUP ──────────────────────────────────────
function NS3({ data, update, submitRef }: StepProps<NurseRegData>) {
 const nursingCatalog = useServicesCatalog('nursing');
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';

  const [showPriceErr, setShowPriceErr] = useState(false);
  const toggle = (id: string) => {
    const svcs = data.enabledServices.includes(id) ? data.enabledServices.filter(s => s !== id) : [...data.enabledServices, id];
    update({ enabledServices: svcs });
  };

  const validate = () => {
    if (data.enabledServices.length === 0) { Alert.alert(tt('nurreg.f1618263'), tt('nurreg.4ac7faff')); return false; }
    if (data.enabledServices.some((id: string) => parsePrice(data.servicePrices?.[id] ?? '') === null)) { setShowPriceErr(true); return false; }
    return true;
  };

    const handleNext = () => {
    if (!validate()) return false;
    return true;
  };
  useStepSaver(submitRef, handleNext);

return (
    <View>

      <NCard style={{ backgroundColor: withAlpha(tokens.pink, 0.10), marginBottom: SP.xl }}>
        <Text style={{ fontSize: FS.sm, color: tokens.pink, lineHeight: 20, textAlign: AR ? 'right' : 'left' }}>
          {tt('nurreg.f8682e4c')}
        </Text>
      </NCard>

      <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginBottom: SP.lg }}>
        <View style={{ flex: 1 }}><NBtn testID="reg-select-all" label={tt('nurreg.ac65a989')} variant="outline" size="sm" onPress={() => update({ enabledServices: nursingCatalog.map(s => s.id) })} /></View>
        <View style={{ flex: 1 }}><NBtn testID="reg-select-none" label={tt('nurreg.d26b38ef')} variant="secondary" size="sm" onPress={() => update({ enabledServices: [] })} /></View>
      </View>

      <NCard style={{ backgroundColor: theme.successBg, marginBottom: SP.lg }}>
        <Text style={{ fontSize: FS.sm, color: theme.success, textAlign: AR ? 'right' : 'left' }}>
          {tt('tpu.42aec349', { p1: String(data.enabledServices.length), p2: String(nursingCatalog.length) })}
        </Text>
      </NCard>

      {nursingCatalog.map(svc => {
        const active = data.enabledServices.includes(svc.id);
        return (
          <View key={svc.id}>
          <TouchableOpacity testID={`reg-service-${svc.id}`} onPress={() => toggle(svc.id)}
            style={[st.svcRow, { backgroundColor: active ? withAlpha(tokens.pink, 0.08) : theme.surface2, borderColor: active ? tokens.pink : theme.border, flexDirection: AR ? 'row-reverse' : 'row' }]}>
            <View style={{ width: 22, height: 22, borderRadius: R.sm, borderWidth: 2, borderColor: active ? tokens.pink : theme.border, backgroundColor: active ? tokens.pink : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              {active && <I name="check" size={10} color={theme.textInv} />}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: FS.md, color: active ? tokens.pink : theme.text, fontWeight: active ? FW.bold : FW.reg, textAlign: AR ? 'right' : 'left' }}>{AR ? svc.ar : svc.en}</Text>
            </View>
          </TouchableOpacity>
          {active && (
            <NPriceInput testID={`reg-service-price-${svc.id}`} label={tt('nreg.priceForService', { service: AR ? svc.ar : svc.en })} value={data.servicePrices?.[svc.id] ?? ''}
              onChange={(v) => update({ servicePrices: { ...data.servicePrices, [svc.id]: v } })} required
              error={showPriceErr && parsePrice(data.servicePrices?.[svc.id] ?? '') === null ? (tt('nurreg.b0595d27')) : undefined} />
          )}
          </View>
        );
      })}
      <View style={{ height: SP.xl }} />
    </View>
  );
}

// ── STEP 4: PRICING MODEL ───────────────────────────────────────
function NS4({ data, update, submitRef }: StepProps<NurseRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';
    const handleNext = () => {
    return true;
  };
  useStepSaver(submitRef, handleNext);

return (
    <View>

      {PRICING_MODELS.map(pm => {
        const isActive = data.pricingModels.includes(pm.id);
        const togglePricing = () => {
          if (isActive) {
             update({ pricingModels: data.pricingModels.filter((id: string) => id !== pm.id) });
          } else {
             update({ pricingModels: [...data.pricingModels, pm.id] });
          }
        };
        return (
        <NCard key={pm.id} style={{ marginBottom: SP.lg }}>
          <TouchableOpacity testID={`reg-pricing-model-${pm.id}`} onPress={togglePricing} style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md, marginBottom: isActive ? SP.lg : 0 }}>
            <NCheckbox value={isActive} onChange={togglePricing} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: FS.md, fontWeight: isActive ? FW.bold : FW.reg, color: isActive ? tokens.pink : theme.text, textAlign: AR ? 'right' : 'left' }}>{AR ? pm.ar : pm.en}</Text>
              <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>{AR ? pm.hint_ar : pm.hint_en}</Text>
            </View>
          </TouchableOpacity>
          {isActive && (
            <NPriceInput testID={`reg-price-${pm.id}`} label={tt('nreg.modelPrice', { model: AR ? pm.ar : pm.en })}
              value={pm.id === 'per_visit' ? data.priceVisit : pm.id === 'per_hour' ? data.priceHour : pm.id === 'per_day' ? data.priceDay : data.priceMonth}
              onChange={v => update(pm.id === 'per_visit' ? { priceVisit: v } : pm.id === 'per_hour' ? { priceHour: v } : pm.id === 'per_day' ? { priceDay: v } : { priceMonth: v })} required />
          )}
        </NCard>
      )})}

      <NCard style={{ backgroundColor: theme.infoBg, marginBottom: SP.xl }}>
        <Text style={{ fontSize: FS.sm, color: theme.info, lineHeight: 20, textAlign: AR ? 'right' : 'left' }}>
          {tt('nurreg.dca5a95e')}
        </Text>
      </NCard>
    </View>
  );
}

// ── STEP 5: COVERAGE ────────────────────────────────────────────
function NS5({ data, update, submitRef }: StepProps<NurseRegData>) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const { show } = useToast(); const AR = lang === 'ar';
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [showLocModal, setShowLocModal] = useState(false);
  
  const validate = () => {
    const e: Record<string, string> = {};
    if (!data.city) e.city = tt('nurreg.99ecd66a');
    if (!data.address.trim()) e.addr = tt('nurreg.b4bde92d');
    setErrs(e); return Object.keys(e).length === 0;
  };

    const [loading, setLoading] = useState(false);
  const handleNext = () => {
    if (!validate()) return false;
    return true;
  };
  useStepSaver(submitRef, handleNext);

  return (
    <View>

      <View style={{ marginBottom: SP.lg }}>
        <Text style={[st.label, { color: theme.text, textAlign: AR ? 'right' : 'left' }]}>
          {tt('nurreg.5a85d253')}<Text style={{ color: theme.danger }}> *</Text>
        </Text>
        <GeoPicker value={{ region: (data as any).region, city: data.city, district: (data as any).district }} onChange={v=>update({ region: v.region, city: v.city, district: v.district } as any)} locale={lang} />
        {errs.city && <Text style={{ fontSize: FS.xs, color: theme.danger, marginTop: SP.xs }}>{errs.city}</Text>}
      </View>
      <NInput testID="reg-field-address" label={tt('nurreg.6b24fe4e')} value={data.address} onChange={v => update({ address: v })} required error={errs.addr} multi lines={2} />

      <NCard style={{ marginBottom: SP.xl }}>
        <Text style={[st.label, { color: theme.text, textAlign: AR ? 'right' : 'left' }]}>{tt('nurreg.a8b9a922')}</Text>
        
        {/* +/- controls & manual text input */}
        <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md, marginBottom: SP.md }}>
          <TouchableOpacity testID="reg-radius-dec" 
            onPress={() => update({ coverageRadius: Math.max(1, data.coverageRadius - 1) })}
            style={{ width: 44, height: 44, borderRadius: R.md, backgroundColor: theme.surface3, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border }}
          >
            <Text style={{ fontSize: 20, fontWeight: 'bold', color: theme.text }}>-</Text>
          </TouchableOpacity>
          <TextInput testID="reg-field-coverage-radius"
            value={String(data.coverageRadius)}
            onChangeText={v => {
              const num = parseInt(v.replace(/\D/g, '')) || 0;
              update({ coverageRadius: Math.min(100, Math.max(1, num)) });
            }}
            keyboardType="numeric"
            style={{ flex: 1, height: 44, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.inputBg, borderRadius: R.md, color: theme.text, textAlign: 'center', fontSize: FS.md, fontWeight: 'bold' }}
          />
          <TouchableOpacity testID="reg-radius-inc" 
            onPress={() => update({ coverageRadius: Math.min(100, data.coverageRadius + 1) })}
            style={{ width: 44, height: 44, borderRadius: R.md, backgroundColor: theme.surface3, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border }}
          >
            <Text style={{ fontSize: 20, fontWeight: 'bold', color: theme.text }}>+</Text>
          </TouchableOpacity>
          <Text style={{ color: theme.textSub, fontSize: FS.md }}>{tt('nurreg.17e9ee72')}</Text>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.sm }}>
          {[5, 10, 15, 20, 30, 50].map(r => (
            <TouchableOpacity testID={`reg-radius-${r}`} key={r} onPress={() => update({ coverageRadius: r })} style={[st.chip, { backgroundColor: data.coverageRadius === r ? tokens.pink : theme.surface2, borderColor: data.coverageRadius === r ? tokens.pink : theme.border }]}>
              <Text style={{ color: data.coverageRadius === r ? theme.textInv : theme.text, fontWeight: FW.semi }}>{r} {tt('qqbr.43b7eb43')}</Text>
            </TouchableOpacity>
          ))}
        </View>

                <Text style={[st.label, { color: theme.text, textAlign: AR ? 'right' : 'left', marginBottom: SP.sm, marginTop: SP.xl }]}>{tt('nurreg.a99bde52')}</Text>
        <TouchableOpacity testID="reg-location-open" onPress={() => setShowLocModal(true)} style={{ borderColor:theme.border, backgroundColor:theme.surface2, borderWidth: 1, borderRadius: R.md, padding: SP.xl, alignItems: 'center', justifyContent: 'center', marginBottom: SP.md }}>
          {data.location.lat ? (
            <View style={{ alignItems: 'center' }}>
              <I name="location" size={32} color={theme.success} />
              <Text style={{ color:theme.success, marginTop:SP.xs, fontWeight: FW.bold }}>{tt('nurreg.e6c44175')}</Text>
              <Text style={{ color:theme.textSub, fontSize:FS.xs, marginTop: 4 }}>{data.location.lat.toFixed(4)}, {data.location.lng.toFixed(4)}</Text>
            </View>
          ) : (
            <View style={{ alignItems: 'center' }}>
              <I name="location" size={32} color={theme.textSub} />
              <Text style={{ color:theme.textSub, marginTop:SP.xs }}>{tt('nurreg.6efa450d')}</Text>
            </View>
          )}
        </TouchableOpacity>
        <LocationPickerModal visible={showLocModal} onClose={() => setShowLocModal(false)} onSelectLocation={(l) => update({ location: l })} initialLocation={data.location.lat ? data.location : undefined} />
      </NCard>
    </View>
  );
}

// ── STEP 6: SCHEDULE & INSURANCE ────────────────────────────────────────────
function NS6({ data, update, submitRef }: StepProps<NurseRegData>) {
 const insuranceCatalog = useInsuranceCatalog();
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const [showVacationCal, setShowVacationCal] = useState(false);

  const toggleDay = (k: string) => {
    const d = data.workDays.includes(k) ? data.workDays.filter(x => x !== k) : [...data.workDays, k];
    update({ workDays: d });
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
        const nextPlans = item.plans.includes(plan) ? item.plans.filter(p => p !== plan) : [...item.plans, plan];
        return { ...item, plans: nextPlans };
      }
      return item;
    });
    update({ acceptedInsurance: updated });
  };

    const handleNext = () => {
    return true;
  };
  useStepSaver(submitRef, handleNext);

return (
    <View>

      <NCard style={{ marginBottom: SP.xl }}>
        <NToggle testID="reg-toggle-is24_7" label={tt('nurreg.3d63ea3f')} sub={tt('nurreg.2dc91b49')} value={data.is24_7} onChange={v => update({ is24_7: v, workDays: v ? ['SUN','MON','TUE','WED','THU','FRI','SAT'] : data.workDays })} />
      </NCard>

      {!data.is24_7 && (
        <>
          <Text style={[st.label, { color: theme.text, textAlign: AR ? 'right' : 'left' }]}>{tt('nurreg.e08c2505')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.sm, marginBottom: SP.xl }}>
            {WORK_DAYS.map(d => {
              const a = data.workDays.includes(d.k);
              return (
                <TouchableOpacity testID={`reg-day-${d.k}`} key={d.k} onPress={() => toggleDay(d.k)} style={[st.chip, { backgroundColor: a ? tokens.pink : theme.surface2, borderColor: a ? tokens.pink : theme.border }]}>
                  <Text style={{ color: a ? theme.textInv : theme.text, fontSize: FS.sm, fontWeight: FW.semi }}>{AR ? d.ar : d.k}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
                    <NCard style={{ marginBottom:SP.xl }}>
            <Text style={[st.label, { color:theme.text, textAlign:AR?'right':'left', marginBottom:SP.lg }]}>{tt('nurreg.d3eafaff')}</Text>
            
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginBottom: SP.md }}>
              {['morning', 'evening', 'both'].map((type) => (
                <TouchableOpacity testID={`reg-shift-${type}`}
                  key={type}
                  onPress={() => update({ shiftType: type as any })}
                  style={{ flex: 1, padding: SP.sm, borderRadius: R.md, borderWidth: 1.5, borderColor: data.shiftType === type ? tokens.pink : theme.border, backgroundColor: data.shiftType === type ? withAlpha(tokens.pink, 0.11) : theme.surface2, alignItems: 'center' }}>
                  <Text style={{ color: data.shiftType === type ? tokens.pink : theme.textSub, fontWeight: FW.bold, fontSize: FS.sm }}>
                    {(type === 'morning' ? tt('nne.b31948df') : type === 'evening' ? tt('nne.b3fff297') : tt('nne.6411a195'))}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {(data.shiftType === 'morning' || data.shiftType === 'both') && (
              <View style={{ marginBottom: SP.md }}>
                <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.text, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>{tt('nurreg.cb086206')}</Text>
                <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md }}>
                  <View style={{ flex: 1 }}><NInput testID="reg-field-open-time" label={tt('nurreg.ecdb7711')} value={data.openTime} onChange={v=>update({openTime:v})} placeholder="07:00" /></View>
                  <View style={{ flex: 1 }}><NInput testID="reg-field-close-time" label={tt('nurreg.32c46ecf')} value={data.closeTime} onChange={v=>update({closeTime:v})} placeholder="15:00" /></View>
                </View>
              </View>
            )}

            {(data.shiftType === 'evening' || data.shiftType === 'both') && (
              <View>
                <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: theme.text, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>{tt('nurreg.13027adb')}</Text>
                <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md }}>
                  <View style={{ flex: 1 }}><NInput testID="reg-field-evening-open-time" label={tt('nurreg.ecdb7711')} value={data.eveningOpenTime} onChange={v=>update({eveningOpenTime:v})} placeholder="15:00" /></View>
                  <View style={{ flex: 1 }}><NInput testID="reg-field-evening-close-time" label={tt('nurreg.32c46ecf')} value={data.eveningCloseTime} onChange={v=>update({eveningCloseTime:v})} placeholder="23:00" /></View>
                </View>
              </View>
            )}
          </NCard>
        </>
      )}

      {/* Planned Vacation Date calendar selection */}
      <TouchableOpacity testID="reg-field-vacation-date" onPress={() => setShowVacationCal(true)}>
        <NInput label={tt('nurreg.2b7c44f3')} placeholder={tt('nurreg.258cdb96')} value={data.vacationDate} editable={false} onChange={() => {}} icon="calendar" />
      </TouchableOpacity>

      <NDatePickerSheet
        visible={showVacationCal}
        value={data.vacationDate}
        onChange={(v: string) => update({ vacationDate: v })}
        onClose={() => setShowVacationCal(false)}
        title={tt('nurreg.9f7cb31d')}
      />

      <View style={{ height: SP.sm }} />

      {/* Insurance settings for nursing */}
      <NCard style={{ marginBottom: SP.xl }}>
        <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: SP.md }}>
          <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text }}>{tt('nurreg.e52fa8bf')}</Text>
          <Switch testID="reg-toggle-cash-only" value={data.cashOnly} onValueChange={v => update({ cashOnly: v, acceptedInsurance: v ? [] : data.acceptedInsurance })} />
        </View>

        {!data.cashOnly && (
          <View style={{ marginTop: SP.md }}>
            <Text style={{ fontSize: FS.sm, color: theme.textSub, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>{tt('nurreg.46f3d780')}</Text>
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
                      <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: SP.xs, textAlign: AR ? 'right' : 'left' }}>{tt('nurreg.dad70236')}</Text>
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

// ─── Styles ─────────────────────────────────────────────────────
const st = StyleSheet.create({
  label: { fontSize: FS.sm, fontWeight: FW.semi, marginBottom: SP.xs },
  secTitle: { fontSize: FS.md, fontWeight: FW.bold, marginBottom: SP.md },
  typeRow: { borderRadius: R.lg, borderWidth: 1.5, padding: SP.lg, gap: SP.md, alignItems: 'center', marginBottom: SP.sm },
  chip: { paddingHorizontal: SP.lg, paddingVertical: SP.sm, borderRadius: R.full, borderWidth: 1.5, marginBottom: 4 },
  svcRow: { borderRadius: R.lg, borderWidth: 1.5, padding: SP.lg, gap: SP.md, alignItems: 'center', marginBottom: SP.sm },
});
