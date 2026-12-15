import { Injectable, Logger, OnModuleInit, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel, InjectConnection } from '@nestjs/mongoose';
import { Model, Connection } from 'mongoose';
import { Condition, ConditionDocument } from './schemas/condition.schema';
import { EntityRelation, EntityRelationDocument } from './schemas/entity-relation.schema';
import { SEED_CONDITIONS } from './seeds/conditions.data';
import { LocationService } from '../location/location.service';
import { escapeRegex } from '../../common/slug.util';
import { CATALOG_COLLECTIONS } from '../catalogs/catalog-collections';
import { NOT_PROMOTABLE_FILTER } from '../medicines/promotion-rules';
import { publicDoctorProfile } from '../care/public-doctor-profile';
import { insuranceDisplayOf } from '../../common/insurance-display';
import { RatingsService } from '../ratings/ratings.module';
import { currentMarketContext } from '../markets/market-context';
import { applyCatalogueMarketScope, applyStampedMarketFilter, resolveCatalogueContextScopeFromDb } from '../markets/catalogue/catalogue-market-scope';

export interface RelatedGraphResponse {
  entity_type: string;
  entity_id: string;
  entity: any;
  relationships: Record<string, any>;
}

/**
 * Public pages and SEO read only reviewed, published entities (catalog governance): the same rule
 * as the public lists (care.service PUBLIC_PROVIDER_FILTER / PUBLIC_FACILITY_FILTER, the public
 * product filter). An unreviewed or suspended entity is a 404, never a page.
 */
export const PUBLIC_DOCTOR = { type: 'doctor', status: 'active', public_eligibility: true, medical_review_status: 'approved', is_deleted: { $ne: true } };
export const PUBLIC_PHARMACY = { type: 'pharmacy', status: 'active', public_eligibility: true, medical_review_status: 'approved', is_deleted: { $ne: true } };
export const PUBLIC_FACILITY = { is_active: true, public_eligibility: true, medical_review_status: 'approved', is_deleted: { $ne: true } };
// 787: labs, radiology centres and pharmacies listed by type in explore (same rule, any provider type).
// P13-R8: single source for "links only to governed entities" — also enforced by
// the public recommendations in seo-search (a second copy here would drift).
export const PUBLIC_TYPED_PROVIDER = { status: 'active', public_eligibility: true, medical_review_status: 'approved', is_deleted: { $ne: true } };
export const PUBLIC_MEDICINE = { public_eligibility: true, medical_review_status: 'approved', is_deleted: { $ne: true } };

/**
 * What a facility page may show beyond its name: the address, the logo, the pin and the opening hours, each only when the
 * record has it (a missing field is absent, never a placeholder). A provider profile keeps its pin in `location`, a seeded
 * facility likewise; `logo_url` and `logo` are the two spellings of the logo.
 */
function facilityPlace(source: any) {
  // A provider profile keeps its pin in `location`; `geo` is the synced mirror some writers set instead.
  const loc = source?.location?.lat != null ? source.location : source?.geo;
  const lat = Number(loc?.lat), lng = Number(loc?.lng);
  const hours = Array.isArray(source?.working_hours) ? source.working_hours.filter((h: any) => h && typeof h.day === 'string') : [];
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return {
    address: text(source?.address),
    logo: text(source?.logo_url) ?? text(source?.logo),
    lat: Number.isFinite(lat) && loc?.lat != null ? lat : null,
    lng: Number.isFinite(lng) && loc?.lng != null ? lng : null,
    working_hours: hours.map((h: any) => ({ day: h.day, open: h.open ?? null, close: h.close ?? null, open_evening: h.open_evening ?? null, close_evening: h.close_evening ?? null, closed: h.closed === true })),
  };
}

@Injectable()
export class EntityGraphService implements OnModuleInit {
  private readonly logger = new Logger(EntityGraphService.name);

  constructor(
    @InjectModel(Condition.name) private readonly conditionModel: Model<ConditionDocument>,
    @InjectModel(EntityRelation.name) private readonly relationModel: Model<EntityRelationDocument>,
    @InjectConnection() private readonly connection: Connection,
    private readonly locationService: LocationService,
    @Optional() private readonly ratings?: RatingsService,
  ) {}

