import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { SearchIntent, SearchIntentDocument, IntentType, EntityType, ServiceMode } from './schemas/search-intent.schema';
import { QueryAnalytics, QueryAnalyticsDocument } from './schemas/query-analytics.schema';
import { LocationService, ResolvedLocation } from '../location/location.service';
import { normalizeSearchText } from '../seo-search/seo-search.module';
import { currentMarketContext } from '../markets/market-context';
import { CATALOGUE_LAUNCH_MARKET } from '../markets/catalogue/catalogue-market-scope';

export interface ExtractedSearchIntent {
  raw_query: string;
  normalized_query: string;
  locale: string;
  intent_type: IntentType;
  entity_type: EntityType;
  specialty?: string;
  service?: string;
  insurance?: string;
  service_mode?: ServiceMode;
  location?: ResolvedLocation;
  ranking_signal?: 'top_rated' | 'recommended';
  location_signal?: 'near_me';
  canonical_path: string;
  confidence: number;
}

// Multilingual dictionaries for intent extraction
const SPECIALTIES: Array<{ code: string; patterns: string[] }> = [
  { code: 'dermatology', patterns: ['جلدية', 'دكتور جلدية', 'طبيب جلدية', 'dermatology', 'dermatologist', 'skin doctor', 'جلدی امراض', 'त्वचा', 'চর্মরোগ', 'dermatolohiya'] },
  { code: 'cardiology', patterns: ['قلب', 'دكتور قلب', 'امراض قلب', 'cardiology', 'cardiologist', 'heart doctor', 'دل کا ڈاکٹر', 'हृदय रोग', 'হৃদরোগ', 'doktor sa puso'] },
  { code: 'pediatrics', patterns: ['اطفال', 'دكتور اطفال', 'طبيب اطفال', 'pediatrics', 'pediatrician', 'pediatric', 'pediatric doctor', 'child doctor', 'بچوں کے امراض', 'bachon ka doctor', 'bachon ke doctor', 'बाल रोग', 'শিশু রোগ', 'doktor ng bata'] },
  { code: 'gynecology', patterns: ['نساء وتوليد', 'نساء ولادة', 'طبيبة نساء', 'gynecology', 'obstetrics', 'obgyn', 'امراض نسواں', 'प्रसूति रोग', 'স্ত্রীরোগ', 'komadrona'] },
  { code: 'internal_medicine', patterns: ['باطنية', 'دكتور باطنية', 'internal medicine', 'internist', 'اندرونی امراض', 'आंतरिक चिकित्सा', 'মেডিসিন', 'panloob na gamot'] },
  { code: 'orthopedics', patterns: ['عظام', 'دكتور عظام', 'orthopedics', 'orthopedic', 'bone doctor', 'ہڈیوں کے امراض', 'हड्डी रोग', 'অর্থোপেডিক', 'doktor sa buto'] },
  { code: 'ent', patterns: ['انف واذن', 'انف واذن وحنجرة', 'ent', 'ear nose throat', 'ناک کان گلا', 'ईएनटी', 'ইএনটি'] },
  { code: 'dentistry', patterns: ['اسنان', 'دكتور اسنان', 'طب اسنان', 'dental', 'dentist', 'teeth', 'دانتوں کے امراض', 'दंत चिकित्सा', 'দন্তচিকিৎসা', 'dentista'] },
];

