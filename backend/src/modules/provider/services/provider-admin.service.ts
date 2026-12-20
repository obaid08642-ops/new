import { applyCredentialTypes } from '../credential-changes';
import { v4 as uuidv4 } from 'uuid';
import { Injectable, BadRequestException, ConflictException, NotFoundException, ForbiddenException, Inject, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Model } from 'mongoose';
import { ProviderAccount, ProviderProfile, ProviderDocument, ProviderBankAccount, ProviderAuditLog, DocumentReviewStatus, BankReviewStatus } from '../schemas';
import { ProviderAccountStatus, PROVIDER_STATUS_TRANSITIONS, REQUIRED_DOCS_BY_PROVIDER_TYPE, normalizeProviderType, ProviderType } from '../provider.enums';
import { licenceReviewProblems } from '../../../common/licence-review';
import { saudiVatGateProblems } from '../../../common/saudi-vat-gate';
import { UserRole } from '../../../common/enums';
import { isLicenceLapsed, licenceDaysLeft } from '../../../common/provider-licence';
import { ManualLicenseCheck, requiresScfhs } from '../../../common/scfhs-license';
import { ScfhsLicenseService } from './scfhs-license.service';
import { ProviderAccountRepository } from "./repositories/provideraccount.repository";
import { ProviderAccountProfileRepository } from "./repositories/provideraccountprofile.repository";
import { ProviderDocumentRepository } from "./repositories/providerdocument.repository";
import { ProviderBankAccountRepository } from "./repositories/providerbankaccount.repository";
import { ProviderAuditLogRepository } from "./repositories/providerauditlog.repository";
import { AutoEntitySeoPipelineService } from '../../events/auto-entity-seo-pipeline.service';
import { CatalogPublicationService } from '../../events/catalog-publication.service';
import { doctorSessionPriceProjection } from './doctor-session-price';

@Injectable()
export class ProviderAdminService {
  constructor(
    @Inject('ProviderAccountRepository') private accounts: ProviderAccountRepository,
    @Inject('ProviderAccountProfileRepository') private profiles: ProviderAccountProfileRepository,
    @Inject('ProviderDocumentRepository') private docs: ProviderDocumentRepository,
    @Inject('ProviderBankAccountRepository') private banks: ProviderBankAccountRepository,
    @Inject('ProviderAuditLogRepository') private audit: ProviderAuditLogRepository,
    private seoPipeline: AutoEntitySeoPipelineService,
    private events: EventEmitter2,
    private scfhs: ScfhsLicenseService,
    @Optional() private publication?: CatalogPublicationService,
  ) {}


  private assertAdmin(user: any) {
    if (!user || (user.role !== 'admin' && user.role !== 'super_admin')) {
      throw new ForbiddenException('admin only');
    }
  }

