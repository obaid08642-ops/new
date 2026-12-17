import { splitCredentialPatch, changedCredentials, PROOF_DOC_TYPES } from '../credential-changes';
import { stampMarketFields } from '../../markets/market-scope';
import type { CredentialField } from '../credential-changes';
import { Injectable, BadRequestException, NotFoundException, ForbiddenException, Inject } from '@nestjs/common';
import { Model, Connection } from 'mongoose';
import { InjectConnection } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { v4 as uuidv4 } from 'uuid';
import { assertNursingDelta } from '../../../common/nursing-price';
import { ProviderAccount, ProviderProfile, ProviderDocument, ProviderBankAccount, ProviderAuditLog, DocumentReviewStatus, BankReviewStatus, SAUDI_BANKS } from '../schemas';
import { ProviderAccountStatus, ProviderDocumentType, PROVIDER_STATUS_TRANSITIONS, REQUIRED_DOCS_BY_PROVIDER_TYPE, HOSPITAL_SUB_MODULES, ProviderType, normalizeProviderType } from '../provider.enums';
import { StorageService } from '../../storage/storage.module';
import { ProviderAccountRepository } from "./repositories/provideraccount.repository";
import { ProviderAccountProfileRepository } from "./repositories/provideraccountprofile.repository";
import { ProviderDocumentRepository } from "./repositories/providerdocument.repository";
import { ProviderBankAccountRepository } from "./repositories/providerbankaccount.repository";
import { ProviderAuditLogRepository } from "./repositories/providerauditlog.repository";
import { DEFAULT_PHONE_DIAL } from '../../../common/market-defaults';
import { normalizeEducation, normalizeProcedures, assertFollowUp } from '../../provider-onboarding/doctor-profile-fields';

function validateIban(iban: string) {
  if (!iban) return false;
  const clean = iban.replace(/\s+/g, '').toUpperCase();
  if (!/^SA\d{22}$/.test(clean)) return false;
  return clean;
}

@Injectable()
export class ProviderProfileService {
  constructor(
    @Inject('ProviderAccountRepository') private accounts: ProviderAccountRepository,
    @Inject('ProviderAccountProfileRepository') private profiles: ProviderAccountProfileRepository,
    @Inject('ProviderDocumentRepository') private docs: ProviderDocumentRepository,
    @Inject('ProviderBankAccountRepository') private banks: ProviderBankAccountRepository,
    @Inject('ProviderAuditLogRepository') private audit: ProviderAuditLogRepository,
    @InjectConnection() private readonly connection: Connection,
    private readonly storage: StorageService,
    private readonly events: EventEmitter2,
  ) {}

  // ===================== PROFILE =====================
  async getProfile(user: any) {
    const p = await this.profiles.findOne({ account_id: user.id }, { _id: 0, __v: 0 });
    if (!p) throw new NotFoundException();
    // credential changes waiting for review, so the app can mark those fields "pending review"
    const pending: any = await this.connection.collection('provider_deltas').findOne(
      { provider_id: { $eq: user.id }, target: 'credentials', status: 'pending' },
      { sort: { createdAt: -1 }, projection: { _id: 0, id: 1, requested_changes: 1, createdAt: 1 } },
    );
    const obj = typeof (p as any).toObject === 'function' ? (p as any).toObject() : p;
    return { ...obj, pending_credentials: pending ? { delta_id: pending.id, fields: pending.requested_changes ?? {}, requested_at: pending.createdAt } : null };
  }