  async onModuleInit() {
    await this.seedConditions();
  }

  /**
   * Market scope for the STAMPED collections this graph reads
   * (`provider_profiles`, `facilities` — both in MARKET_BACKFILL_COLLECTIONS):
   * a non-launch market matches its stamp exactly (unstamped legacy rows are
   * never Egypt's), launch SA keeps unstamped legacy rows so correct-market
   * entities the backfill has not reached never vanish, and another market's
   * stamped entity is excluded (detail answers not-found). No request
   * context (jobs/scripts/bare specs) keeps today's global read, as the
   * home/care/doctors/recruitment scope families do.
   *
   * Deliberately NOT applied to `conditions` (the global seed) or
   * `medicines`: neither is a market-stamped collection, so stamping a
   * `market_id` clause onto them would hide every correct-market row, the
   * exact defect the reviewer flagged on M-03b. Medicines are scoped by
   * the catalogue registration layer instead (`catalogueScoped` below).
   */
  private stamped<T extends Record<string, any>>(filter: T): T {
    const ctx = currentMarketContext();
    return ctx ? applyStampedMarketFilter(filter, ctx.market_id) : filter;
  }

  /**
   * Catalogue-registration scope for the public medicine reads in this
   * graph (related-medicine detail + alternatives, condition relevant
   * medicines): concepts are global rows, what a market offers is the
   * registration layer — the same scope the medicines detail family
   * applies (#3121). Without it this public graph answered another
   * market's medicine (with its launch price) by direct slug/id and
   * listed launch alternatives on a non-launch surface whose own
   * catalogue is still empty. Same empty rules as every catalogue read:
   * empty SA registrations = not configured (legacy read kept, correct-
   * market rows never hidden), empty non-SA = offers nothing (detail
   * 404, lists empty), no request context keeps the global read.
   */
  private async catalogueScoped<T extends Record<string, any>>(filter: T): Promise<T> {
    const scope = await resolveCatalogueContextScopeFromDb(this.connection as never, 'medicine');
    return applyCatalogueMarketScope(filter, scope);
  }

  async seedConditions(): Promise<void> {
    try {
      const count = await this.conditionModel.countDocuments();
      if (count === 0) {
        this.logger.log(`Seeding initial ${SEED_CONDITIONS.length} medical conditions...`);
        for (const cond of SEED_CONDITIONS) {
          await this.conditionModel.updateOne(
            { code: cond.code },
            { $set: cond },
            { upsert: true },
          );
        }
        this.logger.log('Medical conditions seeded successfully.');
      }
    } catch (err: any) {
      this.logger.warn(`Failed to seed conditions: ${err?.message}`);
    }
  }

  /**
   * Traverse the central Entity Graph for any entity (Medicine, Doctor, Condition, Facility).
   */
  async getRelated(entityType: string, entityId: string): Promise<RelatedGraphResponse> {
    switch (entityType.toLowerCase()) {
      case 'medicine':
        return this.getRelatedMedicine(entityId);
      case 'doctor':
        return this.getRelatedDoctor(entityId);
      case 'condition':
        return this.getRelatedCondition(entityId);
      case 'pharmacy':
        return this.getRelatedPharmacy(entityId);
      case 'facility':
      case 'hospital':
      case 'clinic':
        return this.getRelatedFacility(entityId);
      default:
        throw new NotFoundException(`Unsupported entity type: ${entityType}`);
    }
  }

