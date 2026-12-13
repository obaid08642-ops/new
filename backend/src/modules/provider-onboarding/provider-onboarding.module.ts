import { normalizeOwnDelivery, legacyFields } from '../pharmacy/pharmacy-delivery';
import { clinicFromRegistration, normalizeGender, normalizeEducation, normalizeProcedures, assertFollowUp, normalizeClinicLocation, normalizeIban, doctorSubmitProblems } from './doctor-profile-fields';
import { bankRowFromProfile, syncBankRow } from './bank-row';
import { facilityLicenseProblems } from './facility-license';
import { CATALOG_COLLECTIONS } from '../catalogs/catalog-collections';
import { Module, Controller, Post, Get, Body, Query, Param, UseGuards, Injectable, Optional, BadRequestException, NotFoundException, ForbiddenException, ConflictException } from '@nestjs/common';
import { assertNursingServicePrices } from '../../common/nursing-price';
import { isEmail } from 'class-validator';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { JwtAuthGuard, Roles, CurrentUser, Public, SelfService } from '../../common/auth.guard';
import { Step2Dto, Step3Dto } from './provider-onboarding.dto';
import { UserRole, ProviderType, ProviderStatus } from '../../common/enums';
import { ProviderProfile, ProviderProfileDocument, ProviderProfileSchema } from '../../schemas/provider-profile.schema';
import { User, UserDocument, UserSchema } from '../../schemas/user.schema';
import { EventBusService } from '../events/event-bus.service';
import { ContractPdfService, ContractAgreement, ContractLang, ContractSignature } from './contract-pdf.service';
import { MailModule, MailService } from '../mail/mail.module';
import { ScfhsLicenseModule, ScfhsLicenseService } from '../provider/services/scfhs-license.service';
import * as bcrypt from '../../common/password-hash';
import { v4 as uuidv4 } from 'uuid';
import { escapeRegex } from '../../common/slug.util';
import { StartDto, SubmitDto, FieldSetQueryDto } from './provider-onboarding.dto';
import { PROVIDER_PUBLIC_PROJECTION } from './provider-private-fields';
import { currentMarketContext } from '../markets/market-context';
import { creationMarketStamp, preservedOrCreationStamp } from '../markets/account-market-stamp';
import { onboardingFieldSet } from '../markets/licences/onboarding-field-sets';
import { licenceTypesFor } from '../markets/licences/licence-types';

import { Permission, RequirePermissions } from '../../common/permissions';
import { enforcePasswordPolicy } from '../../common/password-security.service';
import { insuranceDisplayFilter, insuranceDisplayOf } from '../../common/insurance-display';
/**
 * Unified Provider Onboarding Wizard.
 * 3 sequential steps to register/upgrade any provider type:
 *   Step 1: pick type (pharmacy|lab|radiology|doctor|clinic|hospital|nursing)
 *   Step 2: general info (name, location, license, coverage, insurance)
 *   Step 3: type-specific capabilities (services, schedule, equipment, roster, ...)
 *
 * Then admin review queue (existing /providers admin endpoints) approves.
 */
/** Live = approved and working (active) or hidden by a lapse/suspension: not a wizard in progress (pending) and not a rejected one that is being corrected. */
const isLiveProfile = (status: unknown): boolean => status === ProviderStatus.ACTIVE || status === ProviderStatus.SUSPENDED;
const sameLicenceDay = (a: unknown, b: Date): boolean => !!a && new Date(a as any).toISOString().slice(0, 10) === b.toISOString().slice(0, 10);

@Injectable()
export class ProviderOnboardingService {
  constructor(
    @InjectModel('User') private userModel: Model<UserDocument>,
    @InjectModel('ProviderProfile') private providerModel: Model<ProviderProfileDocument>,
    private bus: EventBusService,
    private contracts: ContractPdfService,
    private scfhs: ScfhsLicenseService,
    @Optional() private mail?: MailService,
  ) {}

  private typeToRole(type: ProviderType): UserRole {
    return {
      [ProviderType.DOCTOR]: UserRole.DOCTOR,
      [ProviderType.PHARMACY]: UserRole.PHARMACY,
      [ProviderType.HOSPITAL]: UserRole.HOSPITAL,
      [ProviderType.CLINIC]: UserRole.HOSPITAL,
      [ProviderType.LAB]: UserRole.LAB,
      [ProviderType.RADIOLOGY]: UserRole.RADIOLOGY,
      [ProviderType.HOME_CARE]: UserRole.HOME_CARE,
      [ProviderType.NURSING]: UserRole.NURSING,
    }[type];
  }

