/**
 * NABDAH PLUS — Design System & All Constants
 * Expo SDK 53 / React Native 0.76
 */
import { Platform, StyleSheet } from 'react-native';
import { light, dark } from './theme.generated';


// ─── Brand Colors ─────────────────────────────────────────────────────────────
// Serious clinical identity (owner-approved provider design v2, 2026-12-11):
// white/grey surfaces, frozen coral used sparingly, no cartoon/pastel scale.
// Every value below is a frozen design token; keys are unchanged for callers.
export const C = {
 green50: '#DDF4EC', green100: '#DDF4EC', green200: '#DDF4EC',
 green500: '#1F7A5C', green600: '#1F7A5C', green700: '#1F7A5C',
 green800: '#1F7A5C', greenNeon:'#3FBF9A',
 blue500: '#3A56D4', blueLight:'#E3E9FF',
 orange500: '#8A5A00', orangeLight:'#FFF4D6',
 red500: '#B81E2B', redLight: '#FFE3E5',
 yellow500: '#8A5A00', yellowLight:'#FFF4D6',
 purple500: '#3A56D4', purpleLight:'#E7ECFF',
 teal500: '#1F7A5C', tealLight: '#DDF4EC',
 pink500: '#D42A38', pinkLight: '#FFE3E5',
 white: '#FFFFFF', black: '#0B1B2B',
 g50: '#F5F5F7', g100: '#F5F5F7', g150: '#E8E8ED', g200: '#E5E5EA',
 g300: '#E5E5EA', g400: '#6E6E73', g500: '#6E6E73', g600: '#5B6470',
 g700: '#0B1B2B', g800: '#0B1B2B', g900: '#0B1B2B',
 d900: '#0B1B2B', d800: '#0E1F31', d750: '#12263A', d700: '#12263A',
 d650: '#1A3148', d600: '#1A3148', d500: '#1A3148', dBdr: '#E5E5EA',
} as const;

// ─── Themes ───────────────────────────────────────────────────────────────────
// Light wears the same generated frozen palette as dark. It used to be a
// hand-written teal/iOS theme (primary #00BFA5) that no token check read, so
// every provider screen in light mode wore a replaced brand. Only the modal
// overlay alpha and the status-bar style are set here: the generated overlay
// is a 6% tint (a surface wash, not a scrim) and its statusBar is a colour.
export const LIGHT = {
 ...light,
 overlay: 'rgba(11,27,43,0.45)',
 statusBar: 'dark-content' as const,
} as const;

// Same scrim/status-bar correction as LIGHT (generated dark overlay is an 8% wash).
export const DARK = { ...dark, overlay: 'rgba(11,27,43,0.55)', statusBar: 'light-content' as const } as unknown as typeof LIGHT;

export type Theme = {
 bg: string; surface: string; surface2: string; surface3: string;
 card: string; inputBg: string;
 border: string; borderFocus: string; borderErr: string;
 text: string; textSub: string; textHint: string; textInv: string; textOff: string;
 primary: string; primaryDark: string; primaryLight: string;
 secondary: string; secondaryDark: string; secondaryLight: string;
 success: string; successBg: string;
 warn: string; warnBg: string;
 danger: string; dangerBg: string;
 info: string; infoBg: string;
 navBg: string; navActive: string; navOff: string;
 overlay: string;
 shadow: string; shadowMd: string;
 statusBar: 'dark-content' | 'light-content';
};
export type ThemeMode = 'light' | 'dark' | 'system';
export const getTheme = (m: ThemeMode): Theme => m === 'dark' ? (DARK as any) : (LIGHT as any);

// ─── Spacing / Radius / Font ──────────────────────────────────────────────────
export const SP = { xs:4, sm:8, md:12, lg:16, xl:20, xxl:24, xxxl:32, huge:48 } as const;
// Moderate clinical corners (approved v2: 9-12px cards/buttons, sheets 20).
export const R = { xs:4, sm:6, md:10, lg:12, xl:12, xxl:16, xxxl:20, full:9999 } as const;
export const FS = { xs:11, sm:13, md:15, base:16, lg:18, xl:20, '2xl':24, '3xl':28, '4xl':32, '5xl':40 } as const;
export const FW = { reg:'400' as const, med:'500' as const, semi:'600' as const, bold:'700' as const, xbold:'800' as const };

// Flat clinical surfaces: hairline borders carry separation, shadows stay faint.
export const SH_SM = Platform.select({ ios:{shadowColor:'#0B1B2B',shadowOffset:{width:0,height:1},shadowOpacity:0.04,shadowRadius:3}, android:{elevation:1} });
export const SH_MD = Platform.select({ ios:{shadowColor:'#0B1B2B',shadowOffset:{width:0,height:2},shadowOpacity:0.05,shadowRadius:6}, android:{elevation:2} });
export const SH_LG = Platform.select({ ios:{shadowColor:'#0B1B2B',shadowOffset:{width:0,height:4},shadowOpacity:0.08,shadowRadius:12}, android:{elevation:4} });