  private async getRelatedMedicine(identifier: string): Promise<RelatedGraphResponse> {
    const medCol = this.connection.collection(CATALOG_COLLECTIONS.medicines);
    const medicine = await medCol.findOne(await this.catalogueScoped({
      ...PUBLIC_MEDICINE,
      $or: [{ slug: identifier }, { sku: Number(identifier) || -1 }, { id: identifier }],
    }));

    if (!medicine) {
      throw new NotFoundException(`Medicine '${identifier}' not found`);
    }

    const activeIng = medicine.active_ingredient || medicine.generic_name;
    let alternatives: any[] = [];
    if (activeIng) {
      alternatives = await medCol
        .find(await this.catalogueScoped({
          ...PUBLIC_MEDICINE,
          ...NOT_PROMOTABLE_FILTER,
          active_ingredient: activeIng,
          _id: { $ne: medicine._id },
        }))
        .project({ _id: 0, name_ar: 1, name_en: 1, slug: 1, price: 1, form: 1, strength: 1, sku: 1, image: 1 })
        .limit(6)
        .toArray();
    }

    // Find conditions related to this active ingredient
    let relatedConditions: any[] = [];
    if (activeIng) {
      const token = activeIng.split(' ')[0];
      const ingRegex = new RegExp(escapeRegex(token), 'i');
      relatedConditions = await this.conditionModel
        .find({ relevant_ingredients: { $in: [ingRegex] }, is_active: true })
        .select({ code: 1, name_ar: 1, name_en: 1, symptoms: 1 })
        .lean();
    }

    return {
      entity_type: 'medicine',
      entity_id: identifier,
      entity: {
        id: medicine.id || String(medicine.sku),
        slug: medicine.slug,
        name_ar: medicine.name_ar,
        name_en: medicine.name_en,
        active_ingredient: medicine.active_ingredient,
        price: medicine.price,
        form: medicine.form,
        strength: medicine.strength,
        requires_prescription: Boolean(medicine.requires_prescription),
      },
      relationships: {
        active_ingredient: activeIng,
        alternatives,
        related_conditions: relatedConditions,
      },
    };
  }

  /** First page (5) of a doctor's published reviews: score, comment, date, the reviewer's first name. Empty when the service is not wired. */
  private async latestReviews(doctorId: string) {
    if (!this.ratings || !doctorId) return { data: [], total: 0, page: 1, total_pages: 0, avg: 0, count: 0 };
    return this.ratings.forProvider(String(doctorId), 1, 5);
  }

  private async getRelatedDoctor(identifier: string): Promise<RelatedGraphResponse> {
    const docCol = this.connection.collection('provider_profiles');
    const doctor = await docCol.findOne(this.stamped({
      ...PUBLIC_DOCTOR,
      $or: [{ id: identifier }, { slug: identifier }],
    }));

    if (!doctor) {
      throw new NotFoundException(`Doctor '${identifier}' not found`);
    }

    // Fetch practicing facility
    let facility: any = null;
    if (doctor.facility_id) {
      const facCol = this.connection.collection('facilities');
      facility = await facCol.findOne(
        this.stamped({ ...PUBLIC_FACILITY, $or: [{ id: doctor.facility_id }, { slug: doctor.facility_id }] }),
        { projection: { name_ar: 1, name_en: 1, slug: 1, city: 1, district: 1, address: 1, phone: 1, accepted_insurance: 1, insurance_class_contracts: 1 } },
      );
    }

    // Find treated conditions for this specialty
    const specialty = doctor.specialty || doctor.medical_specialty;
    let treatedConditions: any[] = [];
    if (specialty) {
      treatedConditions = await this.conditionModel
        .find({ specialties: specialty, is_active: true })
        .select({ code: 1, name_ar: 1, name_en: 1 })
        .lean();
    }

    // Display-only insurance (owner 2026-12-11, A6/B13): the same block care and the facility
    // branches below send, so the doctor page and AI readers never list insurers without the
    // no-coverage-guarantee flag or the plan families. The doctor's own list wins; the
    // practicing facility's is the fallback only when the doctor carries no insurance data
    // at all (an explicit empty list stays empty — never filled from the facility).
    const ownInsurance = Array.isArray(doctor.accepted_insurance)
      || (Array.isArray(doctor.insurance_class_contracts) && doctor.insurance_class_contracts.length > 0);
    const insuranceBlock = insuranceDisplayOf(ownInsurance ? doctor : facility);
    // The facility's raw contracts were projected only to build that block; the public
    // facility sub-object keeps its previous shape.
    if (facility) delete facility.insurance_class_contracts;

    return {
      entity_type: 'doctor',
      entity_id: identifier,
      entity: {
        id: doctor.id,
        slug: doctor.slug,
        name_ar: doctor.name_ar || doctor.full_name,
        name_en: doctor.name_en,
        specialty: doctor.specialty,
        // the same photo, clinic photos, bio, languages, education and rating as GET /care/doctors/:id (care/public-doctor-profile.ts)
        ...publicDoctorProfile(doctor),
        // a real rating or none: never a default (owner rule, nothing invented); these keep the page's old reading of the two fields
        rating: typeof doctor.rating === 'number' ? doctor.rating : (typeof doctor.rating_avg === 'number' ? doctor.rating_avg : null),
        // the count of ratings the doctor really has (the profile keeps it as rating_count); none, not 0, when it has no count
        reviews_count: typeof doctor.reviews_count === 'number' ? doctor.reviews_count : (typeof doctor.rating_count === 'number' ? doctor.rating_count : null),
        rating_avg: typeof doctor.rating_avg === 'number' ? doctor.rating_avg : null,
        rating_count: typeof doctor.rating_count === 'number' ? doctor.rating_count : null,
        // the first page of the published written reviews; more pages: GET /ratings/provider/:id?page=
        reviews: await this.latestReviews(doctor.id),
        consultation_modes: Array.isArray(doctor.consultation_modes) ? doctor.consultation_modes : [],
        experience_years: doctor.experience_years,
        city: doctor.city,
        // The fee of each visit type, as the profile stores it (the same fields the booking and
        // the doctors list price from): a positive number or null — never a default fee. The
        // public doctor page turns these into its priceRange structured data.
        price_clinic: typeof doctor.price_clinic === 'number' && doctor.price_clinic > 0 ? doctor.price_clinic : null,
        price_online: typeof doctor.price_online === 'number' && doctor.price_online > 0 ? doctor.price_online : null,
        price_home: typeof doctor.price_home === 'number' && doctor.price_home > 0 ? doctor.price_home : null,
      },
      relationships: {
        facility,
        accepted_insurance: insuranceBlock.accepted_insurance,
        insurance_display: insuranceBlock,
        treated_conditions: treatedConditions,
      },
    };
  }