  /** Initialize wizard (or fetch in-progress). Public, must have phone+password OR existing user. */
  async start(body: { phone: string; password?: string; full_name?: string; email?: string; type: ProviderType }) {
    if (!body.type || !Object.values(ProviderType).includes(body.type)) throw new BadRequestException('invalid_type');
    if (!body.phone) throw new BadRequestException('phone_required');
    if (!String(body.full_name || '').trim()) throw new BadRequestException('full_name_required');
    const email = String(body.email || '').trim();
    if (email.length > 254 || !isEmail(email)) throw new BadRequestException('verified_contact_email_required');
    // A11 (2026-12-13): five core verticals only at launch (doctor, lab,
    // radiology, pharmacy, nursing incl. its home_care company form).
    const LAUNCH_OPEN = [ProviderType.DOCTOR, ProviderType.LAB, ProviderType.RADIOLOGY, ProviderType.PHARMACY, ProviderType.NURSING, ProviderType.HOME_CARE];
    let user = await this.userModel.findOne({ phone: { $eq: body.phone } });
    // A closed type with no existing wizard identity is refused BEFORE the
    // identity is created: the refusal must not leave an orphan guest login
    // behind or burn the email/phone for a later open-type registration.
    if (!user && !LAUNCH_OPEN.includes(body.type)) {
      throw new BadRequestException('provider_type_not_open');
    }
    if (user) {
      // Resuming a wizard is allowed only with that account's password: this endpoint is public,
      // and without the check anyone knowing a phone number could re-type or reset its provider profile.
      const ok = typeof body.password === 'string' && !!user.password_hash && await bcrypt.compare(body.password, user.password_hash);
      if (!ok) throw new ConflictException('account_exists_login_required');
    }
    if (!user) {
      if (!body.password) throw new BadRequestException('password_required_for_new_user');
      await enforcePasswordPolicy(body.password);
      const hash = await bcrypt.hash(body.password, 12);
      try {
        user = await this.userModel.create({
          ...creationMarketStamp(), // EG-8: wizard identity born in its resolved market
          phone: body.phone, full_name: String(body.full_name).trim(),
          email: String(body.email).trim().toLowerCase(), password_hash: hash,
          // A wizard identity may authenticate only to complete onboarding. It
          // never receives a provider role before account/profile approval.
          role: UserRole.GUEST, active: true, onboarding_only: true,
        });
      } catch (err: any) {
        if (err.code === 11000) {
          throw new BadRequestException('البريد الإلكتروني أو رقم الجوال مسجل مسبقاً / Email or phone already registered');
        }
        throw err;
      }
    }
    let profile = await this.providerModel.findOne({ user_id: { $eq: user.id } });
    // Hospital/clinic stay closed for NEW wizard registrations and for
    // switching an unfinished wizard into them; an existing profile of a
    // closed type may still resume/finish — it is not deleted or re-typed.
    if (!LAUNCH_OPEN.includes(body.type) && (!profile || profile.type !== body.type)) {
      throw new BadRequestException('provider_type_not_open');
    }
    if (!profile) {
      profile = await this.providerModel.create({
        user_id: user.id, account_id: user.id, type: body.type, provider_type: body.type, status: ProviderStatus.PENDING,
        name_ar: String(body.full_name).trim(), onboarding_step: 1,
      });
    } else if (profile.type !== body.type) {
      // An approved/suspended provider keeps its type; only an unfinished wizard may switch it.
      if (profile.status !== ProviderStatus.PENDING) throw new ConflictException('provider_already_registered');
      profile.type = body.type; (profile as any).provider_type = body.type; profile.onboarding_step = 1;
      await profile.save();
    }
    this.bus.emit({ type: 'onboarding.started', entity_type: 'provider', entity_id: profile.id, actor_account_id: user.id, actor_role: 'provider', meta: { type: body.type } }).catch(() => null);
    return { ok: true, user_id: user.id, profile_id: profile.id, type: profile.type, step: profile.onboarding_step };
  }