  async list(user: any, q: { status?: string; provider_type?: string; page?: number; limit?: number; search?: string }): Promise<any> {
    this.assertAdmin(user);
    const filter: any = {};
    if (q.status) filter.status = q.status === 'pending' ? ProviderAccountStatus.PENDING_ADMIN_APPROVAL : q.status;
    if (q.provider_type) filter.provider_type = q.provider_type;
    if (q.search) filter.email = new RegExp(q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const page = Math.max(1, parseInt(String(q.page || 1)));
    const limit = Math.min(100, Math.max(5, parseInt(String(q.limit || 20))));
    const [items, total] = await Promise.all([
      this.accounts.find(filter, { password_hash: 0 }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.accounts.countDocuments(filter),
    ]);
    const accountIds = items.map(i => i.id);
    const profiles = await this.profiles.find({ account_id: { $in: accountIds } }, { account_id: 1, display_name_ar: 1, display_name_en: 1, legal_name: 1 }).lean();
    const profileMap = new Map(profiles.map(p => [p.account_id, p]));
    // Onboarding submissions carry their names on the common provider profile (same collection, has user_id)
    const onboardingProfiles = await this.accounts.model.db.collection('provider_profiles')
      .find({ account_id: { $in: accountIds }, user_id: { $exists: true } }, { projection: { account_id: 1, name_ar: 1, name_en: 1 } }).toArray();
    const onboardingMap = new Map(onboardingProfiles.map((p: any) => [p.account_id, p]));
    const enrichedItems = items.map(i => {
      const p = profileMap.get(i.id);
      const o: any = onboardingMap.get(i.id);
      return {
        ...i,
        display_name_ar: (p as any)?.display_name_ar || (p as any)?.legal_name || o?.name_ar || 'مزود خدمة',
        display_name_en: (p as any)?.display_name_en || (p as any)?.legal_name || o?.name_en || o?.name_ar || 'Service Provider',
      };
    });
    return { items: enrichedItems, total, page, limit, pages: Math.ceil(total / limit) };
  }

  async detail(user: any, id: string): Promise<any> {
    this.assertAdmin(user);
    const account = await this.accounts.findOne({ id }, { password_hash: 0 });
    if (!account) throw new NotFoundException();
    const [profile, docs, bank] = await Promise.all([
      this.profiles.findOne({ account_id: id }, { _id: 0, __v: 0 }),
      this.docs.find({ account_id: id }, { _id: 0, __v: 0 }),
      this.banks.findOne({ account_id: id }, { _id: 0, __v: 0 }),
    ]);
    // Onboarding bridge: the full submission file (contract, drawn signature, signer,
    // licenses, photos, location, bank) lives on the common provider profile.
    const onboarding = await this.accounts.model.db.collection('provider_profiles').findOne(
      { account_id: id, user_id: { $exists: true } },
      { projection: { _id: 0, __v: 0 } },
    );
    return { account, profile, documents: docs, bank, onboarding: onboarding || null, licence_review: this.licenceReview(account, onboarding || profile, docs) };
  }

  /**
   * Same full file as detail(), but keyed by the USER id (users collection).
   * The users-management page lists users — when the admin opens a provider
   * user, they must see the identical complete registration record.
   */
  async detailByUser(user: any, userId: string): Promise<any> {
    this.assertAdmin(user);
    const onboarding: any = await this.accounts.model.db.collection('provider_profiles').findOne(
      { user_id: userId, is_deleted: { $ne: true } } as any,
      { projection: { _id: 0, __v: 0 } },
    );
    if (!onboarding) throw new NotFoundException('لا يوجد ملف مزود مرتبط بهذا المستخدم');
    const accountId = onboarding.account_id;
    const account = accountId ? await this.accounts.findOne({ id: accountId }, { password_hash: 0 }) : null;
    const [profile, docs, bank] = accountId ? await Promise.all([
      this.profiles.findOne({ account_id: accountId }, { _id: 0, __v: 0 }),
      this.docs.find({ account_id: accountId }, { _id: 0, __v: 0 }),
      this.banks.findOne({ account_id: accountId }, { _id: 0, __v: 0 }),
    ]) : [null, [], null];
    return { account, profile, documents: docs, bank, onboarding, licence_review: this.licenceReview(account, onboarding, docs) };
  }

  private async transition(account: ProviderAccount, to: ProviderAccountStatus, user: any, note?: string) {
    const allowed = PROVIDER_STATUS_TRANSITIONS[account.status] || [];
    if (!allowed.includes(to)) throw new BadRequestException(`invalid transition ${account.status} → ${to}`);
    account.status_history.push({ from: account.status, to, by_user_id: user.id, by_role: 'admin', at: new Date(), note });
    account.status = to;
  }

  /** The users row that holds this account's login (shared by approve, reactivate, suspend and reject). */
  private async loginIdOf(a: any): Promise<string | undefined> {
    const usersCol = this.accounts.model.db.collection('users');
    return a.user_id || (await usersCol.findOne({ email: String(a.email || '').toLowerCase().trim() }).catch(() => null))?.id;
  }

  /** The role the login identity carries while the account is approved (the provider type), as approve sets it. */
  private providerLoginRole(a: any): string | undefined {
    const candidate = ({ laboratory: UserRole.LAB } as Record<string, string>)[a.provider_type] || a.provider_type;
    return Object.values(UserRole).includes(candidate) ? candidate : undefined;
  }

  /**
   * A provider who is no longer approved must not keep a working provider session through the PATIENT login: approve turns the users row into the provider
   * role, and the central gate only checks provider-scope tokens. So suspend / reject turn the login back into the restricted onboarding identity (role guest,
   * the state before approval) and revoke its sessions at once; reactivate gives the provider role back. The provider-scope sign-in still works and shows the reason.
   */
  private async restrictLogin(a: any): Promise<void> {
    const loginId = await this.loginIdOf(a);
    if (!loginId) return;
    const role = this.providerLoginRole(a);
    // only a row that really holds the provider role is demoted (never an admin, patient or other row that happens to be linked)
    await this.accounts.model.db.collection('users').updateOne({ id: loginId, ...(role ? { role } : { _id: null }) }, { $set: { role: UserRole.GUEST }, $inc: { token_version: 1 } });
  }

  /**
   * 19.3: a doctor, pharmacist or individual nurse is approved (or brought back) only on a confirmed SCFHS licence, or
   * the admin's own manual check while the SCFHS service cannot answer. Runs before anything changes.
   */
  /**
   * Owner model 2026-12-11 (platform-only): the provider is licensed
   * themselves (MoH/syndicate/SCFHS) and accepted only when the uploaded
   * file is complete and legal. This is that completeness verdict for the
   * review screen and for approve() — required documents present and not
   * rejected, a licence number on file, no lapsed expiry. The SCFHS
   * registry/manual check below stays the practitioner half.
   */
  private licenceReview(account: any, profile: any, docs: any[]) {
    const type = normalizeProviderType(account?.provider_type || profile?.type || profile?.provider_type);
    const problems = licenceReviewProblems({
      type: type || account?.provider_type || profile?.type,
      profile: profile ?? null,
      documents: Array.isArray(docs) ? docs : [],
      requiredDocuments: type ? REQUIRED_DOCS_BY_PROVIDER_TYPE[type as ProviderType] : [],
      expiryRequired: process.env.PROVIDER_LICENSE_EXPIRY_REQUIRED === 'yes',
    });
    // C5: a Saudi provider is not approved/listed before declaring their
    // VAT-registration status (deemed-supplier rule); Egypt is unaffected.
    const vatProblems = saudiVatGateProblems(profile, profile?.market_id ?? account?.market_id);
    const all = [...problems, ...vatProblems];
    return {
      complete: all.length === 0,
      problems: all,
      required_documents: type ? REQUIRED_DOCS_BY_PROVIDER_TYPE[type as ProviderType] : [],
    };
  }

  private async licenseGate(accountId: string, manual?: ManualLicenseCheck) {
    const profile: any = await this.accounts.model.db.collection('provider_profiles').findOne({ account_id: accountId, user_id: { $exists: true } });
    const check = profile && requiresScfhs(profile) ? await this.scfhs.decideFor(profile, manual) : null;
    if (check && !check.decision.verified) throw new ConflictException(check.decision.reason || 'scfhs_license_not_verified');
    return check;
  }

  /** The renewed licence expiry from the admin (a future date), or null when the stored one is still in the future or absent; a stored expiry that has passed with no new date is refused. */
  private async renewedLicenseExpiry(accountId: string, given?: string): Promise<Date | null> {
    const profile: any = await this.accounts.model.db.collection('provider_profiles').findOne({ account_id: accountId, user_id: { $exists: true } });
    if (given !== undefined && given !== null && given !== '') {
      const d = new Date(given);
      if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) throw new BadRequestException('license_expiry_date_must_be_in_the_future');
      return d;
    }
    const stored = profile?.license_expiry_date ? new Date(profile.license_expiry_date).getTime() : null;
    if (stored !== null && !Number.isNaN(stored) && stored <= Date.now()) throw new ConflictException('license_expired_renew_first');
    return null;
  }

  async approve(user: any, id: string, body: any) {
    this.assertAdmin(user);
    const a = await this.accounts.findOne({ id }); if (!a) throw new NotFoundException();
    const licenseCheck = await this.licenseGate(id, body?.manual_license_check);
    // Platform-only model: accept only a complete, legal licence file.
    // An unlicensed/undocumented/rejected-document/lapsed provider is
    // refused here (nothing changes) — the admin rejects or requests
    // changes instead of the provider reaching patients unreviewed.
    const reviewProfile: any = await this.accounts.model.db.collection('provider_profiles').findOne({ account_id: id, user_id: { $exists: true } });
    const reviewDocs: any[] = await this.docs.find({ account_id: id }, { _id: 0, __v: 0 });
    const review = this.licenceReview(a, reviewProfile, reviewDocs);
    if (!review.complete) {
      throw new ConflictException({ message: 'licence_review_incomplete', code: 'licence_review_incomplete', missing: review.problems });
    }
    await this.transition(a, ProviderAccountStatus.APPROVED, user, body?.note || body?.reason);
    a.approved_at = new Date(); a.approved_by = user.id;
    // P2.2 role flip: the login identity becomes the provider type, and every
    // live session is revoked (both stores) so the new role takes effect now.
    (a as any).token_version = Number((a as any).token_version || 0) + 1;
    await a.save();
    const usersCol = this.accounts.model.db.collection('users');
    const roleMap: Record<string, string> = { laboratory: UserRole.LAB };
    const candidate = roleMap[(a as any).provider_type] || (a as any).provider_type;
    const loginId = (a as any).user_id
      || (await usersCol.findOne({ email: String((a as any).email || '').toLowerCase().trim() }).catch(() => null))?.id;
    if (loginId && Object.values(UserRole).includes(candidate)) {
      await usersCol.updateOne({ id: loginId }, { $set: { role: candidate }, $inc: { token_version: 1 } });
    }
    // Per-provider commission set by admin at approval: cash % + insurance % (else type defaults)
    const cashPct = body?.commission_cash !== undefined ? Number(body.commission_cash)
      : body?.commission !== undefined ? Number(body.commission) : undefined;
    const insPct = body?.commission_insurance !== undefined ? Number(body.commission_insurance)
      : body?.commission !== undefined ? Number(body.commission) : undefined;
    if (cashPct !== undefined || insPct !== undefined) {
      const set: any = {};
      if (cashPct !== undefined && Number.isFinite(cashPct)) { set.commission_cash_pct = Math.min(100, Math.max(0, cashPct)); set.commission_rate = set.commission_cash_pct; }
      if (insPct !== undefined && Number.isFinite(insPct)) set.commission_insurance_pct = Math.min(100, Math.max(0, insPct));
      await this.profiles.updateOne({ account_id: id }, { $set: set });
    }
    await this.docs.updateMany({ account_id: id, review_status: { $in: [DocumentReviewStatus.PENDING, DocumentReviewStatus.UNDER_REVIEW] } }, { $set: { review_status: DocumentReviewStatus.APPROVED, reviewer_id: user.id, reviewed_at: new Date() } });
    // The payout bank account is NOT approved here: approving the provider says nothing about whose IBAN it is. It is reviewed on its own
    // (approve-bank / reject-bank), and a withdrawal needs an approved bank (provider-payouts.controller).
    await this.accounts.model.db.collection('provider_profiles').updateMany(
      { account_id: id, user_id: { $exists: true } },
      {
        $set: {
          status: 'active',
          approved_at: new Date(),
          approved_by: user.id,
          rejected_reason: null,
          public_eligibility: true,
          indexing_eligibility: true,
          medical_review_status: 'approved',
          license_verified: true,
        },
      },
    );
    if (licenseCheck) {
      await this.scfhs.store({ account_id: id, user_id: { $exists: true } }, licenseCheck.decision, licenseCheck.result, user.id, body?.manual_license_check);
    }
    // Wizard-registered profiles carry type/location; operational readers query provider_type/geo.
    await this.accounts.model.db.collection('provider_profiles').updateMany(
      { account_id: id, user_id: { $exists: true } },
      [{ $set: {
        provider_type: { $ifNull: ['$provider_type', '$type'] },
        geo: { $ifNull: ['$geo', { $cond: [{ $and: [{ $isNumber: '$location.lat' }, { $isNumber: '$location.lng' }] }, { lat: '$location.lat', lng: '$location.lng' }, '$$REMOVE'] }] },
      } }] as any,
    );
    await this.audit.create({ provider_account_id: id, actor_id: user.id, actor_role: 'admin', action: 'admin.provider_approved', after: { note: body?.note || body?.reason, commission: body?.commission, commission_cash: body?.commission_cash, commission_insurance: body?.commission_insurance } });
    // #939: the provider hears the result (the bell and push), not only at the next sign-in.
    this.events.emit('provider.approved', { provider_id: id });

    // Trigger Automatic SEO / Content / Discovery Pipeline
    const prof: any = await this.accounts.model.db.collection('provider_profiles').findOne({ account_id: id });
    if (prof) {
      const pType = (prof.type || (a as any).provider_type || 'doctor') as any;
      await this.seoPipeline.processEntity({
        entityType: pType,
        entityId: prof.id || String(prof._id),
        actorId: user.id,
        action: 'create',
      }).catch(() => {});
    }

    return a.toObject();
  }

  async reject(user: any, id: string, body: any) {
    this.assertAdmin(user);
    // G6: the applicant reads this reason on the status screen and fixes what it names before resubmitting, so a rejection always carries one (the admin page asks for 5 characters).
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 5) throw new BadRequestException('rejection_reason_required');
    const a = await this.accounts.findOne({ id }); if (!a) throw new NotFoundException();
    await this.transition(a, ProviderAccountStatus.REJECTED, user, reason);
    a.rejection_reason = reason;
    await a.save();
    await this.restrictLogin(a);   // a suspended provider that is then rejected had the provider role until now
    await this.accounts.model.db.collection('provider_profiles').updateMany(
      { account_id: id, user_id: { $exists: true } },
      { $set: { status: 'rejected', rejected_reason: a.rejection_reason, public_eligibility: false, indexing_eligibility: false } },
    );
    await this.audit.create({ provider_account_id: id, actor_id: user.id, actor_role: 'admin', action: 'admin.provider_rejected', after: { reason: a.rejection_reason } });
    this.events.emit('provider.rejected', { provider_id: id, reason: a.rejection_reason });
    // The rejected application's images and licence documents are KEPT (private, owner/admin only): a rejection is
    // usually 'fix and resubmit', and the reviewed files are the record of what was rejected and why. Their
    // retention is the data map's (decision 32), not a side effect of the rejection.
    const prof: any = await this.accounts.model.db.collection('provider_profiles').findOne({ account_id: id });
    if (prof) {
      const pType = (prof.type || (a as any).provider_type || 'doctor') as any;
      await this.seoPipeline.processEntity({
        entityType: pType,
        entityId: prof.id || String(prof._id),
        actorId: user.id,
        action: 'deactivate',
      }).catch(() => {});

    }
    return a.toObject();
  }