// ─── Provider Types ───────────────────────────────────────────────────────────
export const PROVIDER_TYPES = [
 { key:'doctor', icon:'doctor', color:'#D42A38', light:'#FFE3E5', arName:'طبيب مستقل', enName:'Independent Doctor', arDesc:'استشارات أونلاين، عيادة، زيارات منزلية', enDesc:'Online consults, clinic, home visits' },
 { key:'facility', icon:'facility', color:'#D42A38', light:'#FFE3E5', arName:'منشأة طبية', enName:'Medical Facility', arDesc:'مستشفى، مستوصف، مركز طبي', enDesc:'Hospital, clinic, medical center' },
 { key:'pharmacy', icon:'pharmacy', color:'#D42A38', light:'#FFE3E5', arName:'صيدلية', enName:'Pharmacy', arDesc:'صرف أدوية، توصيل، وصفات طبية', enDesc:'Medications, delivery, prescriptions' },
 { key:'lab', icon:'lab', color:'#D42A38', light:'#FFE3E5', arName:'معمل تحاليل', enName:'Laboratory', arDesc:'تحاليل طبية، نتائج، سحب عينات', enDesc:'Lab tests, results, home collection' },
 { key:'radiology', icon:'radiology', color:'#D42A38', light:'#FFE3E5', arName:'مركز أشعة', enName:'Radiology Center', arDesc:'أشعة سينية، رنين، مقطعية', enDesc:'X-Ray, MRI, CT Scan, Ultrasound' },
 { key:'nursing', icon:'nursing', color:'#D42A38', light:'#FFE3E5', arName:'تمريض منزلي', enName:'Home Nursing', arDesc:'رعاية منزلية، تمريض، إجراءات طبية', enDesc:'Home care, nursing, procedures' },
] as const;
export type ProviderKey = typeof PROVIDER_TYPES[number]['key'];

// ─── Insurance Companies ──────────────────────────────────────────────────────
// ─── Spoken Languages (provider onboarding — all types) ─────────────────────
export const LANGS = [
 { id:'ar', ar:'العربية', en:'Arabic' },
 { id:'en', ar:'الإنجليزية', en:'English' },
 { id:'ur', ar:'الأردية', en:'Urdu' },
 { id:'hi', ar:'الهندية', en:'Hindi' },
 { id:'tl', ar:'الفلبينية', en:'Filipino' },
 { id:'bn', ar:'البنغالية', en:'Bengali' },
 { id:'fa', ar:'الفارسية', en:'Persian' },
 { id:'tr', ar:'التركية', en:'Turkish' },
] as const;


// ─── Medical Specialties ──────────────────────────────────────────────────────

// ─── Academic Degrees ─────────────────────────────────────────────────────────
export const DEGREES = [
 { id:'general_practitioner', ar:'طبيب ممارس عام', en:'General Practitioner', lvl:1 },
 { id:'specialist', ar:'أخصائي', en:'Specialist', lvl:2 },
 { id:'senior_specialist', ar:'أخصائي أول', en:'Senior Specialist', lvl:3 },
 { id:'consultant', ar:'استشاري', en:'Consultant', lvl:4 },
 { id:'professor', ar:'أستاذ دكتور', en:'Professor', lvl:5 },
] as const;

// ─── Lab Tests ────────────────────────────────────────────────────────────────

// ─── Radiology Scans ──────────────────────────────────────────────────────────
export const RAD_SCANS = [
 { id:'xray', ar:'أشعة سينية X-Ray', en:'X-Ray', prep:false, hours:0.5 },
 { id:'us', ar:'موجات فوق صوتية Ultrasound', en:'Ultrasound', prep:true, hours:1, noteAr:'اشرب الماء ولا تتبول قبل الفحص' },
 { id:'mri', ar:'رنين مغناطيسي MRI', en:'MRI Scan', prep:true, hours:24, noteAr:'أزل جميع المعادن، صيام 4 ساعات' },
 { id:'ct', ar:'أشعة مقطعية CT Scan', en:'CT Scan', prep:true, hours:4, noteAr:'صيام 4 ساعات، تنبيه حساسية الصبغة' },
 { id:'echo', ar:'إيكو قلب Echocardiography', en:'Echocardiography', prep:false, hours:1 },
 { id:'ecg', ar:'تخطيط قلب ECG / EKG', en:'ECG / EKG', prep:false, hours:0.25},
 { id:'dexa', ar:'كثافة العظام DEXA', en:'DEXA Bone Density', prep:false, hours:1 },
 { id:'mammo', ar:'ماموجرام Mammogram', en:'Mammogram', prep:true, hours:2, noteAr:'لا تستخدمي مزيل التعرق' },
 { id:'doppler', ar:'دوبلر الأوعية Doppler', en:'Doppler Ultrasound', prep:false, hours:1 },
 { id:'pet', ar:'PET Scan', en:'PET Scan', prep:true, hours:4, noteAr:'صيام 6 ساعات' },
 { id:'fluoro', ar:'تنظير فلوري Fluoroscopy', en:'Fluoroscopy', prep:true, hours:2 },
 { id:'angio', ar:'تصوير أوعية Angiography', en:'Angiography', prep:true, hours:4 },
] as const;