  /**
   * RAW STEP SNAPSHOT — the admin must see EVERY field the provider typed, not
   * just the mapped ones. Every step body is appended verbatim (credentials and
   * local file URIs stripped) to profile.registration_steps so nothing entered
   * on any wizard screen is ever lost, even before a field gets a mapped column.
   */
  private snapshotStep(profile: any, step: string, body: any) {
    if (!body || typeof body !== 'object') return;
    const clean: any = {};
    for (const [k, v] of Object.entries(body)) {
      if (/pass|secret|token/i.test(k)) continue;                 // never snapshot credentials
      if (typeof v === 'string' && /^(file|content):\/\//.test(v)) continue; // local device URIs are useless server-side
      clean[k] = v;
    }
    if (!Object.keys(clean).length) return;
    const steps = (profile as any).registration_steps || {};
    const arr = Array.isArray(steps[step]) ? steps[step] : [];
    arr.push({ at: new Date(), data: clean });
    (profile as any).registration_steps = { ...steps, [step]: arr.slice(-10) }; // keep last 10 edits per step
    profile.markModified?.('registration_steps');
  }

  /** Step 2: general info. Requires auth from wizard-started user. */
  async step2(user: any, body: any) {
    const profile = await this.providerModel.findOne({ user_id: user.id });
    if (!profile) throw new NotFoundException('profile_not_started');
    const fields = ['name_ar', 'name_en', 'city', 'district', 'address', 'location', 'license_number', 'license_documents', 'license_documents_typed', 'coverage_radius_km', 'accepts_insurance', 'accepted_insurance', 'insurance_plans', 'accepts_cash', 'bio', 'languages', 'iban', 'bank_account_name', 'pharmacy_type', 'cr_number', 'moh_license_number', 'sfda_license_number', 'tax_number',
      // widened: fields the apps already sent but that were silently dropped
      'clinic_images', 'scfhs_license_number', 'national_id', 'gender', 'clinic_name', 'vat_registration_status', 'vat_number',
      'display_name_ar', 'display_name_en', 'profile_photo', 'logo',
      // official full name (contracts/verification) — patients see display_name_* instead
      'legal_name', 'insurance_plans',
      'pharmacist_name', 'tech_officer_name', 'tech_officer_scfhs',
      'lab_category', 'lab_accreditation', 'scfhs_expiry', 'profile_photo', 'region'];
    for (const f of fields) if (body[f] !== undefined) (profile as any)[f] = body[f];
    if (profile.type === ProviderType.DOCTOR) {
      if (body.gender !== undefined) {
        const g = normalizeGender(body.gender);
        if (!g) throw new BadRequestException('invalid_gender');
        (profile as any).gender = g;
      }
      if (body.iban !== undefined) {
        const iban = normalizeIban(body.iban);
        if (!iban) throw new BadRequestException('invalid_iban');
        (profile as any).iban = iban;
      }
      // LR-10: the clinic address and point typed at registration are what patients see on the doctor page.
      Object.assign(profile as any, clinicFromRegistration(profile, body));
    }
    // C5: the Saudi VAT-registration declaration is a closed vocabulary;
    // anything else is refused rather than stored for the approval gate.
    if (body.vat_registration_status !== undefined
      && !['registered', 'not_registered'].includes(String(body.vat_registration_status))) {
      throw new BadRequestException('invalid_vat_registration_status');
    }
    if (body.license_expiry_date !== undefined) {
      const d = new Date(body.license_expiry_date);
      if (Number.isNaN(d.getTime())) throw new BadRequestException('invalid_license_expiry_date');
      // C2 (owner 2026-11-17): the licence date of a provider who is already live (approved, restricted or suspended) moves only after an admin approved the renewed document: through PATCH /provider/profile (a
      // reviewed credential change with its proof), never by this wizard step. The same date again is accepted (an app that re-sends the whole step).
      if (isLiveProfile(profile.status) && !sameLicenceDay((profile as any).license_expiry_date, d)) throw new ConflictException('license_expiry_change_requires_review');
      (profile as any).license_expiry_date = d;
    }
    const lat = Number(body?.location?.lat), lng = Number(body?.location?.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) (profile as any).geo = { lat, lng };
    if (!(profile as any).provider_type) (profile as any).provider_type = profile.type;
    this.snapshotStep(profile, 'step2', body);
    profile.onboarding_step = Math.max(profile.onboarding_step || 0, 2);
    await profile.save();
    return profile.toObject();
  }

  /** Step 3: type-specific capabilities. */
  async step3(user: any, body: any) {
    const profile = await this.providerModel.findOne({ user_id: user.id });
    if (!profile) throw new NotFoundException('profile_not_started');
    const allowed: Record<ProviderType, string[]> = {
      [ProviderType.DOCTOR]: [
        'specialty', 'sub_specialties', 'title', 'academic_degree', 'years_experience',
        'consultation_modes', 'price_clinic', 'price_online', 'price_home',
        'consultation_fee', 'online_consultation_fee', 'home_visit_fee',
        'hospital', 'working_hours', 'accepts_insurance', 'accepted_insurance', 'insurance_plans',
        'insurance_clinic', 'insurance_online', 'insurance_home',
        'coverage_radius_km', 'home_visit_supported',
        // widened: previously dropped doctor fields
        'home_visit_radius_km', 'clinic_duration', 'video_duration',
        'home_transport_fee', 'home_transport_price', 'clinic_name', 'vacation_date',
        'home_duration', 'schedule_video', 'schedule_home', 'schedule_clinic', 'national_id', 'gender',
        'languages', 'display_name_ar', 'display_name_en',
        // owner decision 2026-10-24
        'education', 'follow_up_price', 'follow_up_window_days', 'procedures', 'clinic_address', 'clinic_location',
      ],
      [ProviderType.HOSPITAL]: [
        'doctors_roster', 'lab_roster', 'radiology_roster', 'nursing_roster', 'pharmacy_roster', 'working_hours',
        'accepts_insurance', 'accepted_insurance', 'insurance_plans', 'accepts_cash', 'schedule_home', 'has_insurance_coordinator',
      ],
      [ProviderType.CLINIC]: [
        'doctors_roster', 'lab_roster', 'radiology_roster', 'nursing_roster', 'pharmacy_roster', 'working_hours',
        'accepts_insurance', 'accepted_insurance', 'insurance_plans', 'accepts_cash', 'schedule_home', 'has_insurance_coordinator',
      ],
      [ProviderType.LAB]: [
        'test_categories', 'home_visit_supported', 'home_visit_radius_km',
        'gender_pref', 'working_hours', 'accepts_insurance', 'accepted_insurance', 'insurance_plans',
        'accepts_cash', 'nursing_services', 'consultation_modes', 'price_clinic', 'price_home',
        'schedule_home', 'vacation_date', 'test_insurance_map', 'test_turnaround_map',
        'test_home_map', 'home_collector_count', 'home_collector_gender',
        'test_prices', 'scan_prices', 'home_collection_fee', 'target_genders', 'tech_officer_name', 'tech_officer_scfhs',
      ],
      [ProviderType.RADIOLOGY]: [
        'equipment_list', 'home_visit_supported', 'working_hours',
        'accepts_insurance', 'accepted_insurance', 'insurance_plans', 'accepts_cash', 'test_categories', 'consultation_modes', 'price_clinic', 'price_home',
        'radiation_safety_license', 'available_equipment_text', 'schedule_home',
        'scan_insurance_map', 'vacation_date',
        // R-1 (audit4): the shared lab/radiology wizard collects these for radiology too
        // (per-scan turnaround + home collectors) and the DTO + profile schema carry them —
        // they were silently dropped for RADIOLOGY only because this whitelist omitted them.
        'test_turnaround_map', 'home_collector_count', 'home_collector_gender',
        'test_prices', 'scan_prices', 'home_collection_fee', 'target_genders', 'tech_officer_name', 'tech_officer_scfhs',
      ],
      [ProviderType.PHARMACY]: [
        'pharmacy_chain', 'has_own_drivers', 'delivery_radius_km',
        'has_own_delivery', 'working_hours', 'accepts_insurance', 'accepted_insurance', 'insurance_plans',
        'accepts_cash', 'coverage_radius_km', 'delivery_fee', 'free_delivery_above',
        'min_order_sar', 'express_delivery', 'express_fee', 'express_minutes', 'own_delivery',
        'rx_dispensing', 'otc_selling', 'enabled_categories', 'vacation_date'
      ],
      [ProviderType.HOME_CARE]: [
        'nursing_services', 'home_visit_radius_km', 'working_hours',
        'accepts_insurance', 'accepted_insurance', 'insurance_plans', 'accepts_cash',
        'gender', 'pricingModel', 'priceVisit', 'priceHour', 'priceDay', 'priceMonth', 'schedule_home', 'vacation_date'
      ],
      [ProviderType.NURSING]: [
        'nursing_services', 'home_visit_radius_km', 'working_hours',
        'accepts_insurance', 'accepted_insurance', 'insurance_plans', 'accepts_cash',
        'coverage_radius_km', 'home_visit_supported',
        'gender', 'pricingModel', 'priceVisit', 'priceHour', 'priceDay', 'priceMonth', 'schedule_home', 'vacation_date'
      ],
    };
    const keys = allowed[profile.type] || [];
    // Nursing services arrive as catalog ids (the app sends the id as the name): only published catalog services,
    // named from the catalog; the provider's own price is kept.
    if (Array.isArray(body.nursing_services)) {
      const ids = body.nursing_services.map((x: any) => String(x?.key || '')).filter(Boolean);
      const catalog = ids.length ? await this.providerModel.db.collection(CATALOG_COLLECTIONS.nursing_services)
        .find({ id: { $in: ids }, is_deleted: { $ne: true } }, { projection: { _id: 0, id: 1, name_ar: 1, name_en: 1 } }).toArray() : [];
      const byId = new Map(catalog.map((c: any) => [c.id, c]));
      const known = body.nursing_services.filter((x: any) => byId.has(String(x?.key)));
      assertNursingServicePrices(known.map((x: any) => ({ key: String(x.key), price: typeof x.price === 'string' ? Number(x.price) : x.price })));   // price 0 (the old "not set") is refused
      body.nursing_services = known
        .map((x: any) => ({ key: String(x.key), name_ar: byId.get(String(x.key))!.name_ar, name_en: byId.get(String(x.key))!.name_en, price: Number(x.price) }));
    }
    if (profile.type === ProviderType.DOCTOR) {
      if (body.education !== undefined) body.education = normalizeEducation(body.education);
      if (body.procedures !== undefined) body.procedures = normalizeProcedures(body.procedures);
      assertFollowUp(body.follow_up_price, body.follow_up_window_days);
      if (body.clinic_location !== undefined) body.clinic_location = normalizeClinicLocation(body.clinic_location);
      if (body.gender !== undefined) {
        const g = normalizeGender(body.gender);
        if (!g) throw new BadRequestException('invalid_gender');
        body.gender = g;
      }
    }
    if (profile.type === ProviderType.PHARMACY && body.own_delivery !== undefined) {
      // Own couriers (owner decision 2026-11-02): validated here, and the older delivery fields follow it.
      body.own_delivery = normalizeOwnDelivery(body.own_delivery);
      Object.assign(body, legacyFields(body.own_delivery));
      for (const k of ['has_own_delivery', 'has_own_drivers', 'delivery_mode', 'delivery_fee', 'free_delivery_above', 'delivery_radius_km', 'max_delivery_radius_km']) if (body[k] !== undefined && !keys.includes(k)) keys.push(k);
    }
    for (const k of keys) if (body[k] !== undefined) (profile as any)[k] = body[k];
    this.snapshotStep(profile, 'step3', body);
    profile.onboarding_step = Math.max(profile.onboarding_step || 0, 3);
    await profile.save();
    return profile.toObject();
  }

  /** Provider's own onboarding profile (prefill for dashboard config screens —
   * insurance acceptance, plans, copays all live on this record). */
  async getMyProfile(user: any) {
    const profile = await this.providerModel.findOne({ user_id: user.id }).lean();
    if (!profile) throw new NotFoundException('profile_not_found');
    return profile;
  }

  /** Submit for admin review. Locks profile in PENDING. */
  async submit(user: any, body?: any) {
    const profile = await this.providerModel.findOne({ user_id: user.id });
    if (!profile) throw new NotFoundException();
    if ((profile.onboarding_step || 0) < 3) throw new BadRequestException('complete_all_steps_first');
    if (profile.type === ProviderType.DOCTOR) {
      // Owner decision 2026-10-24: title (academic degree), a sub-specialty, an unexpired SCFHS licence date and an IBAN.
      const missing = doctorSubmitProblems(profile.toObject());
      if (missing.length) throw new BadRequestException({ message: 'doctor_registration_incomplete', code: 'doctor_registration_incomplete', missing });
    }
    const licenseProblems = facilityLicenseProblems(profile.toObject());
    if (licenseProblems.length) throw new BadRequestException({ message: 'license_expiry_invalid', code: 'license_expiry_invalid', missing: licenseProblems });
    // No contract without what it is made of: the published agreement the provider accepted and a signature that passed its scan.
    // Both are checked before anything is saved, so a refusal leaves the profile as it was and the provider can simply try again.
    const prepared = await this.prepareContract(user, body?.signature_url || (profile as any).signature_url);
    profile.onboarding_completed = true;
    // Submitting asks for review: a pending or rejected profile (re)enters the queue. An ACTIVE profile must not unlist itself (search shows ACTIVE only)
    // and a SUSPENDED one must not leave its suspension by submitting; the account row already keeps `approved` / `suspended` the same way.
    if (profile.status !== ProviderStatus.ACTIVE && profile.status !== ProviderStatus.SUSPENDED) profile.status = ProviderStatus.PENDING;
    if (body) {
      if (body.signer_name) profile.signer_name = body.signer_name;
      if (body.signer_role) profile.signer_role = body.signer_role;
      if (body.signature_url) profile.signature_url = body.signature_url;
      // lat/lng sent at submit — keep them on the mapped location too
      if (body.lat && body.lng && !(profile as any).location?.lat) {
        (profile as any).location = { lat: Number(body.lat), lng: Number(body.lng) };
      }
      // the apps attach the full wizard data object at submit — snapshot it so
      // every typed field survives for admin review even before mapping
      if (body.full_data && typeof body.full_data === 'object') this.snapshotStep(profile, 'full_data', body.full_data);
      this.snapshotStep(profile, 'submit', { signer_name: body.signer_name, signer_role: body.signer_role, lat: body.lat, lng: body.lng });
    }
    await profile.save();
    // A2-3/U-32: typed registration uploads become per-document KYC rows, so each submitted
    // file carries its own review status from the moment of submission.
    await this.createKycDocumentRows(user, profile);
    // These are required review artifacts. Fail visibly rather than leaving a
    // pending profile that cannot be found by moderation or contract review.
    await this.mirrorToModerationQueue(user, profile);
    await this.generateAndStoreContract(user, profile, prepared);
    // 19.3: look the SCFHS licence up now so the reviewing admin sees the answer; submitting approves nobody.
    await this.scfhs.recordAtSubmission(profile.toObject()).catch(() => null);
    this.bus.emit({ type: 'provider.submitted_for_review', entity_type: 'provider', entity_id: profile.id, actor_account_id: user.id, actor_role: 'provider', meta: { type: profile.type } }).catch(() => null);
    return profile.toObject();
  }

  /**
   * A2-3/U-32: create provider_documents rows from the profile's TYPED registration uploads.
   * Registration documents used to persist only as the untyped license_documents URL array on
   * the onboarding profile, so per-document review status did not exist for submitted files
   * and the KYC `missing` list kept showing every required document as missing until the
   * provider re-uploaded it in Certificates. Positional typing of the untyped array was
   * rejected as unsound (wizards compact it with filter(Boolean); wizard order ≠ required
   * order) — only entries the wizard explicitly typed become rows. Legacy profiles without
   * the typed array get no rows here; they gain rows on resubmission or via Certificates.
   * Idempotent: a live (non-rejected/superseded) row for (account, doc_type) is kept; a
   * pending/needs-replacement row pointing at a different storage object is re-pointed,
   * mirroring uploadDocument's replace semantics. Entries whose doc_type is not a real
   * ProviderDocumentType, or whose storage object does not exist / is not the user's, are
   * skipped — a row is never fabricated.
   */
  private async createKycDocumentRows(user: any, profile: any): Promise<void> {
    const typed: Array<{ doc_type?: unknown; storage_id?: unknown }> =
      Array.isArray((profile as any).license_documents_typed) ? (profile as any).license_documents_typed : [];
    if (!typed.length) return;
    const { ProviderDocumentType } = await import('../provider/provider.enums');
    const validTypes = new Set<string>(Object.values(ProviderDocumentType));
    const db = this.providerModel.db;
    const docsCol = db.collection('provider_documents');
    const storageCol = db.collection('storage_objects');
    const now = new Date();
    for (const entry of typed) {
      const docType = String(entry?.doc_type || '');
      const storageId = String(entry?.storage_id || '');
      if (!validTypes.has(docType) || !storageId) continue;
      const stored = await storageCol.findOne({ id: storageId } as any).catch(() => null);
      if (!stored || (stored.owner_id && stored.owner_id !== user.id)) continue;
      const existing = await docsCol.find({ account_id: user.id, doc_type: docType } as any).sort({ createdAt: -1 }).limit(1).toArray();
      const row = existing[0];
      if (row && !['rejected', 'superseded'].includes(String(row.review_status))) {
        if (row.storage_object_id !== storageId && ['pending', 'needs_replacement'].includes(String(row.review_status))) {
          await docsCol.updateOne({ id: row.id } as any, { $set: { storage_object_id: storageId, updatedAt: now } });
        }
        continue;
      }
      await docsCol.insertOne({
        id: uuidv4(), account_id: user.id, doc_type: docType, storage_object_id: storageId,
        review_status: 'pending', createdAt: now, updatedAt: now,
      } as any);
    }
  }

  /** The agreement text and acceptance, and the clean signature, a contract is made from (typed errors when either is missing). */
  private async prepareContract(user: any, signatureUrl?: string | null) {
    const agreement = await this.contracts.loadAgreement(user.id);
    const signature = await this.contracts.resolveSignature(signatureUrl);
    return { agreement, signature };
  }

  /**
   * Make the signed contract PDFs and store them as a NEW version of this provider's contract. The Arabic PDF is always made; the
   * English PDF when the accepted agreement has an English text. Rows in `provider_contracts` are only ever inserted: a
   * re-submission (after a change request, say) adds version N+1 and the earlier signed PDFs stay as they were. A copy is e-mailed.
   */
  private async generateAndStoreContract(user: any, profile: ProviderProfileDocument, prepared: { agreement: ContractAgreement; signature: ContractSignature }) {
    const fullUser: any = await this.userModel.findOne({ id: user.id }).lean();
    const col = this.providerModel.db.collection('provider_contracts');
    const versionNo = (await col.countDocuments({ profile_id: profile.id })) + 1;
    const id = uuidv4();
    const signedAt = new Date();
    const { agreement, signature } = prepared;
    const party = {
      profileId: profile.id,
      accountId: (profile as any).account_id || null,
      userId: user.id,
      providerType: profile.type,
      nameAr: (profile as any).name_ar,
      nameEn: (profile as any).name_en,
      licenseNumber: (profile as any).license_number || (profile as any).moh_license_number || (profile as any).scfhs_license_number || (profile as any).sfda_license_number,
      crNumber: (profile as any).cr_number,
      city: (profile as any).city,
      signerName: (profile as any).signer_name,
      signerRole: (profile as any).signer_role,
      signatureUrl: (profile as any).signature_url,
      email: fullUser?.email,
      phone: fullUser?.phone,
      accountName: fullUser?.full_name,
    };
    const meta = { contractId: id, versionNo, signedAt };
    const ar = await this.contracts.generate(party, agreement, signature, meta, 'ar');
    const en = String(agreement.policy.content_en || '').trim() ? await this.contracts.generate(party, agreement, signature, meta, 'en') : null;
    await col.insertOne({
      id,
      profile_id: profile.id,
      account_id: (profile as any).account_id || null,
      user_id: user.id,
      provider_type: profile.type,
      version_no: versionNo,
      status: 'signed',
      // what was signed: the agreement version and the text hashes, and the acceptance row (who, when, IP, device) it rests on
      policy_key: agreement.policy.key,
      policy_version: agreement.policy.version,
      policy_content_sha256_ar: agreement.policy.content_sha256_ar,
      policy_content_sha256_en: agreement.policy.content_sha256_en,
      acceptance_id: agreement.acceptance.id,
      accepted_at: agreement.acceptance.accepted_at,
      accepted_ip: agreement.acceptance.ip,
      accepted_device: agreement.acceptance.device,
      signer_name: (profile as any).signer_name || null,
      signer_role: (profile as any).signer_role || null,
      signed_at: signedAt,
      signature_url: (profile as any).signature_url || null,
      signature_sha256: signature.sha256,
      languages: en ? ['ar', 'en'] : ['ar'],
      pdf_base64: ar.pdf.toString('base64'),
      sha256: ar.sha256, // the full SHA-256 of the stored Arabic bytes
      size_bytes: ar.pdf.length,
      pdf_en_base64: en ? en.pdf.toString('base64') : null,
      sha256_en: en ? en.sha256 : null,
      size_bytes_en: en ? en.pdf.length : null,
      createdAt: signedAt,
    } as any);
    await this.emailContractCopy(id, versionNo, fullUser?.email, [{ lang: 'ar' as ContractLang, pdf: ar.pdf }, ...(en ? [{ lang: 'en' as ContractLang, pdf: en.pdf }] : [])]);
  }

  /**
   * E-mail the signed PDFs to the provider after signing. A failed send never undoes the signing (the contract is stored and the
   * provider can open it in the app); the outcome is written to `provider_contract_emails` either way.
   */
  private async emailContractCopy(contractId: string, versionNo: number, to: string | undefined, files: Array<{ lang: ContractLang; pdf: Buffer }>) {
    const log = this.providerModel.db.collection('provider_contract_emails');
    const at = new Date();
    let ok = false; let error: string | null = null; let provider: string | null = null;
    try {
      if (!to) throw new Error('no_email_on_file');
      if (!this.mail) throw new Error('mailer_unavailable');
      const res = await this.mail.sendWithAttachment({
        to,
        subject: 'نسخة من عقد الشراكة الموقّع — Your signed partnership contract',
        text: 'مرفق نسخة PDF من عقد الشراكة الذي وقّعته مع منصة نبض. A PDF copy of the partnership contract you signed with Nabd is attached.',
        html: '<p dir="rtl">مرفق نسخة PDF من عقد الشراكة الذي وقّعته مع منصة نبض. تجدها أيضاً في التطبيق ضمن الإعدادات.</p><p dir="ltr">A PDF copy of the partnership contract you signed with Nabd is attached. You can also open it in the app under Settings.</p>',
        attachments: files.map((f) => ({ filename: `nabd-contract-v${versionNo}-${f.lang}.pdf`, content: f.pdf, contentType: 'application/pdf' })),
      });
      ok = !!res?.ok; provider = res?.provider ?? null; error = res?.ok ? null : (res?.error ?? 'mail_failed');
    } catch (e: any) {
      error = String(e?.message || e);
    }
    await log.insertOne({ contract_id: contractId, version_no: versionNo, to: to || null, ok, provider, error, languages: files.map((f) => f.lang), at } as any).catch(() => undefined);
  }

  /** The newest signed contract of a provider, found by user, account or profile id (older rows predate versions). */
  private async latestContract(filter: Record<string, unknown>): Promise<any | null> {
    const rows = await this.providerModel.db.collection('provider_contracts').find(filter as any).sort({ createdAt: -1 }).limit(1).toArray();
    return rows[0] ?? null;
  }

  /** The signer's own newest contract. There is no switch that hides it: the provider can always read what they signed. */
  async getContractForOwner(user: any) {
    const c = await this.latestContract({ user_id: user.id });
    if (!c) throw new NotFoundException('contract_not_generated');
    return c;
  }

  /** Admin-side contract — by account id or profile id; the newest version, with the list of every version's metadata. */
  async getContractForAdmin(accountOrProfileId: string) {
    const filter = { $or: [{ account_id: accountOrProfileId }, { profile_id: accountOrProfileId }] };
    const c = await this.latestContract(filter);
    if (!c) throw new NotFoundException('contract_not_generated');
    const versions = (await this.providerModel.db.collection('provider_contracts').find(filter as any).project({ _id: 0, id: 1, version_no: 1, sha256: 1, sha256_en: 1, policy_version: 1, signed_at: 1, createdAt: 1, languages: 1 }).sort({ createdAt: -1 }).limit(50).toArray());
    return { ...c, versions };
  }

  /** The PDF of one language of a stored contract (Arabic by default); the English one only when the agreement had an English text. */
  contractPdf(c: any, lang?: string): { pdf_base64: string; sha256: string; language: ContractLang } {
    if (lang === 'en') {
      if (!c.pdf_en_base64) throw new NotFoundException('contract_language_unavailable');
      return { pdf_base64: c.pdf_en_base64, sha256: c.sha256_en, language: 'en' };
    }
    return { pdf_base64: c.pdf_base64, sha256: c.sha256, language: 'ar' };
  }

  /** The facts of the newest contract without the PDF: who signed, when, the version, the acceptance, the hashes and every version. */
  async getContractMeta(accountOrProfileId: string) {
    const { pdf_base64, pdf_en_base64, _id, signature_url, ...c } = await this.getContractForAdmin(accountOrProfileId);
    return c;
  }

  /**
   * Bridge: onboarding submissions live in the common provider_profiles collection,
   * while the admin moderation queue reads provider_accounts. Mirror every submission
   * into provider_accounts (status pending_admin_approval) so the contract, signature,
   * documents and bank data actually reach the admin review screen.
   */
  private async mirrorToModerationQueue(user: any, profile: ProviderProfileDocument) {
    const fullUser = await this.userModel.findOne({ id: user.id }).lean();
    const email = (fullUser?.email || '').toLowerCase().trim();
    if (!email) return; // account schema requires a unique email; OTP flow guarantees one
    const accounts = this.providerModel.db.collection('provider_accounts');
    const typeMap: Record<string, string> = { lab: 'laboratory' };
    const ptype = typeMap[profile.type] || profile.type;
    const now = new Date();
    const existing = await accounts.findOne({ email });
    const uAny = fullUser as any;
    const displayNameAr = (profile as any).name_ar || (profile as any).steps_snapshot?.full_data?.nameAr || uAny?.full_name || uAny?.name || null;
    const displayNameEn = (profile as any).name_en || (profile as any).steps_snapshot?.full_data?.nameEn || null;
    const legalName = (profile as any).legal_name || (profile as any).steps_snapshot?.full_data?.legalName || uAny?.full_name || uAny?.name || null;
    const onboardingMeta = {
      source: 'provider_onboarding',
      profile_id: profile.id,
      signature_url: profile.signature_url || null,
      signer_name: profile.signer_name || null,
      signer_role: profile.signer_role || null,
      submitted_at: now,
      full_data: (profile as any).steps_snapshot?.full_data || null,
    };
    if (!existing) {
      // P2.1 single provider identity: the business record shares the login
      // identity id (provider_accounts.id = users.id) and ALWAYS stores
      // user_id, so findOne({user_id}) can never miss. P3.0b: no password is
      // copied — /provider/auth/login verifies against users.password_hash.
      const accountId = user.id;
      await accounts.insertOne({
        // EG-8: raw insert bypasses the plugin. The provider binds to the
        // wizard identity's stamp when it has one, else this request's
        // resolution — never a draft market (see account-market-stamp.ts).
        ...preservedOrCreationStamp(fullUser as any),
        id: accountId,
        user_id: user.id,
        email,
        phone_e164: fullUser?.phone,
        provider_type: ptype,
        display_name_ar: displayNameAr,
        display_name_en: displayNameEn,
        legal_name: legalName,
        status: 'pending_admin_approval',
        email_verified: true,
        email_verified_at: now,
        failed_login_attempts: 0,
        status_history: [{ from: null, to: 'pending_admin_approval', by_user_id: user.id, by_role: 'provider', at: now, note: 'onboarding submitted' }],
        onboarding_progress: onboardingMeta,
        createdAt: now,
        updatedAt: now,
      });
      profile.account_id = accountId;
    } else {
      const current = existing.status;
      if (current !== 'approved' && current !== 'suspended') {
        await accounts.updateOne({ id: existing.id }, {
          $set: {
            // EG-8: fill a missing market stamp on resubmit (identity stamp
            // first, then this resolution); an existing binding is preserved.
            ...preservedOrCreationStamp({
              market_id: existing.market_id ?? (fullUser as any)?.market_id,
              operator_id: existing.operator_id ?? (fullUser as any)?.operator_id,
            }),
            // Backfill the 1:1 link for pre-P2.1 mirrored rows (credential stays on users, P3.0b).
            user_id: user.id,
            provider_type: ptype,
            display_name_ar: displayNameAr || existing.display_name_ar,
            display_name_en: displayNameEn || existing.display_name_en,
            legal_name: legalName || existing.legal_name,
            status: 'pending_admin_approval',
            email_verified: true,
            onboarding_progress: onboardingMeta,
            updatedAt: now,
          },
          // A resubmitted application no longer carries the old reviewer reason (the status history keeps it).
          $unset: { rejection_reason: '' },
          $push: { status_history: { from: current, to: 'pending_admin_approval', by_user_id: user.id, by_role: 'provider', at: now, note: 'onboarding resubmitted' } } as any,
        });
      } else {
        await accounts.updateOne({ id: existing.id }, { $set: { onboarding_progress: onboardingMeta, updatedAt: now } });
      }
      profile.account_id = existing.id;
    }
    // The registration IBAN becomes the bank row the admin reviews (approve-bank / reject-bank act on it).
    await syncBankRow(this.providerModel.db, profile.account_id as string, bankRowFromProfile(profile.toObject()), () => uuidv4(), now);
    await profile.save();
  }

  async getProgress(user: any) {
    const profile = await this.providerModel.findOne({ user_id: user.id }, { _id: 0, __v: 0 });
    if (!profile) return { started: false };
    // provider-journeys#24: the reviewer's written reason ("request changes", reject, suspend) lives on the moderation
    // account's status history, not on the profile; the status screen shows it (accountStatus reasonFromProgress).
    const account: any = await this.providerModel.db.collection('provider_accounts')
      .findOne({ $or: [{ id: user.id }, { user_id: user.id }] }, { projection: { _id: 0, status: 1, status_history: 1 } })
      .catch(() => null);
    const reviewed = ['needs_changes', 'rejected', 'suspended'].includes(String(account?.status || ''));
    const last = reviewed ? [...(account?.status_history || [])].reverse().find((h: any) => h?.to === account.status) : null;
    const note = typeof last?.note === 'string' && last.note.trim() ? last.note.trim() : undefined;
    return { started: true, ...profile.toObject(), ...(reviewed ? { review_status: account.status } : {}), ...(note ? { review_note: note, review_note_at: last.at } : {}) };
  }

  /**
   * UNIFIED SEARCH: query providers by service intent, not by name.
   * Searches across providers + their catalog services + capability blocks.
   */
  async unifiedSearch(q: { service?: string; type?: ProviderType; city?: string; home_visit?: boolean; insurance?: string; insurance_class?: string }) {
    // Owner model 2026-12-11 (platform-only): a provider is shown to
    // patients only after admin licence review — active alone was never
    // enough (an unreviewed or lapsed profile with status active leaked
    // into this public search). Same public gate as care discovery.
    const filter: any = {
      status: ProviderStatus.ACTIVE,
      public_eligibility: true,
      medical_review_status: 'approved',
      license_verified: true,
      license_expiry_date: { $not: { $lte: new Date() } },
    };
    if (q.type) filter.type = q.type;
    if (q.city) filter.city = q.city;
    if (q.home_visit === true) filter.home_visit_supported = true;
    // Insurance is display-only: match the insurers/plan families the
    // provider says they contract with; never an eligibility promise.
    const insuranceFilter = insuranceDisplayFilter(q.insurance, q.insurance_class);
    if (insuranceFilter) filter.$and = [insuranceFilter];
    if (q.service) {
      const re = new RegExp(escapeRegex(String(q.service)), 'i');
      filter.$or = [
        { name_ar: re },
        { name_en: re },
        { specialty: re },
        { sub_specialties: re },
        { test_categories: re },
        { equipment_list: re },
        { 'doctors_roster.specialty': re },
        { 'doctors_roster.name': re },
        { 'nursing_services.name_ar': re },
        { 'nursing_services.name_en': re },
      ];
    }
    const list = await this.providerModel.find(filter, PROVIDER_PUBLIC_PROJECTION).sort({ rating: -1 }).limit(80).lean();
    return list.map((p: any) => ({
      ...p,
      insurance_display: insuranceDisplayOf(p),
      matched_capabilities: this.summarizeCaps(p, q.service),
    }));
  }

  private summarizeCaps(p: any, query?: string): string[] {
    const out: string[] = [];
    const test = (s?: string) => !query || (s && s.toLowerCase().includes(query.toLowerCase()));
    if (p.specialty && test(p.specialty)) out.push(`specialty:${p.specialty}`);
    for (const cat of p.test_categories || []) if (test(cat)) out.push(`test:${cat}`);
    for (const eq of p.equipment_list || []) if (test(eq)) out.push(`equipment:${eq}`);
    for (const d of p.doctors_roster || []) if (test(d.name) || test(d.specialty)) out.push(`doctor:${d.name}`);
    for (const ns of p.nursing_services || []) if (test(ns.name_ar) || test(ns.name_en)) out.push(`nursing:${ns.name_ar}`);
    return out;
  }
}

@Controller('provider-onboarding')
export class ProviderOnboardingController {
  constructor(private svc: ProviderOnboardingService) {}