  private async getRelatedCondition(code: string): Promise<RelatedGraphResponse> {
    const condition = await this.conditionModel.findOne({ code: { $eq: code }, is_active: true }).lean();
    if (!condition) {
      throw new NotFoundException(`Condition '${code}' not found`);
    }

    // Find doctors in relevant specialties
    const docCol = this.connection.collection('provider_profiles');
    const doctors = await docCol
      .find(this.stamped({
        ...PUBLIC_DOCTOR,
        specialty: { $in: condition.specialties },
      }))
      .project({ id: 1, slug: 1, name_ar: 1, name_en: 1, specialty: 1, rating: 1, city: 1 })
      .limit(6)
      .toArray();

    // Find medicines containing relevant ingredients
    const medCol = this.connection.collection(CATALOG_COLLECTIONS.medicines);
    let medicines: any[] = [];
    if (condition.relevant_ingredients?.length) {
      const ingRegexes = condition.relevant_ingredients.map(ing => new RegExp(escapeRegex(String(ing)), 'i'));
      medicines = await medCol
        .find(await this.catalogueScoped({ ...PUBLIC_MEDICINE, ...NOT_PROMOTABLE_FILTER, active_ingredient: { $in: ingRegexes } }))
        .project({ _id: 0, id: 1, sku: 1, slug: 1, name_ar: 1, name_en: 1, price: 1, form: 1, strength: 1, active_ingredient: 1 })
        .limit(6)
        .toArray();
    }

    return {
      entity_type: 'condition',
      entity_id: code,
      entity: condition,
      relationships: {
        specialties: condition.specialties,
        doctors,
        relevant_medicines: medicines,
        recommended_services: condition.relevant_services,
      },
    };
  }