// ─── Nursing Services ─────────────────────────────────────────────────────────

// ─── Pharmacy Categories ──────────────────────────────────────────────────────
export const PHARMA_CATS = [
 { id:'rx', ar:'أدوية بوصفة Rx', en:'Prescription Medications', icon:'prescription' },
 { id:'otc', ar:'أدوية بدون وصفة OTC', en:'OTC Medications', icon:'pill' },
 { id:'vitamins', ar:'فيتامينات ومكملات', en:'Vitamins & Supplements', icon:'plus' },
 { id:'skin', ar:'العناية بالبشرة', en:'Skincare', icon:'sun' },
 { id:'hair', ar:'العناية بالشعر', en:'Haircare', icon:'heart' },
 { id:'baby', ar:'رعاية الأطفال والأم', en:'Baby & Mother Care', icon:'baby' },
 { id:'devices', ar:'أجهزة ومستلزمات طبية', en:'Medical Devices', icon:'stethoscope' },
 { id:'dental', ar:'العناية بالأسنان', en:'Dental Care', icon:'tooth' },
 { id:'eye', ar:'العناية بالعيون', en:'Eye Care', icon:'eye' },
 { id:'ortho', ar:'دعامات ومستلزمات عظام', en:'Orthopedic Supplies', icon:'bone' },
 { id:'daily', ar:'مستلزمات يومية وصحية', en:'Daily Health Essentials', icon:'check' },
 { id:'makeup', ar:'مكياج وتجميل', en:'Makeup & Beauty', icon:'star' },
] as const;

// ─── Saudi Cities ─────────────────────────────────────────────────────────────
export const CITIES = [
  { id: 'riyadh', ar: 'الرياض', en: 'Riyadh' },
  { id: 'jeddah', ar: 'جدة', en: 'Jeddah' },
  { id: 'mecca', ar: 'مكة المكرمة', en: 'Mecca' },
  { id: 'medina', ar: 'المدينة المنورة', en: 'Medina' },
  { id: 'dammam', ar: 'الدمام', en: 'Dammam' },
  { id: 'khobar', ar: 'الخبر', en: 'Al Khobar' },
  { id: 'dhahran', ar: 'الظهران', en: 'Dhahran' },
  { id: 'jubail', ar: 'الجبيل', en: 'Jubail' },
  { id: 'buraidah', ar: 'بريدة', en: 'Buraidah' },
  { id: 'unaizah', ar: 'عنيزة', en: 'Unaizah' },
  { id: 'rass', ar: 'الرس', en: 'Ar Rass' },
  { id: 'hail', ar: 'حائل', en: 'Hail' },
  { id: 'tabuk', ar: 'تبوك', en: 'Tabuk' },
  { id: 'taif', ar: 'الطائف', en: 'Taif' },
  { id: 'abha', ar: 'أبها', en: 'Abha' },
  { id: 'khamis_mushait', ar: 'خميس مشيط', en: 'Khamis Mushait' },
  { id: 'jizan', ar: 'جازان', en: 'Jizan' },
  { id: 'najran', ar: 'نجران', en: 'Najran' },
  { id: 'al_ahsa', ar: 'الأحساء', en: 'Al Ahsa' },
  { id: 'qatif', ar: 'القطيف', en: 'Qatif' },
  { id: 'hofuf', ar: 'الهفوف', en: 'Hofuf' },
  { id: 'mubarraz', ar: 'المبرز', en: 'Al Mubarraz' },
  { id: 'hafar_al_batin', ar: 'حفر الباطن', en: 'Hafar Al Batin' },
  { id: 'yanbu', ar: 'ينبع', en: 'Yanbu' },
  { id: 'al_kharj', ar: 'الخرج', en: 'Al Kharj' },
  { id: 'arar', ar: 'عرعر', en: 'Arar' },
  { id: 'sakaka', ar: 'سكاكا', en: 'Sakaka' },
  { id: 'qurayyat', ar: 'القريات', en: 'Qurayyat' },
  { id: 'baha', ar: 'الباحة', en: 'Al Baha' },
  { id: 'bisha', ar: 'بيشة', en: 'Bisha' },
  { id: 'al_qnfudah', ar: 'القنفذة', en: 'Al Qunfudhah' },
  { id: 'rabigh', ar: 'رابغ', en: 'Rabigh' },
  { id: 'al_majmmah', ar: 'المجمعة', en: 'Al Majmaah' },
  { id: 'zulfi', ar: 'الزلفي', en: 'Zulfi' },
  { id: 'dawadmi', ar: 'الدوادمي', en: 'Dawadmi' },
  { id: 'wadi_ad_dawasir', ar: 'وادي الدواسر', en: 'Wadi Ad Dawasir' },
  { id: 'tariq', ar: 'طريف', en: 'Turaif' },
  { id: 'khafji', ar: 'الخفجي', en: 'Khafji' },
  { id: 'turaif', ar: 'طريف', en: 'Turaif' },
  { id: 'tabarjal', ar: 'طبرجل', en: 'Tabarjal' },
  { id: 'al_ula', ar: 'العلا', en: 'Al Ula' },
  { id: 'mlja', ar: 'مليجة', en: 'Mulayjah' },
  { id: 'afif', ar: 'عفيف', en: 'Afif' },
  { id: 'sabya', ar: 'صبيا', en: 'Sabya' },
  { id: 'abu_arish', ar: 'أبو عريش', en: 'Abu Arish' },
  { id: 'samtha', ar: 'صامطة', en: 'Samtah' },
] as const;