  @Public() @Post('start')
  start(@Body() b: StartDto) { return this.svc.start(b); }

  /** The registration form for this market and provider type, as data (the market comes from the server-resolved MarketContext; SA when none). */
  @Public() @Get('field-set')
  fieldSet(@Query() q: FieldSetQueryDto) {
    const ctx = currentMarketContext();
    const market = ctx?.market_id ?? 'SA';
    const set = onboardingFieldSet(market, q.type);
    if (!set) throw new NotFoundException('onboarding_field_set_not_found');
    return { market_id: market, provider_type: q.type, fields: set.fields, licence_types: licenceTypesFor(market, q.type) };
  }

  @UseGuards(JwtAuthGuard) @Get('my-profile')
  myProfile(@CurrentUser() u: any) { return this.svc.getMyProfile(u); }

  @UseGuards(JwtAuthGuard) @Post('step2')
  @SelfService()
  step2(@CurrentUser() u: any, @Body() b: Step2Dto) { return this.svc.step2(u, b); }

  @UseGuards(JwtAuthGuard) @Post('step3')
  @SelfService()
  step3(@CurrentUser() u: any, @Body() b: Step3Dto) { return this.svc.step3(u, b); }

  @UseGuards(JwtAuthGuard) @Post('submit')
  @SelfService()
  submit(@CurrentUser() u: any, @Body() b: SubmitDto) { return this.svc.submit(u, b); }