  /** A pharmacy is a provider profile of type pharmacy (reviewed and active). */
  private async getRelatedPharmacy(identifier: string): Promise<RelatedGraphResponse> {
    const pharmacy: any = await this.connection.collection('provider_profiles').findOne(this.stamped({
      ...PUBLIC_PHARMACY,
      $or: [{ id: identifier }, { slug: identifier }],
    }));
    if (!pharmacy) throw new NotFoundException(`Pharmacy '${identifier}' not found`);
    return {
      entity_type: 'pharmacy',
      entity_id: identifier,
      entity: {
        id: pharmacy.id,
        slug: pharmacy.slug,
        name_ar: pharmacy.name_ar || pharmacy.full_name,
        name_en: pharmacy.name_en,
        type: 'pharmacy',
        city: pharmacy.city,
        district: pharmacy.district,
        address: pharmacy.address || pharmacy.clinic_address,
        phone: pharmacy.phone,
        // The pharmacy's own map pin, when the record carries one (never invented): the page's
        // Pharmacy JSON-LD geo reads lat/lng exactly like the facility page does.
        lat: facilityPlace(pharmacy).lat,
        lng: facilityPlace(pharmacy).lng,
        working_hours: pharmacy.working_hours || [],
        // Display-only insurance block, as on the facility branches: insurers + plan families
        // with the no-coverage-guarantee flag; the flat list is the block's own.
        ...(() => {
          const block = insuranceDisplayOf(pharmacy);
          return { accepted_insurance: block.accepted_insurance, insurance_display: block };
        })(),
      },
      relationships: { doctors: [], departments: [] },
    };
  }

  private async getRelatedFacility(identifier: string): Promise<RelatedGraphResponse> {
    const facCol = this.connection.collection('facilities');
    const facility = await facCol.findOne(this.stamped({
      ...PUBLIC_FACILITY,
      $or: [{ id: identifier }, { slug: identifier }],
    }));

    if (!facility) {
      // 12-web#12: a hospital or clinic registered through the provider app is a provider profile, not a seeded facility;
      // the map links it by its profile id, so its page is answered from the public profile (same entity shape).
      const profile: any = await this.connection.collection('provider_profiles').findOne(this.stamped({
        ...PUBLIC_TYPED_PROVIDER, type: { $in: ['hospital', 'clinic'] }, $or: [{ id: identifier }, { slug: identifier }],
      }));
      if (!profile) throw new NotFoundException(`Facility '${identifier}' not found`);
      const doctors = await this.connection.collection('provider_profiles')
        .find(this.stamped({ ...PUBLIC_DOCTOR, facility_id: profile.id }))
        .project({ id: 1, slug: 1, name_ar: 1, name_en: 1, specialty: 1, rating: 1 })
        .limit(10)
        .toArray();
      return {
        entity_type: 'facility',
        entity_id: identifier,
        entity: {
          id: profile.id,
          slug: profile.slug,
          name_ar: profile.display_name_ar || profile.name_ar,
          name_en: profile.display_name_en || profile.name_en,
          type: profile.type,
          city: profile.city,
          district: profile.district,
          phone: null, // a provider profile publishes no phone number
          ...facilityPlace(profile),
          accepted_insurance: Array.isArray(profile.accepted_insurance) ? profile.accepted_insurance : [],
          // Display-only insurance (owner 2026-12-11): insurers + plan families with the no-coverage-guarantee flag,
          // the same block care/facilities sends, so the facility page never lists insurers without the disclaimer data.
          insurance_display: insuranceDisplayOf(profile),
        },
        relationships: { doctors, departments: Array.isArray(profile.departments) ? profile.departments : [] },
      };
    }

    // Find doctors practicing at this facility
    const docCol = this.connection.collection('provider_profiles');
    const doctors = await docCol
      .find(this.stamped({ ...PUBLIC_DOCTOR, facility_id: facility.id }))
      .project({ id: 1, slug: 1, name_ar: 1, name_en: 1, specialty: 1, rating: 1 })
      .limit(10)
      .toArray();

    return {
      entity_type: 'facility',
      entity_id: identifier,
      entity: {
        id: facility.id,
        slug: facility.slug,
        name_ar: facility.name_ar,
        name_en: facility.name_en,
        type: facility.type,
        city: facility.city,
        district: facility.district,
        phone: facility.phone,
        ...facilityPlace(facility),
        accepted_insurance: facility.accepted_insurance || [],
        insurance_display: insuranceDisplayOf(facility),
      },
      relationships: {
        doctors,
        departments: facility.departments || [],
      },
    };
  }