const SERVICES: Array<{ code: string; entity: EntityType; mode: ServiceMode; patterns: string[] }> = [
  // Nursing
  { code: 'home_nursing', entity: 'nursing', mode: 'home', patterns: ['تمريض منزلي', 'ممرض منزلي', 'ممرضة منزلية', 'home nurse', 'home nursing', 'نرس منزلي', 'گھر پر نرسنگ', 'होम नर्सिंग', 'হোম নার্সিং', 'home care nurse'] },
  { code: 'wound_dressing', entity: 'nursing', mode: 'home', patterns: ['غيار جرح', 'تغيير جرح', 'تضميد جرح', 'wound dressing', 'قرح فراش', 'زخم بندی', 'घाव की पट्टी', 'ক্ষত ড্রেসিং'] },

  // Labs
  { code: 'blood_test', entity: 'lab', mode: 'home', patterns: ['سحب دم', 'عينة دم', 'تحليل دم', 'blood test', 'blood sample', 'بلڈ ٹیسٹ', 'रक्त परीक्षण', 'রক্ত পরীক্ষা', 'blood extraction'] },
  { code: 'cbc', entity: 'lab', mode: 'home', patterns: ['تحليل cbc', 'فحص cbc', 'cbc', 'complete blood count', 'سی بی سی', 'सीबीसी'] },

  // Radiology
  { code: 'x_ray', entity: 'radiology', mode: 'clinic', patterns: ['اشعة x', 'اشعة سينية', 'x-ray', 'xray', 'ایکسرے', 'एक्स-रे', 'এক্স-রে'] },
  { code: 'ultrasound', entity: 'radiology', mode: 'clinic', patterns: ['سونار', 'اشعة صوتية', 'ultrasound', 'الٹراساؤنڈ', 'अल्ट्रासाउंड', 'আলট্রাসাউন্ড'] },
  { code: 'home_radiology', entity: 'radiology', mode: 'home', patterns: ['اشعة منزلية', 'تصوير منزلي', 'home radiology', 'home x-ray', 'گھر پر ایکسرے'] },
];

const INSURANCES: Array<{ code: string; patterns: string[] }> = [
  { code: 'bupa', patterns: ['بوبا', 'بوبة', 'bupa', 'بوپا', 'बूपा', 'বুপা', 'bupa arabia'] },
  { code: 'tawuniya', patterns: ['التعاونية', 'التعاونيه', 'tawuniya', 'تعاونیہ', 'तावुनिया', 'তাউনিয়া'] },
  { code: 'medgulf', patterns: ['ميدغلف', 'ميد غلف', 'medgulf', 'میڈگلف', 'मेडगल्फ', 'মেডগালফ'] },
  { code: 'rajhi_takaful', patterns: ['تكافل الراجحي', 'الراجحي', 'rajhi takaful', 'الراجحی', 'रajhi', 'রাজি'] },
  { code: 'walaa', patterns: ['ولاء', 'walaa', 'ولاء للتأمين', 'वाला', 'ওয়ালা'] },
  { code: 'malath', patterns: ['ملاذ', 'malath', 'ملاذ للتأمين', 'मलाथ', 'মালাথ'] },
  { code: 'saico', patterns: ['سايكو', 'saico', 'سایکو', 'साइको', 'সাইকো'] },
  { code: 'allianz', patterns: ['أليانز', 'allianz', 'الیانز', 'एलियांज', 'অ্যালিয়ানজ'] },
  { code: 'axa', patterns: ['أكسا', 'axa', 'gig', 'جيج', 'एक्सा', 'অ্যাক্সা'] },
  { code: 'arabian_shield', patterns: ['الدرع العربي', 'الدرع', 'arabian shield', 'عربین شیلڈ', 'अरेबियन शील्ड'] },
  { code: 'salama', patterns: ['سلامة', 'salama', 'سلامہ', 'सलामा'] },
  { code: 'gulf_union', patterns: ['اتحاد الخليج', 'الخليج للتأمين', 'gulf union', 'گلف یونین'] },
  { code: 'nextcare', patterns: ['نيكست كير', 'nextcare', 'نیکسٹ کیئر', 'नेक्स्टकेयर'] },
  { code: 'globemed', patterns: ['جلوب ميد', 'globemed', 'گلوب میڈ', 'ग्लोबमेड'] },
  { code: 'mednet', patterns: ['ميدنت', 'mednet', 'میڈ نیٹ', 'मेडनेट'] },
];

@Injectable()
export class SearchIntentService {
  private readonly logger = new Logger(SearchIntentService.name);

  constructor(
    @InjectModel(SearchIntent.name) private readonly intentModel: Model<SearchIntentDocument>,
    @InjectModel(QueryAnalytics.name) private readonly analyticsModel: Model<QueryAnalyticsDocument>,
    private readonly locationService: LocationService,
  ) {}