  @UseGuards(JwtAuthGuard) @Get('progress')
  progress(@CurrentUser() u: any) { return this.svc.getProgress(u); }

  /** The signer reads their own newest contract, any time. `?lang=en` for the English PDF when the agreement has one. */
  @UseGuards(JwtAuthGuard) @Get('contract')
  async myContract(@CurrentUser() u: any, @Query('lang') lang?: string) {
    const c = await this.svc.getContractForOwner(u);
    return {
      ...this.svc.contractPdf(c, lang), generated_at: c.createdAt, signed_at: c.signed_at ?? null, version_no: c.version_no ?? null,
      policy_version: c.policy_version ?? null, languages: c.languages ?? ['ar'],
    };
  }

  /** Admin: the stored signed contract (newest version) for a moderation account or profile, with the version list. */
  @RequirePermissions(Permission.FACILITY_READ)
  @UseGuards(JwtAuthGuard) @Get('admin/contracts/:id')
  @Roles(UserRole.ADMIN)
  async adminContract(@CurrentUser() u: any, @Param('id') id: string, @Query('lang') lang?: string) {
    if (u.role !== 'admin' && u.role !== 'super_admin') throw new ForbiddenException('admin only');
    const c = await this.svc.getContractForAdmin(id);
    return {
      ...this.svc.contractPdf(c, lang), generated_at: c.createdAt, signed_at: c.signed_at ?? null, version_no: c.version_no ?? null,
      policy_version: c.policy_version ?? null, accepted_at: c.accepted_at ?? null, accepted_ip: c.accepted_ip ?? null, accepted_device: c.accepted_device ?? null,
      signer_name: c.signer_name, signer_role: c.signer_role, languages: c.languages ?? ['ar'], versions: c.versions,
    };
  }