  /** Approve the provider's payout bank account (submitted via POST /provider/bank-account). */
  async approveBank(user: any, id: string) {
    this.assertAdmin(user);
    const a = await this.accounts.findOne({ id }); if (!a) throw new NotFoundException();
    const res: any = await this.banks.updateMany(
      { account_id: id, review_status: { $in: [BankReviewStatus.PENDING, BankReviewStatus.UNDER_REVIEW] } },
      { $set: { review_status: BankReviewStatus.APPROVED, reviewer_id: user.id, reviewed_at: new Date() } },
    );
    const approved = Number(res?.modifiedCount ?? res?.nModified ?? 0);
    await this.audit.create({ provider_account_id: id, actor_id: user.id, actor_role: 'admin', action: 'admin.provider_bank_approved', after: { approved } });
    if (!approved) throw new NotFoundException('no_pending_bank_account');
    return { ok: true, account_id: id, approved };
  }

  /** Refuse the provider's payout bank account with a reason (the provider sends a corrected one through POST /provider/bank-account). Only an account still waiting for review can be refused. */
  async rejectBank(user: any, id: string, body: { reason: string }) {
    this.assertAdmin(user);
    const a = await this.accounts.findOne({ id }); if (!a) throw new NotFoundException();
    const reason = String(body?.reason || '').trim();
    if (!reason) throw new BadRequestException('reason_required');
    const res: any = await this.banks.updateMany(
      { account_id: id, review_status: { $in: [BankReviewStatus.PENDING, BankReviewStatus.UNDER_REVIEW] } },
      { $set: { review_status: BankReviewStatus.REJECTED, reviewer_id: user.id, reviewer_note: reason, reviewed_at: new Date() } },
    );
    const rejected = Number(res?.modifiedCount ?? res?.nModified ?? 0);
    await this.audit.create({ provider_account_id: id, actor_id: user.id, actor_role: 'admin', action: 'admin.provider_bank_rejected', after: { rejected, reason } });
    if (!rejected) throw new NotFoundException('no_pending_bank_account');
    return { ok: true, account_id: id, rejected };
  }