  /**
   * Centralized intelligence parser: extracts intent, entity type, filters, location, and canonical path.
   */
  async extractIntent(
    rawQuery: string,
    locale = 'ar',
    clientType = 'web',
  ): Promise<ExtractedSearchIntent> {
    const normalized = normalizeSearchText(rawQuery);
    // The request market governs the Saudi-only answers below (capital-city fallback,
    // Saudi insurer dictionary, analytics stamp). No context = legacy launch behaviour.
    const marketId = currentMarketContext()?.market_id;
    const isLaunchMarket = !marketId || marketId === CATALOGUE_LAUNCH_MARKET;
    let entityType: EntityType = 'service';
    let intentType: IntentType = 'discovery';
    let detectedSpecialty: string | undefined;
    let detectedService: string | undefined;
    let detectedInsurance: string | undefined;
    let detectedMode: ServiceMode | undefined;
    let rankingSignal: 'top_rated' | 'recommended' | undefined;
    let locationSignal: 'near_me' | undefined;
    let confidence = 0.5;

    // 1. Check ranking signals ("best", "top", "أفضل", "أحسن")
    if (/(?:^|\s)(افضل|احسن|توب|best|top|highest rated|بہترین|सबसे अच्छा)(?:$|\s)/i.test(normalized) ||
        /\b(best|top|highest rated)\b/i.test(normalized)) {
      rankingSignal = 'top_rated';
    }

    // 2. Check location signals ("near me", "قريب مني", "بالقرب مني")
    if (/(?:^|\s)(قريب|بالقرب|near me|nearby|میرے قریب|मेरे पास)(?:$|\s)/i.test(normalized) ||
        /\b(near me|nearby)\b/i.test(normalized)) {
      locationSignal = 'near_me';
    }

    // 3. Resolve Location (City, District)
    const resolvedLoc = await this.locationService.resolveFromText(rawQuery);

    // 4. Check Specialties
    for (const spec of SPECIALTIES) {
      for (const pat of spec.patterns) {
        if (normalized.includes(normalizeSearchText(pat))) {
          detectedSpecialty = spec.code;
          entityType = 'doctor';
          confidence = 0.9;
          break;
        }
      }
      if (detectedSpecialty) break;
    }

    // 5. Check Healthcare Services (Nursing, Lab, Radiology)
    for (const s of SERVICES) {
      for (const pat of s.patterns) {
        if (normalized.includes(normalizeSearchText(pat))) {
          detectedService = s.code;
          entityType = s.entity;
          detectedMode = s.mode;
          confidence = 0.95;
          break;
        }
      }
      if (detectedService) break;
    }

    // 6. Check Pharmacy / Medicine patterns
    if (!detectedSpecialty && !detectedService) {
      if (
        /(?:^|\s)(صيدلية|صيدليه|دواء|علاج|حبوب|شراب|مرهم|بانادول|بنادول|باراسيتامول|بروفين|ففادول|اوميبرازول|اسبرين|انسولين|بخاخ|قطرة|pharmacy|medicine|drug|tablet|syrup|capsule|panadol|paracetamol|brufen|fevadol)(?:$|\s)/i.test(normalized) ||
        /\b(pharmacy|medicine|drug|tablet|syrup|capsule|panadol|paracetamol|brufen|fevadol)\b/i.test(normalized) ||
        /(?:^|\s)(توصيل دواء|طلب دواء|صيدليه توصل)(?:$|\s)/i.test(normalized) ||
        normalized.includes('صيدل') ||
        normalized.includes('بانادول') ||
        normalized.includes('بنادول') ||
        normalized.includes('دواء')
      ) {
        entityType = 'medicine';
        detectedMode = 'delivery';
        confidence = 0.85;
      }
    }

    // 7. Check Insurance (the dictionary is the Saudi insurer list: launch market only,
    // a non-launch surface must never answer with Saudi insurers)
    for (const ins of isLaunchMarket ? INSURANCES : []) {
      for (const pat of ins.patterns) {
        if (normalized.includes(normalizeSearchText(pat))) {
          detectedInsurance = ins.code;
          break;
        }
      }
      if (detectedInsurance) break;
    }

    // 8. Determine Mode if not already determined
    if (!detectedMode) {
      if (/(?:^|\s)(منزلي|بالمنزل|في البيت|home|at home|گھر پر)(?:$|\s)/i.test(normalized) || /\b(home|at home)\b/i.test(normalized)) {
        detectedMode = 'home';
      } else if (/(?:^|\s)(فيديو|عن بعد|اونلاين|video|online|telehealth)(?:$|\s)/i.test(normalized) || /\b(video|online|telehealth)\b/i.test(normalized)) {
        detectedMode = 'video';
      } else if (/(?:^|\s)(عيادة|عياده|مركز|مستشفى|clinic|hospital)(?:$|\s)/i.test(normalized) || /\b(clinic|hospital)\b/i.test(normalized)) {
        detectedMode = 'clinic';
      }
    }

    // 9. Build Canonical Path. The capital-city fallback is launch-market only: a
    // non-launch query with no resolved city gets the generic search page, never a
    // Saudi city page (location resolution above is already market-scoped).
    const citySlug = resolvedLoc?.city?.code?.replace(/^[a-z]{2}-/, '').replace(/-city$/, '') || (isLaunchMarket ? 'riyadh' : null);
    let canonicalPath = `/${locale}`;

    if (entityType === 'doctor' && detectedSpecialty && citySlug) {
      canonicalPath = `/${locale}/doctors/${detectedSpecialty}/${citySlug}`;
      if (resolvedLoc?.district) {
        const distSlug = resolvedLoc.district.code.replace(/^[a-z]{2}-[a-z]+-/, '');
        canonicalPath += `/${distSlug}`;
      }
    } else if (entityType === 'medicine') {
      canonicalPath = `/${locale}/medicine-catalog`;
    } else if (entityType === 'nursing' && citySlug) {
      canonicalPath = `/${locale}/home-nursing/${citySlug}`;
    } else if (entityType === 'lab') {
      canonicalPath = `/${locale}/diagnostics/labs`;
    } else if (entityType === 'radiology') {
      canonicalPath = `/${locale}/diagnostics/radiology`;
    } else {
      canonicalPath = `/${locale}/search`;
    }

    // Asynchronously log analytics
    this.recordAnalytics(rawQuery, normalized, locale, intentType, entityType, resolvedLoc?.city?.code, clientType, marketId).catch(() => {});

    return {
      raw_query: rawQuery,
      normalized_query: normalized,
      locale,
      intent_type: intentType,
      entity_type: entityType,
      specialty: detectedSpecialty,
      service: detectedService,
      insurance: detectedInsurance,
      service_mode: detectedMode,
      location: resolvedLoc || undefined,
      ranking_signal: rankingSignal,
      location_signal: locationSignal,
      canonical_path: canonicalPath,
      confidence,
    };
  }