  async updateProfile(user: any, patchIn: any) {
    let patch = patchIn;
    const allowed = ['display_name_ar', 'display_name_en', 'legal_name', 'description_ar', 'description_en', 'commercial_registration_number', 'tax_number', 'established_year', 'years_of_experience', 'website', 'social', 'address', 'geo', 'has_own_delivery', 'use_platform_delivery', 'delivery_fee', 'estimated_delivery_minutes', 'profile_image_id', 'cover_image_id', 'clinic_images', 'public_eligibility', 'enabled_modules', 'delivery_mode', 'max_delivery_radius_km', 'estimated_delivery_time', 'sub_specialties'];
    // Credential fields never take the direct path: they become a pending, reviewed change (credential-changes.ts).
    const { credentials, rest } = splitCredentialPatch(patch ?? {});
    patch = rest;
    const set: any = {};
    for (const k of allowed) if (patch[k] !== undefined) set[k] = patch[k];
    // D-2: doctor-only profile fields (education, procedures, follow-up pricing). Onboarding
    // step 3 stores them, but this PATCH never accepted them, so they stayed empty for every
    // doctor who registered in the app. Normalized with the onboarding validators and carried
    // through the same governed 'profile' delta as every other non-credential field.
    if (patch.education !== undefined || patch.procedures !== undefined || patch.follow_up_price !== undefined || patch.follow_up_window_days !== undefined) {
      const prof: any = await this.profiles.findOne({ account_id: user.id });
      if (!prof || prof.provider_type !== ProviderType.DOCTOR) throw new BadRequestException('doctor_profile_fields_require_a_doctor');
      if (patch.education !== undefined) set.education = normalizeEducation(patch.education);
      if (patch.procedures !== undefined) set.procedures = normalizeProcedures(patch.procedures);
      assertFollowUp(patch.follow_up_price, patch.follow_up_window_days);
      if (patch.follow_up_price !== undefined) set.follow_up_price = patch.follow_up_price;
      if (patch.follow_up_window_days !== undefined) set.follow_up_window_days = patch.follow_up_window_days;
    }
    if (set.enabled_modules) {
      const p = await this.profiles.findOne({ account_id: user.id });
      if (p && p.provider_type !== ProviderType.HOSPITAL && p.provider_type !== ProviderType.CLINIC) throw new BadRequestException('enabled_modules only allowed for hospitals/clinics');
      set.enabled_modules = (set.enabled_modules as string[]).filter((m) => (HOSPITAL_SUB_MODULES as readonly string[]).includes(m));
    }
    const credentialDelta = Object.keys(credentials).length ? await this.requestCredentialChange(user, credentials) : null;
    if (!Object.keys(set).length) {
      if (credentialDelta) return credentialDelta;
      throw new BadRequestException('no profile changes provided');
    }
    // Governance: profile changes stay draft until admin approves; live values untouched.
    const res = await this.requestChange(user, 'profile', set);
    return credentialDelta ? { ...res, credentials_pending: credentialDelta.credentials_pending, credentials_delta_id: credentialDelta.data.id } : res;
  }

  /**
   * A credential change (specialty, degree, licence number, licence expiry): a pending delta with the old and new values and the
   * proof the provider uploaded. Only fields that differ from the live profile are sent; a newer request replaces an older pending one.
   */
  async requestCredentialChange(user: any, input: Partial<Record<CredentialField, unknown>>) {
    const live: any = await this.connection.collection('provider_profiles').findOne({ account_id: { $eq: user.id } });
    const { next, previous } = changedCredentials(input, live);
    const fields = Object.keys(next);
    if (!fields.length) throw new BadRequestException('no_credential_change');
    const proof: any[] = [];
    const seen = new Set<string>();
    for (const f of fields as CredentialField[]) {
      for (const docType of PROOF_DOC_TYPES[f]) {
        if (seen.has(docType)) break;
        const d: any = await this.connection.collection('provider_documents').findOne(
          { account_id: { $eq: user.id }, doc_type: { $eq: docType }, review_status: { $ne: 'rejected' } },
          { sort: { createdAt: -1 }, projection: { _id: 0, id: 1, doc_type: 1, storage_object_id: 1, review_status: 1 } },
        );
        if (d) { seen.add(docType); proof.push({ document_id: d.id, doc_type: d.doc_type, storage_object_id: d.storage_object_id ?? null, review_status: d.review_status ?? null }); break; }
      }
    }
    const now = new Date();
    await this.connection.collection('provider_deltas').updateMany(
      { provider_id: { $eq: user.id }, target: 'credentials', status: 'pending' },
      { $set: { status: 'superseded', updatedAt: now } },
    );
    const delta = {
      id: uuidv4(), provider_id: user.id, target: 'credentials', kind: 'credentials',
      summary: `credentials: ${fields.join(', ')}`,
      requested_changes: next, old_values: previous, proof,
      status: 'pending', createdAt: now, updatedAt: now,
    };
    await this.connection.collection('provider_deltas').insertOne({ ...stampMarketFields(delta), ...delta } as any);
    await this.audit.create({ provider_account_id: user.id, actor_id: user.id, actor_role: 'provider', action: 'delta.submitted', after: { target: 'credentials', fields } });
    return { ok: true, message: 'credentials_pending_review', pending_review: true, credentials_pending: fields, data: { id: delta.id, status: 'pending', target: 'credentials' } };
  }