  /** Providers whose licence has expired or expires within `within_days` (default 60), soonest first: the list the admin works from before the daily monitor suspends them. */
  async licenseExpiryList(user: any, q: { within_days?: number; type?: string }) {
    this.assertAdmin(user);
    const days = Math.min(Math.max(Number(q?.within_days) || 60, 1), 730);
    const limit = new Date(Date.now() + days * 24 * 3600 * 1000);
    const filter: Record<string, unknown> = { license_expiry_date: { $ne: null, $lte: limit }, status: { $ne: 'rejected' } };
    if (q?.type) filter.type = { $eq: String(q.type) };
    const rows: any[] = await this.accounts.model.db.collection('provider_profiles').find(filter, { projection: { _id: 0, id: 1, account_id: 1, user_id: 1, type: 1, display_name_ar: 1, display_name_en: 1, status: 1, license_status: 1, license_expiry_date: 1, suspended_reason: 1 } }).sort({ license_expiry_date: 1 }).limit(500).toArray();
    const now = Date.now();
    // A2 (owner 2026-11-17): a licence is valid through the end of its expiry day in Riyadh time, so the list uses the same lapse rule as the monitor and the booking check (a licence expiring today is not yet expired, with 1 day left).
    return rows.map((r) => ({ ...r, days_left: licenceDaysLeft(r.license_expiry_date, now), expired: isLicenceLapsed(r.license_expiry_date, now) }));
  }