// ─── App Limits ────────────────────────────────────────────────────────────────
export const LIMITS = {
 MAX_PHOTOS: 10, MAX_PHOTO_MB: 10, MAX_FILE_MB: 50,
 MAX_CERTS: 20, MAX_SERVICES: 30,
 OTP_RESEND_SEC: 60, OTP_MAX_TRIES: 5,
 SESSION_MIN: 30, LOGIN_MAX_TRIES: 5, LOGIN_LOCK_MIN: 15,
 MIN_WITHDRAW_SAR: 100,
 MIN_PRICE: 10, MAX_PRICE: 99999,
  MIN_PASS: 8, MIN_RADIUS_KM: 1, MAX_RADIUS_KM: 50,
} as const;

// ─── API Config ────────────────────────────────────────────────────────────────
export const API = {
  WS: __DEV__ ? 'wss://ws-dev.nabdahplus.sa' : 'wss://ws.nabdahplus.sa',
  TIMEOUT: 30000,
} as const;

// ─── Translations: src/i18n (six locale files) ───────────
export type { Lang, TKey } from '../i18n';

import Constants from 'expo-constants';
const debuggerHost = Constants.expoConfig?.hostUri;
let localIp = debuggerHost?.split(':')[0];
if (!localIp || localIp === 'localhost') {
  localIp = Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1';
} else if (localIp === '127.0.0.1' && Platform.OS === 'android') {
  localIp = '10.0.2.2';
}
// Default to the production API so the app works out-of-the-box on any device.
// Local backend development: set EXPO_PUBLIC_API_URL in .env (e.g. http://192.168.1.10:8002)
// or leave it empty and rely on LOCAL_DEV_API=1 to use the Metro host IP / emulator loopback.
const envApiUrl = process.env.EXPO_PUBLIC_API_URL || process.env.EXPO_PUBLIC_API_BASE_URL;
export const API_BASE = envApiUrl
  ? (envApiUrl.endsWith('/api/v1') ? envApiUrl : `${envApiUrl.replace(/\/$/, '')}/api/v1`)
  : process.env.EXPO_PUBLIC_LOCAL_DEV === '1'
    ? `http://${localIp}:8002/api/v1`
    : 'https://api.nabd.plus/api/v1';

// The public website (patient-web): a provider's public page is /{locale}/{doctor|pharmacy|facility}/{slug} there.
export const WEB_ORIGIN = (process.env.EXPO_PUBLIC_WEB_URL || 'https://nabd.plus').replace(/\/$/, '');
const PUBLIC_PAGE: Record<string, string> = { doctor: 'doctor', pharmacy: 'pharmacy', hospital: 'facility', clinic: 'facility', facility: 'facility' };
/** The provider's public page on the website, or null when the account type has none or the profile has no slug yet. */
export function publicPageUrl(role: string | undefined, slug: string | null | undefined, lang: string): string | null {
  const kind = role ? PUBLIC_PAGE[role] : undefined;
  if (!kind || !slug) return null;
  return `${WEB_ORIGIN}/${lang === 'ar' ? 'ar' : 'en'}/${kind}/${encodeURIComponent(slug)}`;
}