  private computeCompleteness(p: ProviderProfile): number {
    const checks = [!!p.display_name_ar, !!p.display_name_en, !!p.description_ar, !!(p.phones && p.phones.length), !!p.address?.city, !!p.geo?.lat, !!p.commercial_registration_number || !!p.medical_license_number];
    const pct = (checks.filter(Boolean).length / checks.length) * 100;
    return Math.round(pct);
  }

  // phones[]
  async addPhone(user: any, phone: any) {
    if (!phone?.number || !phone?.type) throw new BadRequestException('type and number required');
    if (!['mobile', 'whatsapp', 'landline', 'emergency'].includes(phone.type)) throw new BadRequestException('invalid phone.type');
    const p = await this.profiles.findOne({ account_id: user.id });
    if (!p) throw new NotFoundException();
    if ((p.phones || []).length >= 5) throw new BadRequestException('max 5 phones per provider');
    const id = require('uuid').v4();
    const isPrimary = !(p.phones || []).length || !!phone.is_primary;
    if (isPrimary) for (const ph of (p.phones || [])) (ph as any).is_primary = false;
    p.phones.push({ id, type: phone.type, country_code: phone.country_code || DEFAULT_PHONE_DIAL, number: phone.number, is_primary: isPrimary, verified: false });
    await p.save();
    await this.audit.create({ provider_account_id: user.id, actor_id: user.id, actor_role: 'provider', action: 'profile.phone_added', after: { id, type: phone.type } });
    return p;
  }

  async removePhone(user: any, phone_id: string) {
    const p = await this.profiles.findOne({ account_id: user.id });
    if (!p) throw new NotFoundException();
    const before = (p.phones || []).length;
    p.phones = (p.phones || []).filter((x: any) => x.id !== phone_id);
    if (p.phones.length === before) throw new NotFoundException('phone');
    if (p.phones.length && !p.phones.some((x: any) => x.is_primary)) (p.phones[0] as any).is_primary = true;
    await p.save();
    return p;
  }

  // ===================== DOCUMENTS (KYC) =====================
  async uploadDocument(user: any, body: any) {
    if (!body?.doc_type || !Object.values(ProviderDocumentType).includes(body.doc_type)) throw new BadRequestException('invalid doc_type');
    if (!body?.file?.data_base64 || !body?.file?.mime) throw new BadRequestException('file required');
    // KYC artifacts are retained only in the private object store selected by
    // server policy; neither client nor this business route chooses a CDN target.
    const sto = await this.storage.upload({ owner_account_id: user.id, owner_kind: 'provider_account', mime: body.file.mime, data_base64: body.file.data_base64, original_name: body.file.original_name || body.doc_type, target: 'r2', defer_ok: true });
    // delete previous PENDING/NEEDS_REPLACEMENT of same type? keep history but mark prior as superseded by leaving them.
    const existing = await this.docs.findOne({ account_id: user.id, doc_type: body.doc_type, review_status: { $in: [DocumentReviewStatus.PENDING, DocumentReviewStatus.NEEDS_REPLACEMENT, DocumentReviewStatus.UNDER_REVIEW] } });
    if (existing) {
      const supersededId = (existing as any).storage_object_id;
      existing.storage_object_id = sto.id;
      existing.doc_number = body.doc_number;
      existing.issuer = body.issuer;
      existing.issued_date = body.issued_date ? new Date(body.issued_date) : undefined as any;
      existing.expiry_date = body.expiry_date ? new Date(body.expiry_date) : undefined as any;
      existing.review_status = DocumentReviewStatus.PENDING;
      existing.reviewer_id = undefined as any; existing.reviewer_note = undefined as any; existing.reviewed_at = undefined as any;
      await existing.save();
      await this.audit.create({ provider_account_id: user.id, actor_id: user.id, actor_role: 'provider', action: 'kyc.document_replaced', after: { doc_type: body.doc_type, id: existing.id } });
      // Retire the superseded object so it does not leak in storage.
      if (supersededId) {
        try {
          const old: any = await this.connection.collection('storage_objects').findOne({ id: supersededId });
          const url = old?.external_url || old?.url || null;
          if (url) this.events.emit('storage.delete_by_url', { url });
        } catch { /* best-effort cleanup */ }
      }
      return existing;
    }
    const doc = await this.docs.create({ account_id: user.id, doc_type: body.doc_type, storage_object_id: sto.id, doc_number: body.doc_number, issuer: body.issuer, issued_date: body.issued_date ? new Date(body.issued_date) : undefined, expiry_date: body.expiry_date ? new Date(body.expiry_date) : undefined });
    await this.audit.create({ provider_account_id: user.id, actor_id: user.id, actor_role: 'provider', action: 'kyc.document_uploaded', after: { doc_type: body.doc_type, id: doc.id } });
    return doc;
  }