  /**
   * B-4 (#940): licence review per document. The account-level approve() used
   * to bulk-approve every pending document; reviewers now decide each licence
   * file on its own: approve, or reject with a reason the provider can act on.
   */
  async reviewDocument(user: any, accountId: string, docId: string, decision: 'approve' | 'reject', note?: string) {
    this.assertAdmin(user);
    const doc: any = await this.docs.findOne({ id: { $eq: String(docId) }, account_id: { $eq: String(accountId) } });
    if (!doc) throw new NotFoundException('provider_document_not_found');
    const pending = [DocumentReviewStatus.PENDING, DocumentReviewStatus.UNDER_REVIEW, DocumentReviewStatus.NEEDS_REPLACEMENT];
    if (!pending.includes(doc.review_status)) {
      throw new BadRequestException(`document_already_reviewed_${doc.review_status}`);
    }
    const now = new Date();
    if (decision === 'approve') {
      doc.review_status = DocumentReviewStatus.APPROVED;
      doc.reviewer_id = user.id;
      doc.reviewer_note = typeof note === 'string' ? note.slice(0, 500) : undefined;
      doc.reviewed_at = now;
    } else {
      const reason = String(note || '').trim();
      if (reason.length < 5) throw new BadRequestException('document_rejection_reason_required');
      doc.review_status = DocumentReviewStatus.REJECTED;
      doc.reviewer_id = user.id;
      doc.reviewer_note = reason.slice(0, 500);
      doc.reviewed_at = now;
    }
    await doc.save();
    await this.audit.create({
      provider_account_id: accountId,
      actor_id: user.id,
      actor_role: 'admin',
      action: decision === 'approve' ? 'admin.provider_document_approved' : 'admin.provider_document_rejected',
      after: { doc_id: docId, doc_type: doc.doc_type, review_status: doc.review_status, note: doc.reviewer_note || null },
    });
    this.events.emit('provider.document_reviewed', { provider_id: accountId, doc_id: docId, doc_type: doc.doc_type, decision });
    return { ok: true, account_id: accountId, doc_id: docId, review_status: doc.review_status };
  }

