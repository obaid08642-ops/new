import { Injectable, Logger, BadRequestException, ForbiddenException } from '@nestjs/common';
import { recordAudit } from '../../common/audit-record';
import { exportAuditEvents } from '../security/user-history.service';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { revealHealthDocs } from '../../common/health-fields';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument } from '../../schemas/user.schema';

/**
 * PDPL (Saudi Personal Data Protection Law) data-subject rights.
 *
 * Phase 10 requires the two rights a data subject can exercise directly, and
 * which both Apple (account deletion) and PDPL (access + portability) need
 * before release:
 *   1. Portability  — GET a machine-readable copy of everything held about them.
 *   2. Erasure      — DELETE the account and the personal data attached to it.
 *
 * Design notes that matter for correctness:
 *
 *  - The owning field is NOT uniform across the codebase. Bookings use
 *    `patient_id` or `patient_account_id`, documents use `user_id`, and the
 *    pharmacy ledger uses `patient_account_id`. Each collection below therefore
 *    lists the fields that actually own a patient, discovered from the schemas
 *    rather than assumed, and every match is an $eq on a string (never a raw
 *    value, per the injection rule).
 *
 *  - Export never leaks other people. Clinical rows can embed a provider's
 *    name; those are kept because they are part of the patient's own record,
 *    but secrets are stripped: password hashes, tokens and the raw legal
 *    consent evidence stay server-side.
 *
 *  - Erasure anonymises rather than blindly dropping rows, because invoices
 *    and audit logs are legal records that must survive the person leaving.
 */
@Injectable()
export class PdplService {
  private readonly logger = new Logger(PdplService.name);

  /** Collections holding personal data, with the fields that own a patient. */
  private readonly OWNED: Array<{ collection: string; fields: string[] }> = [
    { collection: 'patientprofiles', fields: ['user_id', 'patient_id', 'account_id'] },
    { collection: 'appointments', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'labbookings', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'radiologybookings', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'homecarebookings', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'nursingbookings', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'pharmacy_orders', fields: ['patient_account_id', 'patient_id', 'user_id'] },
    { collection: 'prescriptions', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'labresults', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'medicalprofiles', fields: ['patient_id', 'user_id', 'owner_id'] },
    { collection: 'medicalreports', fields: ['patient_id', 'user_id', 'owner_id'] },
    { collection: 'healthpassports', fields: ['user_id', 'patient_id', 'owner_id'] },
    { collection: 'healthrecords', fields: ['patient_id', 'user_id', 'owner_id'] },
    { collection: 'vitals', fields: ['patient_id', 'user_id', 'owner_id'] },
    { collection: 'allergies', fields: ['patient_id', 'user_id', 'owner_id'] },
    { collection: 'medications', fields: ['patient_id', 'user_id', 'owner_id'] },
    { collection: 'insurancepolicies', fields: ['patient_id', 'user_id', 'owner_id'] },
    { collection: 'insurance_requests', fields: ['patient_id', 'user_id', 'owner_id'] },
    { collection: 'claims', fields: ['patient_id', 'user_id', 'owner_id'] },
    { collection: 'loyalty', fields: ['user_id', 'account_id', 'patient_id'] },
    { collection: 'loyaltytransactions', fields: ['user_id', 'account_id', 'patient_id'] },
    { collection: 'notifications', fields: ['user_id', 'patient_id'] },
    { collection: 'pushtokens', fields: ['user_id'] },
    { collection: 'wishlists', fields: ['user_id'] },
    { collection: 'addresses', fields: ['user_id', 'account_id'] },
    { collection: 'reviews', fields: ['patient_id', 'user_id', 'author_id'] },
    { collection: 'chatsessions', fields: ['patient_id', 'user_id', 'patient_account_id'] },
    { collection: 'chatmessages', fields: ['sender_id', 'user_id'] },
    { collection: 'supporttickets', fields: ['patient_id', 'user_id', 'requester_id'] },
    { collection: 'supportmessages', fields: ['sender_id', 'user_id'] },
    { collection: 'emergencyrequests', fields: ['patient_id', 'user_id'] },
    { collection: 'return_requests', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'refund_requests', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'transactions', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'consentrecords', fields: ['user_id', 'patient_id'] },
    { collection: 'devices', fields: ['user_id'] },
    { collection: 'refreshsessions', fields: ['user_id'] },
  ];