  /**
   * The documents the admin asked this provider to replace (rejected, or flagged "needs replacement"): the type, the reason the admin wrote and the status, nothing else. No file id, URL or number:
   * the old rejected file is not shown again (lead 2026-11-17). Open to a rejected / sent-back account through the central gate (auth.guard.ts), so it must stay this narrow.
   */
  async listReplacementDocuments(user: any) {
    const rows: any[] = await this.docs.find(
      { account_id: user.id, review_status: { $in: [DocumentReviewStatus.NEEDS_REPLACEMENT, DocumentReviewStatus.REJECTED] } },
      { _id: 0, doc_type: 1, reviewer_note: 1, review_status: 1, reviewed_at: 1 },
    ).sort({ createdAt: -1 }).lean();
    return { documents: rows.map((d) => ({ doc_type: d.doc_type, reason: d.reviewer_note ?? null, status: d.review_status, reviewed_at: d.reviewed_at ?? null })) };
  }

  async listDocuments(user: any) {
    const docs = await this.docs.find({ account_id: user.id }, { _id: 0, __v: 0 }).sort({ createdAt: -1 });
    const a = await this.accounts.findOne({ id: user.id });
    // P2.4: missing account is a 404 (never a 500 from dereferencing null).
    if (!a) throw new NotFoundException('provider_account_not_found');
    // U-32c: a legacy 'lab'-spelled account resolves to the laboratory doc set, never a crash.
    const required = REQUIRED_DOCS_BY_PROVIDER_TYPE[normalizeProviderType(a.provider_type) as ProviderType] ?? [];
    const presentTypes = new Set(docs.map((d) => d.doc_type));
    const missing = required.filter((r) => !presentTypes.has(r));
    return { documents: docs, required, missing };
  }

  // ===================== BANK ACCOUNT =====================
  async upsertBank(user: any, body: any) {
    if (!body?.bank_code || !body?.holder_name || !body?.iban) throw new BadRequestException('bank_code/holder_name/iban required');
    const cleanIban = validateIban(body.iban);
    if (!cleanIban) throw new BadRequestException('invalid IBAN: must be SA followed by 22 digits');
    const bankRef = SAUDI_BANKS.find((b) => b.code === body.bank_code);
    if (!bankRef) throw new BadRequestException('unknown bank_code');
    const existing = await this.banks.findOne({ account_id: user.id });
    if (existing) {
      existing.bank_code = body.bank_code; existing.bank_name = bankRef.name_ar;
      existing.holder_name = body.holder_name; existing.iban = cleanIban;
      existing.vat_number = body.vat_number; existing.review_status = BankReviewStatus.PENDING;
      existing.reviewer_id = undefined as any; existing.reviewer_note = undefined as any;
      await existing.save();
      await this.audit.create({ provider_account_id: user.id, actor_id: user.id, actor_role: 'provider', action: 'bank.updated' });
      return existing;
    }
    const b = await this.banks.create({ account_id: user.id, bank_code: body.bank_code, bank_name: bankRef.name_ar, holder_name: body.holder_name, iban: cleanIban, vat_number: body.vat_number });
    await this.audit.create({ provider_account_id: user.id, actor_id: user.id, actor_role: 'provider', action: 'bank.created' });
    return b;
  }
  async getBank(user: any) { return this.banks.findOne({ account_id: user.id }, { _id: 0, __v: 0 }); }
  banks_list() { return SAUDI_BANKS; }