  async requestChanges(user: any, id: string, body: any) {
    this.assertAdmin(user);
    const a = await this.accounts.findOne({ id }); if (!a) throw new NotFoundException();
    await this.transition(a, ProviderAccountStatus.NEEDS_CHANGES, user, body?.note);
    await a.save();
    if (Array.isArray(body?.docs_needing_replacement)) {
      await this.docs.updateMany({ account_id: id, doc_type: { $in: body.docs_needing_replacement } }, { $set: { review_status: DocumentReviewStatus.NEEDS_REPLACEMENT, reviewer_id: user.id, reviewer_note: body?.note, reviewed_at: new Date() } });
    }
    await this.audit.create({ provider_account_id: id, actor_id: user.id, actor_role: 'admin', action: 'admin.provider_needs_changes', after: { note: body?.note, docs: body?.docs_needing_replacement } });
    this.events.emit('provider.changes_requested', { provider_id: id });
    return a.toObject();
  }

  /**
   * P13-R6: every status change propagates to search, sitemap, SEO pages,
   * cache and MCP. The SEO pipeline rebuilds the public projection (suspend
   * removes, reactivate restores); the catalog publication refreshes the
   * shared discovery projection and invalidates its caches. Both are
   * best-effort here — the flags above are already persisted.
   */
  private async refreshDiscovery(accountId: string, userId: string, action: 'deactivate' | 'reactivate') {
    const prof: any = await this.accounts.model.db.collection('provider_profiles').findOne({ account_id: accountId });
    if (!prof) return;
    const pType = (prof.type || 'doctor') as any;
    const entityId = prof.id || String(prof._id);
    await this.seoPipeline.processEntity({
      entityType: pType, entityId, actorId: userId, action,
    }).catch(() => {});
    await this.publication?.refresh({
      entityType: 'provider', entityId, actorId: userId, actorRole: 'admin',
      reason: action === 'deactivate' ? 'provider_suspended' : 'provider_reactivated',
      idempotencyKey: `catalog-publication:provider:${entityId}:${action}:${Date.now()}`,
    }).catch(() => {});
  }

  async suspend(user: any, id: string, body: any) {
    this.assertAdmin(user);
    const a = await this.accounts.findOne({ id }); if (!a) throw new NotFoundException();
    await this.transition(a, ProviderAccountStatus.SUSPENDED, user, body?.reason);
    // F09: instant session revocation for the suspended provider account.
    (a as any).token_version = Number((a as any).token_version || 0) + 1;
    await a.save();
    await this.restrictLogin(a);
    await this.accounts.model.db.collection('provider_profiles').updateMany(
      { account_id: id, user_id: { $exists: true } },
      // D2 follow-up (lead 2026-11-19): when and why, so the licence-lapse sweep can cancel the future bookings of a suspension that lasts 24 h or more (common/licence-lapse-cancel.ts)
      { $set: { status: 'suspended', suspended_reason: 'admin_suspended', suspended_at: new Date(), public_eligibility: false, indexing_eligibility: false } },
    );
    await this.audit.create({ provider_account_id: id, actor_id: user.id, actor_role: 'admin', action: 'admin.provider_suspended', after: { reason: body?.reason } });

    const prof: any = await this.accounts.model.db.collection('provider_profiles').findOne({ account_id: id });
    if (prof) {
      const pType = (prof.type || (a as any).provider_type || 'doctor') as any;
      await this.seoPipeline.processEntity({
        entityType: pType,
        entityId: prof.id || String(prof._id),
        actorId: user.id,
        action: 'deactivate',
      }).catch(() => {});
    }
    // P13-R6: the shared discovery projection follows the flags above.
    await this.refreshDiscovery(id, user.id, 'deactivate');

    return a.toObject();
  }

  /**
   * P2.2/F80 reactivate: restore a suspended provider to approved. Bumps both
   * token versions (fresh login required) and restores provider_profiles
   * visibility flags (same shape as the users unban path).
   */
  async reactivate(user: any, id: string, body: any) {
    this.assertAdmin(user);
    const a = await this.accounts.findOne({ id }); if (!a) throw new NotFoundException();
    const licenseCheck = await this.licenseGate(id, body?.manual_license_check);
    // An expired licence is brought back only with the renewed expiry date (otherwise the daily monitor suspends the provider again the next morning).
    const renewed = await this.renewedLicenseExpiry(id, body?.license_expiry_date);
    await this.transition(a, ProviderAccountStatus.APPROVED, user, body?.reason || 'reactivated');
    (a as any).token_version = Number((a as any).token_version || 0) + 1;
    await a.save();
    const usersCol = this.accounts.model.db.collection('users');
    const loginId = (a as any).user_id
      || (await usersCol.findOne({ email: String((a as any).email || '').toLowerCase().trim() }).catch(() => null))?.id;
    if (loginId) {
      const role = this.providerLoginRole(a);   // suspend gave the login back its restricted role: reactivate restores the provider role
      await usersCol.updateOne({ id: loginId }, { $set: { active: true, suspended: false, ...(role ? { role } : {}) }, $inc: { token_version: 1 } });
    }
    await this.accounts.model.db.collection('provider_profiles').updateMany(
      { account_id: id, user_id: { $exists: true } },
      { $set: { status: 'active', public_eligibility: true, indexing_eligibility: true, medical_review_status: 'approved', ...(renewed ? { license_expiry_date: renewed, license_status: 'active', license_verified: true } : {}) }, ...(renewed ? { $unset: { suspended_reason: '', suspended_at: '' } } : {}) },
    );
    if (licenseCheck) await this.scfhs.store({ account_id: id, user_id: { $exists: true } }, licenseCheck.decision, licenseCheck.result, user.id, body?.manual_license_check);
    await this.audit.create({ provider_account_id: id, actor_id: user.id, actor_role: 'admin', action: 'admin.provider_reactivated', after: { reason: body?.reason } });
    // P13-R6: restore discovery the same way suspend removes it — SEO
    // reactivate plus the shared projection refresh (was missing entirely).
    await this.refreshDiscovery(id, user.id, 'reactivate');
    return a.toObject();
  }