  /** D-32: owned collections the list above missed (their names differ in the schemas). */
  private static readonly OWNED_EXTRA: Array<{ collection: string; fields: string[] }> = [
    { collection: 'patient_profiles', fields: ['user_id', 'patient_id', 'account_id'] },
    { collection: 'orders', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'invoices', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'einvoices', fields: ['patient_id', 'patient_account_id', 'user_id', 'buyer_id'] },
    { collection: 'moyasar_payments', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'wallet_transactions', fields: ['owner_id', 'patient_id', 'user_id'] },
    { collection: 'returnrequests', fields: ['patient_id', 'patient_account_id', 'user_id'] },
    { collection: 'patient_hidden_visits', fields: ['patient_id'] },   // PT-54: the visits this patient hid from their own history
  ];

  /** Never leaves the server, even in an export. */
  private static readonly REDACT = new Set([
    'password_hash', 'passwordHash', 'otp_code', 'otp', 'token', 'refresh_token',
    'access_token', 'fcm_token', 'apns_token', 'legal_consents', '__v',
  ]);

  constructor(
    @InjectConnection() private readonly conn: Connection,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  private async existingCollections(): Promise<string[]> {
    const cols = await this.conn.db.listCollections({}, { nameOnly: true }).toArray();
    return cols.map((c) => c.name);
  }

  /** Strip secrets and internal ids from a stored document. */
  private sanitize(doc: Record<string, any>): Record<string, any> {
    const out: Record<string, any> = {};
    for (const [key, value] of Object.entries(doc || {})) {
      if (key === '_id' || PdplService.REDACT.has(key)) continue;
      out[key] = value;
    }
    return out;
  }

  /**
   * PDPL portability: every document held about this patient, grouped by
   * collection. Collections that do not exist in this deployment are skipped
   * rather than reported as empty, so the export reflects the real schema.
   */
  async exportPatientData(userId: string) {
    if (!userId) throw new BadRequestException('user_id_required');
    const present = new Set(await this.existingCollections());

    const user = await this.userModel.findOne({ id: { $eq: String(userId) } }).lean();
    if (!user) throw new BadRequestException('user_not_found');

    const data: Record<string, any> = {
      account: this.sanitize(user),
      collections: {},
    };

    // the same list the erasure walks (OWNED + OWNED_EXTRA): a patient is given every collection that holds their data, not a shorter one
    for (const { collection, fields } of [...this.OWNED, ...PdplService.OWNED_EXTRA]) {
      if (!present.has(collection)) continue;
      const rows: any[] = await this.conn
        .collection(collection)
        .find({ $or: fields.map((f) => ({ [f]: { $eq: String(userId) } })) } as any)
        .toArray()
        .catch(() => []);
      if (rows.length) {
        // the patient's copy of their data is readable: the health fields are decrypted for the export (16.9)
        data.collections[collection] = revealHealthDocs(collection, rows).map((r) => this.sanitize(r as any));
      }
    }

    // 23.6: the export includes the person's own audit events (sign-ins, security and consent events, their actions)
    data.audit_events = await exportAuditEvents(this.conn, String(userId));
    // 23.2: a data export is an event in the trail (who asked, from where), never the content
    await recordAudit(this.conn, { action: 'data_export', user_id: String(userId), role: (user as any).role, resource_kind: 'user', resource_id: String(userId), severity: 'warn', details: { collections: Object.keys(data.collections).length } });

    return {
      exported_at: new Date().toISOString(),
      format: 'pdpl-portability-v1',
      subject_id: userId,
      data,
    };
  }

  /**
   * PDPL erasure. Personal data is deleted; rows that are legal records
   * (invoices, audit trail, financial ledger) are anonymised so the platform
   * keeps its obligations while the person is no longer identifiable.
   */
  async erasePatientData(userId: string, opts?: { reason?: string; password?: string; guestSession?: boolean; retention?: boolean }) {
    if (!userId) throw new BadRequestException('user_id_required');
    const user: any = await this.userModel.findOne({ id: { $eq: String(userId) } }).lean();
    if (!user) throw new BadRequestException('user_not_found');

    // This erases PATIENT data. `DELETE /users/me` is open to every signed-in role, and a provider or admin who anonymised their own user row would
    // leave the business account (approved, balances, payouts, provider-scope tokens keyed on provider_accounts) running under an erased identity.
    // Staff accounts are closed through their own process (admin / support), never self-service here.
    const erasableRole = String(user.role || 'patient').toLowerCase();
    if (erasableRole !== 'patient' && erasableRole !== 'guest') {
      throw new ForbiddenException({ message: 'erasure_not_available_for_role', code: 'erasure_not_available_for_role' });
    }

    // Erasure is irreversible and removes medical records, so it must not be
    // reachable with a stolen token alone. The password is re-entered by the
    // patient to prove the request is theirs.
    //
    // This used to be `if (user.password_hash && opts?.password)`, which skipped
    // the check entirely whenever either side was falsy. Social sign-in creates
    // patients with `password_hash: ''` (auth.service social callback), so those
    // accounts could be erased with no proof at all — exactly the attack the check
    // exists to stop. Missing proof now fails closed in both directions.
    // 21.8: a guest has no password. The guest session (or the retention job) proves the request, and only for a stored
    // account that really is a guest — a real account always goes through the password check below.
    const guestProof = (opts?.guestSession === true || opts?.retention === true) && user.is_guest === true;
    if (!guestProof && !user.password_hash) {
      // No password on file means the password cannot prove anything. Self-service
      // erasure is refused rather than silently allowed; the account needs a
      // password set (or a verified channel) first.
      throw new BadRequestException({
        message: 'reauthentication_required',
        code: 'reauthentication_required',
        detail: 'This account signs in with a social provider and has no password, so erasure cannot be authorised by password alone.',
      });
    }
    if (!guestProof && !opts?.password) throw new BadRequestException('password_required');
    if (!guestProof) {
      // bcryptjs, like the rest of the backend. This was `require('bcrypt')`, and
      // bcrypt is neither declared nor installed, so the moment a patient supplied
      // a password the check threw "Cannot find module 'bcrypt'" and erasure 500'd
      // instead of verifying. The old test missed it by never passing a password.
      const bcrypt = require('../../common/password-hash');
      const ok = await bcrypt.compare(opts.password, user.password_hash);
      if (!ok) throw new BadRequestException('invalid_password');
    }

    const present = new Set(await this.existingCollections());
    const deleted: Record<string, number> = {};
    const anonymised: Record<string, number> = {};

    // D-32 (owner instruction 2026-10-08, decisions 22 and 32): the person goes, the records stay.
    //  - medical records (bookings, prescriptions, results, reports) are KEPT with their clinical content and lose
    //    every identity field;
    //  - legal and financial records (payments, invoices, wallet, orders) are KEPT with their amounts, lose the
    //    identity fields and no longer point at the account;
    //  - purely personal data (profile, addresses, notifications, sessions, chats...) is DELETED.
    const KEEP_MEDICAL = new Set([
      'appointments', 'labbookings', 'radiologybookings', 'homecarebookings', 'nursingbookings', 'prescriptions',
      'labresults', 'medicalreports', 'healthrecords', 'vitals', 'allergies', 'medications', 'medicalprofiles',
      'claims', 'insurance_requests', 'reviews',
    ]);
    const KEEP_FINANCIAL = new Set([
      'transactions', 'invoices', 'einvoices', 'moyasar_payments', 'wallet_transactions', 'billing', 'refund_requests',
      'return_requests', 'returnrequests', 'claimssubmissions', 'auditlogs', 'orders', 'pharmacy_orders',
    ]);
    const IDENTITY_UNSET: Record<string, ''> = {};
    for (const f of [
      'patient_phone', 'patient_email', 'patient_national_id', 'customer_name', 'customer_email', 'customer_phone',
      'buyer_name', 'buyer_phone', 'buyer_email', 'full_name', 'phone', 'email', 'national_id', 'address',
      'patient_address', 'contact', 'delivery_address.street', 'delivery_address.phone', 'delivery_address.building',
      'delivery_address.line1', 'delivery_address.line2', 'delivery_address.address', 'delivery_address.formatted_address',
      'delivery_address.lat', 'delivery_address.lng', 'delivery_address.name', 'visit_location.address',
      'patient_location.address',
    ]) IDENTITY_UNSET[f] = '';

    const owned = [...this.OWNED, ...PdplService.OWNED_EXTRA];
    for (const { collection, fields } of owned) {
      if (!present.has(collection)) continue;
      const filter = { $or: fields.map((f) => ({ [f]: { $eq: String(userId) } })) } as any;
      if (KEEP_MEDICAL.has(collection) || KEEP_FINANCIAL.has(collection)) {
        const update: any = { $set: { patient_name: 'deleted', identity_erased_at: new Date() }, $unset: { ...IDENTITY_UNSET } };
        if (KEEP_FINANCIAL.has(collection)) Object.assign(update.$unset, { patient_id: '', user_id: '', patient_account_id: '' });
        const res = await this.conn.collection(collection).updateMany(filter, update).catch(() => null);
        if (res?.modifiedCount) anonymised[collection] = (anonymised[collection] || 0) + res.modifiedCount;
        continue;
      }
      const res = await this.conn.collection(collection).deleteMany(filter).catch(() => null);
      if (res?.deletedCount) deleted[collection] = (deleted[collection] || 0) + res.deletedCount;
    }

    // 21.8: guest data goes with the account — the device bindings of this account and of the guests merged into it, and
    // the emptied shells those guests left behind (the merge moved everything they held onto this account).
    const guestIds = [String(userId)];
    if (present.has('users')) {
      const shells = await this.conn.collection('users').find({ merged_into: { $eq: String(userId) } }, { projection: { id: 1 } }).toArray().catch(() => []);
      guestIds.push(...shells.map((x: any) => String(x.id)));
      if (shells.length) {
        const res = await this.conn.collection('users').deleteMany({ merged_into: { $eq: String(userId) }, is_guest: false } as any).catch(() => null);
        if (res?.deletedCount) deleted['merged_guest_shells'] = res.deletedCount;
      }
    }
    if (present.has('guest_devices')) {
      const res = await this.conn.collection('guest_devices').deleteMany({ guest_id: { $in: guestIds } } as any).catch(() => null);
      if (res?.deletedCount) deleted['guest_devices'] = res.deletedCount;
    }

    // Sessions and tokens must die immediately, not in 30 days.
    for (const collection of ['pushtokens', 'devices', 'refreshsessions']) {
      if (!present.has(collection)) continue;
      const res = await this.conn.collection(collection)
        .deleteMany({ user_id: { $eq: String(userId) } } as any)
        .catch(() => null);
      if (res?.deletedCount) deleted[collection] = res.deletedCount;
    }

    // The account itself: anonymise in place so historic foreign keys stay
    // resolvable, then let DataRetentionService hard-delete after the window.
    // Mongoose treats `undefined` as "leave unchanged", so the identifiers are
    // removed with $unset — setting them to null would keep the PII column
    // populated and a later export would still hand it out.
    const scrubbed = await this.userModel.findOneAndUpdate(
      { id: { $eq: String(userId) } },
      {
        $set: {
          full_name: 'Deleted User',
          active: false,
          deleted_at: new Date(),
          deletion_reason: opts?.reason || 'pdpl_erasure_request',
        },
        $unset: {
          email: '',
          phone: '',
          password_hash: '',
          national_id: '',
          medical_record_number: '',
        },
        // Needs-review issue 757: bump the token version so access tokens already issued 401 on their next
        // request (auth.guard compares `tv`); `active: false` alone only stops the refresh.
        $inc: { token_version: 1 },
      },
      { new: true },
    );

    if (!scrubbed) throw new BadRequestException('user_not_found');

    // 23.2: the erasure itself stays in the trail (the person goes, the fact that it happened does not)
    await recordAudit(this.conn, {
      action: 'data_erasure', user_id: String(userId), role: (user as any).role, resource_kind: 'user', resource_id: String(userId),
      reason: opts?.reason || 'pdpl_erasure_request', severity: 'critical',
      details: { deleted: Object.values(deleted).reduce((a, b) => a + b, 0), anonymised: Object.values(anonymised).reduce((a, b) => a + b, 0) },
    });

    this.logger.warn(
      `PDPL erasure executed for ${userId}: ${Object.values(deleted).reduce((a, b) => a + b, 0)} rows deleted, ` +
      `${Object.values(anonymised).reduce((a, b) => a + b, 0)} anonymised`,
    );

    return {
      anonymised,
      deleted,
      erased_at: new Date().toISOString(),
      retention_note: 'Anonymised records are hard-deleted by the retention job after DATA_RETENTION_DAYS.',
    };
  }

  /**
   * Consent evidence (PDPL Art. 6): the immutable log a regulator asks for.
   * Stored per policy version; withdrawing stops further processing.
   */
  async recordConsent(userId: string, policyId: string, version: string, accepted: boolean) {
    if (!userId || !policyId || !version) throw new BadRequestException('consent_fields_required');
    const entry = { policy_id: String(policyId), version: String(version), accepted_at: new Date(), accepted: !!accepted };
    const user = await this.userModel.findOne({ id: { $eq: String(userId) } });
    if (!user) throw new BadRequestException('user_not_found');
    const history = Array.isArray((user as any).legal_consents) ? [...(user as any).legal_consents] : [];
    history.push(entry as any);
    await this.userModel.updateOne({ id: { $eq: String(userId) } }, { $set: { legal_consents: history } });
    return { ok: true, entry };
  }

  async getConsents(userId: string) {
    const user: any = await this.userModel.findOne({ id: { $eq: String(userId) } }, { legal_consents: 1 }).lean();
    if (!user) throw new BadRequestException('user_not_found');
    return { consents: user.legal_consents || [] };
  }

  /**
   * P17-17.6: banner-grade purpose choices. Both flags are strictly boolean —
   * the banner always sends an explicit decision per purpose; anything else
   * is rejected rather than guessed.
   */
  async setConsentChoices(
    userId: string,
    choices: { analytics: boolean; marketing: boolean; health_processing?: boolean; cross_border_transfer?: boolean },
  ) {
    if (typeof choices?.analytics !== 'boolean' || typeof choices?.marketing !== 'boolean') {
      throw new BadRequestException('consent_choice_invalid');
    }
    // B2: health-processing and cross-border-transfer consents are separate
    // purposes. When sent they must be explicit booleans; when omitted the
    // stored choice for that purpose is preserved, never silently reset.
    for (const k of ['health_processing', 'cross_border_transfer'] as const) {
      if (choices[k] !== undefined && typeof choices[k] !== 'boolean') {
        throw new BadRequestException('consent_choice_invalid');
      }
    }
    const user: any = await this.userModel.findOne({ id: { $eq: String(userId) } });
    if (!user) throw new BadRequestException('user_not_found');
    const prev = (user.consent_choices ?? {}) as Record<string, unknown>;
    const value: Record<string, unknown> = { analytics: choices.analytics, marketing: choices.marketing, updated_at: new Date() };
    for (const k of ['health_processing', 'cross_border_transfer'] as const) {
      if (typeof choices[k] === 'boolean') value[k] = choices[k];
      else if (typeof prev[k] === 'boolean') value[k] = prev[k];
    }
    await this.userModel.updateOne({ id: { $eq: String(userId) } }, { $set: { consent_choices: value } });
    return { ok: true, choices: value };
  }

  async getConsentChoices(userId: string) {
    const user: any = await this.userModel.findOne({ id: { $eq: String(userId) } }, { consent_choices: 1 }).lean();
    if (!user) throw new BadRequestException('user_not_found');
    return { choices: (user as any).consent_choices || {} };
  }

  /** P17-17.6: true unless the user explicitly refused analytics. */
  async analyticsAllowed(userId?: string | null): Promise<boolean> {
    if (!userId) return true;
    try {
      const user: any = await this.userModel.findOne({ id: { $eq: String(userId) } }, { consent_choices: 1 }).lean();
      if (!user) return true;
      const c = (user as any).consent_choices;
      if (!c || typeof c.analytics !== 'boolean') return true;
      return c.analytics === true;
    } catch {
      return true;
    }
  }
}