  // ===================== SUBMIT FOR APPROVAL =====================
  async submitForApproval(user: any) {
    const a = await this.accounts.findOne({ id: user.id });
    if (!a) throw new NotFoundException();
    if (!a.email_verified) throw new BadRequestException('email not verified');
    if ([ProviderAccountStatus.PENDING_ADMIN_APPROVAL, ProviderAccountStatus.UNDER_REVIEW, ProviderAccountStatus.APPROVED].includes(a.status)) {
      return { account: a.toObject(), already: true };
    }
    const profile = await this.profiles.findOne({ account_id: user.id });
    if (!profile?.display_name_ar) throw new BadRequestException('display_name_ar required');
    if (!(profile.phones || []).length) throw new BadRequestException('at least one phone is required');
    if (!profile.address?.city) throw new BadRequestException('address.city required');
    const required = REQUIRED_DOCS_BY_PROVIDER_TYPE[normalizeProviderType(a.provider_type) as ProviderType] ?? [];
    const docs = await this.docs.find({ account_id: user.id });
    const present = new Set(docs.map((d) => d.doc_type));
    const missing = required.filter((r) => !present.has(r));
    if (missing.length) throw new BadRequestException('missing documents: ' + missing.join(', '));
    const bank = await this.banks.findOne({ account_id: user.id });
    if (!bank) throw new BadRequestException('bank account required');
    // transition to PENDING_ADMIN_APPROVAL (through ONBOARDING when possible)
    if (a.status === ProviderAccountStatus.EMAIL_VERIFIED) { a.status_history.push({ from: a.status, to: ProviderAccountStatus.ONBOARDING, by_user_id: user.id, by_role: 'provider', at: new Date() }); a.status = ProviderAccountStatus.ONBOARDING; }
    a.status_history.push({ from: a.status, to: ProviderAccountStatus.PENDING_ADMIN_APPROVAL, by_user_id: user.id, by_role: 'provider', at: new Date() });
    a.status = ProviderAccountStatus.PENDING_ADMIN_APPROVAL;
    a.onboarding_progress = { profile: true, location: !!profile.geo?.lat, documents: true, bank: true, submitted: true };
    await a.save();
    await this.audit.create({ provider_account_id: user.id, actor_id: user.id, actor_role: 'provider', action: 'onboarding.submitted' });
    await this.audit.create({ provider_account_id: user.id, actor_id: user.id, actor_role: 'provider', action: 'onboarding.submitted' });
    return { account: a.toObject() };
  }

  async requestChange(user: any, target: 'profile' | 'settings' | 'capability' | 'slots', payload: any) {
    const delta = {
      id: uuidv4(),
      provider_id: user.id,
      target,
      requested_changes: payload,
      status: 'pending',
      createdAt: new Date(),
      updatedAt: new Date()
    };
    await this.connection.collection('provider_deltas').insertOne({ ...stampMarketFields(delta), ...delta } as any);
    await this.audit.create({ provider_account_id: user.id, actor_id: user.id, actor_role: 'provider', action: 'delta.submitted', after: { target } });
    return { ok: true, message: 'delta_submitted', pending_review: true, data: { id: delta.id, status: 'pending', target } };
  }
  async submitDelta(user: any, body: any) {
    // Some app screens wrap the payload as { changes: {...} } — unwrap so the
    // stored requested_changes is always the flat change-set.
    const requested = (body && typeof body === 'object' && body.changes && typeof body.changes === 'object' && Object.keys(body).length <= 2)
      ? body.changes
      : (body && typeof body === 'object' && body.newData && typeof body.newData === 'object' && Object.keys(body).length <= 2)
        ? body.newData
        : body;
    if (['nurse', 'nursing', 'home_care'].includes(String(user?.role || '').toLowerCase())) assertNursingDelta(requested);   // a shape that maps to nursing_services[] (what the patient reads), prices above 0
    const delta = {
      id: uuidv4(),
      provider_id: user.id,
      requested_changes: requested,
      status: 'pending',
      createdAt: new Date(),
      updatedAt: new Date()
    };
    await this.connection.collection('provider_deltas').insertOne({ ...stampMarketFields(delta), ...delta } as any);
    await this.audit.create({ provider_account_id: user.id, actor_id: user.id, actor_role: 'provider', action: 'delta.submitted' });
    return { ok: true, message: 'delta_submitted', data: delta };
  }

  async directory() {
    const accounts = await this.accounts.model.find({ provider_type: 'doctor' as never }).limit(50).exec();
    const profiles = await this.profiles.model.find({ account_id: { $in: accounts.map(a => a.id) } }).exec();
    return accounts.map(a => {
      const p = profiles.find(pr => pr.account_id === a.id);
      return {
        id: a.id,
        name: p?.display_name_ar || p?.display_name_en || 'طبيب',
        // Real profile fields only — no fabricated specialty/hospital and no random "mutual" counts.
        spec: (p as any)?.specialty || '',
        hospital: (p as any)?.hospital || '',
      };
    });
  }
}