  async listDeltas(user: any): Promise<any[]> {
    this.assertAdmin(user);
    const data = await this.accounts.model.db.collection('provider_deltas').find({ status: 'pending' }).toArray();
    return data;
  }

  async approveDelta(user: any, id: string): Promise<any> {
    this.assertAdmin(user);
    const delta: any = await this.accounts.model.db.collection('provider_deltas').findOne({ id });
    if (!delta) throw new NotFoundException('التغييرات المطلوبة غير موجودة');
    if (delta.status !== 'pending') throw new BadRequestException(`التغييرات تمت معالجتها مسبقاً (${delta.status})`);

    let changes = delta.requested_changes || delta.changes || {};
    if (changes && typeof changes === 'object' && typeof changes.changes === 'object' && changes.changes) changes = changes.changes;
    else if (changes && typeof changes === 'object' && typeof changes.newData === 'object' && changes.newData) changes = changes.newData;

    const accountId = delta.account_id || delta.provider_account_id || delta.user_id || delta.provider_id;
    let applied = 0;
    const target = (delta as any).target || 'profile';
    // a reviewed credential change: the day string becomes the profile's Date; the audit keeps the old values
    if (target === 'credentials') changes = applyCredentialTypes(changes);
    const db = this.accounts.model.db.collection.bind(this.accounts.model.db);
    if (target === 'settings' && (changes as any).settings_key) {
      const res = await db('provider_settings').updateOne(
        { provider_id: accountId },
        { $set: { provider_id: accountId, [(changes as any).settings_key]: (changes as any).value, updatedAt: new Date() } },
        { upsert: true },
      );
      applied = (res.modifiedCount || 0) + ((res.upsertedCount || 0) as number);
    } else if (target === 'capability' && (changes as any).catalog && (changes as any).operation) {
      const catalogCollections: Record<string, string> = {
        pharmacy: 'provider_capabilities_pharmacy',
        lab: 'provider_capabilities_lab',
        radiology: 'provider_capabilities_radiology',
        doctor_sessions: 'provider_capabilities_doctor_sessions',
        home_care: 'provider_capabilities_home_care',
        zones: 'provider_delivery_zones',
      };
      const coll = catalogCollections[String((changes as any).catalog)];
      if (!coll) throw new BadRequestException('unknown capability catalog');
      const op = String((changes as any).operation);
      if (op === 'delete') {
        const res = await db(coll).deleteOne((changes as any).filter || {});
        applied = res.deletedCount || 0;
      } else {
        // A created row needs the id offers/allocations reference (raw upsert skips mongoose defaults).
        const res = await db(coll).updateOne((changes as any).filter || {}, {
          $set: { ...((changes as any).payload || {}), updated_at: new Date() },
          ...(op === 'create' ? { $setOnInsert: { id: uuidv4(), created_at: new Date() } } : {}),
        }, { upsert: op === 'create' });
        applied = (res.modifiedCount || 0) + ((res.upsertedCount || 0) as number);
        // the booking and the listings read the profile's prices, so the approved session price goes there too
        const projection = String((changes as any).catalog) === 'doctor_sessions' ? doctorSessionPriceProjection((changes as any).payload) : null;
        if (projection && accountId) {
          await db('provider_profiles').updateOne(
            { $or: [{ account_id: accountId }, { user_id: accountId }, { id: accountId }] } as any,
            { $set: { [projection.field]: projection.price, updated_at: new Date() } },
          );
        }
      }
    } else if (target === 'insurance_matrix') {
      await db('provider_insurance').updateOne(
        { provider_id: accountId },
        { $set: { provider_id: accountId, ...(changes as any), updatedAt: new Date() } },
        { upsert: true },
      );
      applied = 1;
    } else if (target === 'slots' && (changes as any).operation) {      const op = String((changes as any).operation);
      if (op === 'delete') {
        const res = await db('provider_schedule_slots').deleteOne((changes as any).filter || {});
        applied = res.deletedCount || 0;
      } else if (op === 'create') {
        // raw insert skips mongoose defaults: give the row its id (unique index) and the schema defaults
        await db('provider_schedule_slots').insertOne({
          slot_duration_minutes: 30, capacity_per_slot: 1, active: true,
          ...((changes as any).payload || {}), id: uuidv4(), createdAt: new Date(), updatedAt: new Date(),
        });
        applied = 1;
      } else {
        const res = await db('provider_schedule_slots').updateOne((changes as any).filter || {}, { $set: { ...((changes as any).payload || {}), updatedAt: new Date() } });
        applied = res.modifiedCount || 0;
      }
    } else if (accountId && Object.keys(changes).length) {
      // F49 (ported from provider-moderation duplicate): purge replaced profile
      // images so storage never fills with orphans.
      try {
        const oldProf: any = await this.accounts.model.db.collection('provider_profiles').findOne(
          { $or: [{ account_id: accountId }, { user_id: accountId }, { id: accountId }] } as any,
        ).catch(() => null);
        const IMAGE_KEYS = ['profile_photo', 'logo', 'clinic_images', 'license_documents', 'images'];
        for (const k of IMAGE_KEYS) {
          if (changes[k] === undefined) continue;
          const oldVals: any[] = Array.isArray(oldProf?.[k]) ? oldProf[k] : (oldProf?.[k] ? [oldProf[k]] : []);
          const newVals = new Set((Array.isArray(changes[k]) ? changes[k] : [changes[k]]).map(String));
          for (const ov of oldVals) {
            if (newVals.has(String(ov))) continue;
            const s2 = String(ov);
            const url = s2.startsWith('http') ? s2 : (await this.accounts.model.db.collection('storage_objects').findOne({ id: s2 }).catch(() => null))?.external_url || null;
            if (url) this.events.emit('storage.delete_by_url', { url });
          }
        }
      } catch { /* orphan purge is best-effort */ }
      const res = await this.accounts.model.db.collection('provider_profiles').updateOne(
        { $or: [{ account_id: accountId }, { user_id: accountId }, { id: accountId }] } as any,
        { $set: { ...changes, updated_at: new Date() } },
      );
      applied = res.modifiedCount;
      const accountUpdates: any = {};
      if (changes.name_ar) accountUpdates.display_name_ar = changes.name_ar;
      if (changes.name_en) accountUpdates.display_name_en = changes.name_en;
      if (changes.legal_name) accountUpdates.legal_name = changes.legal_name;
      if (Object.keys(accountUpdates).length) {
        await this.accounts.model.updateOne({ id: accountId }, { $set: accountUpdates });
      }
    }
    await this.accounts.model.db.collection('provider_deltas').updateOne(
      { id },
      { $set: { status: 'approved', reviewed_at: new Date(), reviewer_id: user.id, applied_at: new Date() } },
    );
    await this.audit.create({
      provider_account_id: accountId || id,
      actor_id: user.id,
      actor_role: 'admin',
      action: 'admin.provider_delta_approved',
      before: target === 'credentials' ? (delta.old_values ?? null) : undefined,
      after: { delta_id: id, changes }
    });

    if (accountId) {
      const prof: any = await this.accounts.model.db.collection('provider_profiles').findOne({
        $or: [{ account_id: accountId }, { user_id: accountId }, { id: accountId }],
      });
      if (prof) {
        const pType = (prof.type || 'doctor') as any;
        await this.seoPipeline.processEntity({
          entityType: pType,
          entityId: prof.id || String(prof._id),
          actorId: user.id,
          action: 'update',
        }).catch(() => {});
      }
    }

    return { success: true, applied };
  }