  /**
   * Find entities matching a multidimensional query (Specialty x City x District x Insurance)
   * Powers programmatic SEO pages and Direct Search Result Destination.
   */
  async explore(filters: {
    specialty?: string;
    city?: string;
    district?: string;
    insurance?: string;
    type?: string;
    service?: string;
  }) {
    const docCol = this.connection.collection('provider_profiles');
    const query: any = { ...PUBLIC_DOCTOR };

    // F-EH-10: filter semantics are per-branch BY DESIGN and documented here
    // so the echoed `filters` stop implying otherwise — `type` never narrows
    // this doctors branch (PUBLIC_DOCTOR fixes type:'doctor'; `type` drives
    // the typed-providers branch below), and `service` has no doctor-profile
    // field to match (it narrows facilities' departments; doctors narrow by
    // `specialty`).
    if (filters.specialty) {
      query.specialty = new RegExp(`^${escapeRegex(String(filters.specialty))}$`, 'i');
    }

    if (filters.city) {
      query.city = new RegExp(escapeRegex(String(filters.city)), 'i');
    }

    // W-10: the district narrows the doctors too (provider profiles carry it, as the facility query below
    // already assumes) — without this the neighborhood page listed the whole city's doctors under a
    // neighborhood title.
    if (filters.district) {
      query.district = new RegExp(escapeRegex(String(filters.district)), 'i');
    }

    if (filters.insurance) {
      const insRe = new RegExp(escapeRegex(String(filters.insurance)), 'i');
      query.$or = [
        { accepted_insurance: insRe },
        { accepted_insurances: insRe },
      ];
    }

    const doctors = await docCol
      .find(this.stamped(query))
      .project({ id: 1, slug: 1, name_ar: 1, name_en: 1, specialty: 1, rating: 1, reviews_count: 1, city: 1, district: 1, facility_id: 1, experience_years: 1 })
      .limit(20)
      .toArray();

    // Fetch related facilities
    const facCol = this.connection.collection('facilities');
    const facQuery: any = { ...PUBLIC_FACILITY };
    if (filters.city) facQuery.city = new RegExp(escapeRegex(String(filters.city)), 'i');
    if (filters.district) facQuery.district = new RegExp(escapeRegex(String(filters.district)), 'i');
    if (filters.insurance) facQuery.accepted_insurance = new RegExp(escapeRegex(String(filters.insurance)), 'i');
    // F-EH-10: specialty and service both matched `departments`, so when a
    // caller passed both, the service regex silently overwrote the specialty
    // one. Both conditions now apply ($and) — a facility must match each.
    if (filters.specialty && filters.service) {
      facQuery.$and = [
        { departments: new RegExp(escapeRegex(String(filters.specialty)), 'i') },
        { departments: new RegExp(escapeRegex(String(filters.service)), 'i') },
      ];
    } else if (filters.specialty) {
      facQuery.departments = new RegExp(escapeRegex(String(filters.specialty)), 'i');
    } else if (filters.service) {
      facQuery.departments = new RegExp(escapeRegex(String(filters.service)), 'i');
    }
    // 785/786: facility type (pharmacy/lab/…) and test-or-service slug narrow the list.
    if (filters.type) facQuery.type = new RegExp(`^${escapeRegex(String(filters.type))}$`, 'i');

    const facilities = await facCol
      .find(this.stamped(facQuery))
      .project({ id: 1, slug: 1, name_ar: 1, name_en: 1, type: 1, city: 1, district: 1, phone: 1, rating: 1 })
      .limit(10)
      .toArray();

    // 787: lab/radiology/pharmacy providers live in provider_profiles by type —
    // list them in the city (with rating + review count) next to facilities.
    let providers: any[] = [];
    if (filters.type && ['lab', 'radiology', 'pharmacy'].includes(String(filters.type).toLowerCase())) {
      const pq: any = { ...PUBLIC_TYPED_PROVIDER, type: new RegExp(`^${escapeRegex(String(filters.type))}$`, 'i') };
      if (filters.city) pq.city = new RegExp(escapeRegex(String(filters.city)), 'i');
      providers = await docCol
        .find(this.stamped(pq))
        .project({ id: 1, name_ar: 1, name_en: 1, type: 1, city: 1, district: 1, rating: 1, reviews_count: 1 })
        .limit(20)
        .toArray();
    }

    return {
      filters,
      total_doctors: doctors.length,
      doctors,
      total_facilities: facilities.length,
      facilities,
      total_providers: providers.length,
      providers,
    };
  }
}