  /** Admin: the same facts without the PDF (the provider page shows them as soon as it opens). */
  @RequirePermissions(Permission.FACILITY_READ)
  @UseGuards(JwtAuthGuard) @Get('admin/contracts/:id/meta')
  @Roles(UserRole.ADMIN)
  async adminContractMeta(@CurrentUser() u: any, @Param('id') id: string) {
    if (u.role !== 'admin' && u.role !== 'super_admin') throw new ForbiddenException('admin only');
    return this.svc.getContractMeta(id);
  }
}

@Controller('search')
export class UnifiedSearchController {
  constructor(private svc: ProviderOnboardingService) {}

  @Public() @Get('providers')
  search(@Query() q: any) {
    return this.svc.unifiedSearch({
      service: q.service || q.q,
      type: q.type,
      city: q.city,
      home_visit: q.home_visit === 'true' || q.home_visit === '1',
      insurance: q.insurance,
      insurance_class: q.insurance_class,
    });
  }
}

@Module({
  imports: [ScfhsLicenseModule, MailModule, MongooseModule.forFeature([
    { name: 'User', schema: UserSchema },
    { name: 'ProviderProfile', schema: ProviderProfileSchema },
  ])],
  controllers: [ProviderOnboardingController, UnifiedSearchController],
  providers: [ProviderOnboardingService, ContractPdfService],
  exports: [ProviderOnboardingService],
})
export class ProviderOnboardingModule {}