  /** R75: top queries with zero/low results — input for P9 synonym and ranking work. */
  async topQueries(limit: number, days: number) {
    const since = new Date(Date.now() - days * 86400000);
    return this.analyticsModel.aggregate([
      { $match: { created_at: { $gte: since } } },
      { $group: { _id: { q: '$normalized_query', locale: '$locale', market_id: { $ifNull: ['$market_id', CATALOGUE_LAUNCH_MARKET] } }, hits: { $sum: 1 }, zero: { $sum: { $cond: [{ $eq: ['$results_count', 0] }, 1, 0] } } } },
      { $sort: { zero: -1, hits: -1 } },
      { $limit: limit },
      { $project: { _id: 0, query: '$_id.q', locale: '$_id.locale', market_id: '$_id.market_id', hits: 1, zero_result_hits: '$zero' } },
    ]);
  }

  private async recordAnalytics(
    rawQuery: string,
    normalized: string,
    locale: string,
    intent: string,
    entityType: string,
    locationCode?: string,
    clientType = 'web',
    marketId?: string,
  ) {
    try {
      await this.analyticsModel.create({
        raw_query: rawQuery,
        normalized_query: normalized,
        locale,
        detected_intent: intent,
        detected_entity_type: entityType,
        resolved_location_code: locationCode,
        client_type: clientType,
        ...(marketId ? { market_id: marketId } : {}),
      });
    } catch {
      // Non-blocking telemetry
    }
  }
}