  async rejectDelta(user: any, id: string, body?: any): Promise<any> {
    this.assertAdmin(user);
    const delta: any = await this.accounts.model.db.collection('provider_deltas').findOne({ id });
    if (!delta) throw new NotFoundException('التغييرات المطلوبة غير موجودة');
    if (delta.status !== 'pending') throw new BadRequestException(`التغييرات تمت معالجتها مسبقاً (${delta.status})`);

    // Decision of the lead, 2026-11-16: a rejected change request does NOT delete the uploaded files. The provider may re-submit (the same files, corrected), so they are kept until the
    // final closure of the account or its erasure (`provider-erasure.service`, which deletes every file of the profile). Replaced images are still purged when a change is APPROVED
    // (`approveDelta`, F49), because by then the old ones are really replaced.

    await this.accounts.model.db.collection('provider_deltas').updateOne(
      { id },
      { $set: { status: 'rejected', rejection_reason: body?.reason || 'rejected', reviewed_at: new Date(), reviewer_id: user.id } },
    );
    await this.audit.create({
      provider_account_id: delta.account_id || delta.provider_id || id,
      actor_id: user.id,
      actor_role: 'admin',
      action: 'admin.provider_delta_rejected',
      after: { delta_id: id, reason: body?.reason }
    });
    return { success: true };
  }
}
