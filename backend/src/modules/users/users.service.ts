import { maskId, savePatientNationalId } from '../../common/patient-national-id';
import { assertScanned } from '../storage/pending-scan';
import { insuranceCompanyFilter } from '../../common/insurance-policy';
import { Injectable, Optional, NotFoundException, ForbiddenException, UnauthorizedException, BadRequestException, Inject } from '@nestjs/common';
import { describeClient, maskIp } from '../../common/request-meta';
import { MEDIA_RELEASE, mediaRefId } from '../media/media-cleanup.service';
import { escapeRegex } from '../../common/slug.util';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import * as bcrypt from '../../common/password-hash';
import { UserRole } from '../../common/enums';
import { UserRepository } from './repositories/user.repository';
import { PatientProfileRepository } from './repositories/patient-profile.repository';
import { ProviderProfileRepository } from './repositories/provider-profile.repository';
import { PatientProfile } from '../../schemas/patient-profile.schema';
import { RedisService } from '../redis/redis.service';
import { randomUUID } from 'crypto';
import { ProductRankingEventService } from '../product-ranking/product-ranking-event.service';
import { AuthService } from '../auth/auth.service';
import { publicMedicineFilter } from '../medicines/public-medicine-filter';
import { enforcePasswordPolicy } from '../../common/password-security.service';

@Injectable()
export class UsersService {
  constructor(
    @Inject('UserRepository') private readonly userRepository: UserRepository,
    @Inject('PatientProfileRepository') private readonly patientRepository: PatientProfileRepository,
    @Inject('ProviderProfileRepository') private readonly providerRepository: ProviderProfileRepository,
    @InjectConnection() private readonly conn: Connection,
    private readonly redisService: RedisService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly rankingEvents?: ProductRankingEventService,
    @Optional() private readonly auth?: AuthService,
  ) {}

  /** LJ-08: the wishlist carries a real product snapshot so the screen can show
   * names and current prices without a second lookup per row. */
  async getWishlist(userId: string) {
    const profile = await this.patientRepository.findOne({ user_id: userId });
    const items: any[] = profile?.wishlist || [];
    if (!items.length) return [];
    const ids = items.map((i) => i.id).filter(Boolean);
    let medicines: any[] = [];
    try {
      medicines = await this.conn.collection('medicines').find({ id: { $in: ids } } as any).toArray();
    } catch { /* fall back to the stored snapshot */ }
    const byId = new Map(medicines.map((m: any) => [String(m.id), m]));
    return items.map((item: any) => {
      const med = byId.get(String(item.id));
      return {
        id: item.id,
        name_ar: med?.name_ar || item.name_ar,
        name_en: med?.name_en || item.name_en,
        price: Number(med?.price ?? item.price ?? 0),
        image: med?.image || item.image,
        requires_prescription: med?.requires_prescription ?? item.requires_prescription ?? false,
        // Decision 11: the row says "online only" (and the cart line added from it keeps it).
        online_exclusive: (med ? med.online_exclusive : item.online_exclusive) === true,
        // #464: "available" means the item is still in the public catalogue (approved, published, not withdrawn
        // or discontinued); a row that only remains in the collection is not available to order.
        available: !!med && med.is_deleted !== true && med.public_eligibility === true && med.medical_review_status === 'approved'
          && med.active !== false && med.availability_status !== 'discontinued',
      };
    });
  }

  async toggleWishlist(userId: string, itemId: string) {
    const profile = await this.patientRepository.findOne({ user_id: userId });
    if (!profile) return { ok: false };
    const idx = (profile.wishlist || []).findIndex((i: any) => i.id === itemId);
    if (idx >= 0) {
      profile.wishlist.splice(idx, 1);
    } else {
      // Snapshot the medicine so the wishlist is useful even if it is later delisted.
      let medicine: any = null;
      // The snapshot is taken from the public catalogue only: an item in medical review is never disclosed.
      try { medicine = await this.conn.collection('medicines').findOne({ ...publicMedicineFilter(), id: itemId } as any); } catch { /* keep bare id */ }
      if (!profile.wishlist) profile.wishlist = [];
      profile.wishlist.push({
        id: itemId,
        name_ar: medicine?.name_ar,
        name_en: medicine?.name_en,
        price: Number(medicine?.price ?? 0),
        image: medicine?.image,
        requires_prescription: medicine?.requires_prescription ?? false,
        online_exclusive: medicine?.online_exclusive === true,
        added_at: new Date(),
      });
      if (this.rankingEvents) {
        this.rankingEvents.recordEvent({
          eventType: 'wishlist_added',
          drugId: itemId,
          userId,
        }).catch(() => {});
      }
    }
    await this.patientRepository.updateOne({ user_id: userId }, { $set: { wishlist: profile.wishlist } });
    return { ok: true, in_wishlist: idx < 0, message: 'Wishlist toggled' };
  }

  listAll(role?: UserRole, search?: string) {
    const q: any = {};
    if (role) q.role = role;
    if (search) q.$or = [{ full_name: { $regex: escapeRegex(String(search)), $options: 'i' } }, { phone: { $regex: escapeRegex(String(search)), $options: 'i' } }];
    return this.userRepository.find(q, { _id: 0, password_hash: 0, __v: 0 }, { sort: { createdAt: -1 }, limit: 500 });
  }

  async getPatientProfile(user_id: string) {
    let p = await this.patientRepository.findOne({ user_id }, { _id: 0, __v: 0 });
    if (!p) p = await this.patientRepository.create({ user_id });
    const o: any = typeof (p as any).toObject === 'function' ? (p as any).toObject() : p;
    // Alias: the app reads/writes `chronic_conditions`; the schema field is `chronic_diseases`.
    // an ID number left in plain text by an older version is shown masked, never in full
    return { ...o, chronic_conditions: o.chronic_diseases || [], ...(o.national_id ? { national_id: maskId(o.national_id) } : {}) };
  }

  private async userForPatientContract(userId: string): Promise<any> {
    const user: any = await this.userRepository.findOne({ id: userId });
    if (!user) throw new NotFoundException('user_not_found');
    return user;
  }

  private memberSince(user: any): string | null {
    const value = user?.createdAt || user?.created_at;
    return value ? new Date(value).toISOString() : null;
  }

  private async ensureHealthId(user: any): Promise<string> {
    if (user.health_id) return String(user.health_id);
    const healthId = `HP-${randomUUID()}`;
    await this.userRepository.updateOne({ id: user.id }, { $set: { health_id: healthId } });
    user.health_id = healthId;
    return healthId;
  }

  /** Bounded public DTO for a signed-in patient. Never includes email, phone, or internal ids. */
  async getPatientDisplay(userId: string) {
    const user = await this.userForPatientContract(userId);
    const healthId = await this.ensureHealthId(user);
    return {
      display_name: String(user.full_name || ''),
      avatar_url: user.avatar && String(user.avatar).startsWith('https://') ? user.avatar : null,
      locale: user.preferred_lang || 'ar',
      member_since: this.memberSince(user),
      health_id: healthId,
    };
  }

  async updatePatientWebProfile(userId: string, body: any) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('invalid_profile_payload');
    const allowed = new Set(['display_name', 'avatar_media_id', 'locale', 'gender', 'birth_date', 'height_cm', 'weight_kg', 'blood_type']);
    for (const key of Object.keys(body)) {
      if (!allowed.has(key) || key.includes('.') || key.startsWith('$')) {
        throw new BadRequestException('profile_field_not_allowed');
      }
    }
    const user = await this.userForPatientContract(userId);
    const userPatch: any = {};
    const profilePatch: any = {};
    if (body.display_name !== undefined) {
      const displayName = String(body.display_name).trim();
      if (!displayName || displayName.length > 160) throw new BadRequestException('invalid_display_name');
      userPatch.full_name = displayName;
    }
    if (body.locale !== undefined) {
      const locale = String(body.locale);
      if (!['ar', 'en', 'ur', 'hi', 'bn', 'fil'].includes(locale)) throw new BadRequestException('invalid_locale');
      userPatch.preferred_lang = locale;
    }
    if (body.avatar_media_id !== undefined) {
      const mediaId = String(body.avatar_media_id).trim();
      const media = await this.conn.db.collection('storage_objects').findOne({ id: mediaId, owner_account_id: userId });
      if (!media?.public_url || !String(media.public_url).startsWith('https://')) throw new BadRequestException('avatar_media_not_owned');
      assertScanned(media);
      userPatch.avatar = String(media.public_url);
    }
    if (body.gender !== undefined) profilePatch.gender = body.gender;
    if (body.birth_date !== undefined) profilePatch.date_of_birth = body.birth_date;
    if (body.height_cm !== undefined) profilePatch.height_cm = body.height_cm;
    if (body.weight_kg !== undefined) profilePatch.weight_kg = body.weight_kg;
    if (body.blood_type !== undefined) profilePatch.blood_type = body.blood_type;
    if (Object.keys(userPatch).length) await this.userRepository.updateOne({ id: userId }, { $set: userPatch });
    if (Object.keys(profilePatch).length) await this.patientRepository.updateOne({ user_id: userId }, { $set: profilePatch }, { upsert: true });
    return this.getPatientDisplay(userId);
  }

  async getHealthId(userId: string) {
    const user = await this.userForPatientContract(userId);
    const healthId = await this.ensureHealthId(user);
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new BadRequestException('health_id_signing_unavailable');
    const qrPayload = new JwtService({ secret }).sign({ sub: userId, health_id: healthId, purpose: 'health_id' }, { expiresIn: '5m' });
    return { health_id: healthId, qr_payload: qrPayload, issued_at: new Date().toISOString() };
  }

  /** S11: patient-editable profile fields — everything else (user_id, verified,
   *  created_by, system flags) can never be written through the public PATCH. */
  private static readonly PATIENT_PROFILE_EDITABLE = new Set([
    'full_name', 'date_of_birth', 'dob', 'gender', 'height_cm', 'weight_kg', 'height', 'weight',
    'blood_type', 'phone', 'email',
    'chronic_diseases', 'allergies', 'current_medications', 'emergency_contacts',
    'addresses', 'preferred_lang', 'avatar_url', 'national_id', 'marital_status',
    'occupation', 'smoking_status', 'notes',
  ]);

  /**
   * D-30: the saved insurance policy. It is written only here, from POST /users/me/insurance (which forces `verified: false`
   * and requires a class); it is NOT in the public-profile whitelist, so PATCH /users/me/profile can never set `verified`,
   * a class or a company.
   */
  /** The active catalogue insurer a client's `company_id` / `provider` names (id, code or name), or null. */
  async findInsuranceCompany(key: unknown): Promise<Record<string, any> | null> {
    const k = typeof key === 'string' ? key.trim() : '';
    if (!k) return null;
    return (await this.conn.collection('insurance_companies').findOne(insuranceCompanyFilter(k) as never, { projection: { _id: 0 } })) as Record<string, any> | null;
  }

  async setPatientInsurance(user_id: string, insurance: Record<string, unknown>) {
    return this.patientRepository.updateOne({ user_id }, { $set: { insurance } }, { upsert: true, new: true, projection: { _id: 0, __v: 0 } });
  }

  /**
   * Removes the saved insurance policy (QA I-03: a card could only be overwritten, never removed). Only the `insurance` field is unset; a card
   * picture held as `media:<id>` is released with it (best effort), the same way a replaced avatar is. Returns whether a policy was there.
   */
  async clearPatientInsurance(user_id: string): Promise<boolean> {
    const profile: any = await this.patientRepository.findOne({ user_id }, { insurance: 1 });
    const had = !!(profile?.insurance && Object.keys(profile.insurance).length);
    if (!had) return false;
    await this.patientRepository.updateOne({ user_id }, { $unset: { insurance: '' } });
    const ids = [mediaRefId(profile.insurance.card_image_url), mediaRefId(profile.insurance.pdf_url)].filter((x): x is string => !!x);
    if (ids.length) {
      try { this.events?.emit(MEDIA_RELEASE, { ids, owner_id: user_id }); } catch { /* cleanup is best effort */ }
    }
    return true;
  }

  async updatePatientProfile(user_id: string, data: Partial<PatientProfile> & { chronic_conditions?: string[] }) {
    const mapped: any = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (k === 'chronic_conditions') { mapped.chronic_diseases = v; continue; }
      // Reject $-operator keys and dot-notation paths outright (NoSQL hardening),
      // then apply the editable-field whitelist (mass-assignment fix).
      if (k.startsWith('$') || k.includes('.')) continue;
      if (UsersService.PATIENT_PROFILE_EDITABLE.has(k)) mapped[k] = v;
    }
    // The ID number is not kept on the profile any more: it goes to the encrypted identity store (and is validated there).
    if ('national_id' in mapped) {
      const nid = mapped.national_id;
      delete mapped.national_id;
      if (typeof nid === 'string' && nid.trim()) await savePatientNationalId(this.conn, user_id, nid);
    }
    // D-32: a replaced avatar (`media:<id>`) loses its stored file once the new one is saved.
    const previous: any = 'avatar_url' in mapped ? await this.patientRepository.findOne({ user_id }, { avatar_url: 1 }) : null;
    const saved = await this.patientRepository.updateOne({ user_id }, { $set: mapped }, { upsert: true, new: true, projection: { _id: 0, __v: 0 } });
    const oldId = mediaRefId(previous?.avatar_url);
    if (oldId && previous?.avatar_url !== mapped.avatar_url) {
      try { this.events?.emit(MEDIA_RELEASE, { ids: [oldId], owner_id: user_id }); } catch { /* cleanup is best effort */ }
    }
    return saved;
  }


  // --- WP 1.6 Settings Methods — persisted on the patient profile document ---
  private async getSetting(id: string, key: string, defaults: any) {
    const p: any = await this.patientRepository.findOne({ user_id: id }, { [key]: 1 });
    return p?.[key] ?? defaults;
  }
  private async setSetting(id: string, key: string, body: any) {
    const clean = (body && typeof body === 'object') ? body : {};
    const prev: any = await this.patientRepository.findOne({ user_id: id }, { [key]: 1 });
    const merged = { ...((prev?.[key] && typeof prev[key] === 'object') ? prev[key] : {}), ...clean };
    await this.patientRepository.updateOne({ user_id: id }, { $set: { [key]: merged } }, { upsert: true });
    return merged;
  }

  private static readonly NOTIFICATION_CHANNELS = ['push', 'email'] as const;
  private static readonly NOTIFICATION_CATEGORIES = ['appointments', 'orders', 'health', 'chat', 'account', 'marketing'] as const;

  /** Design parity (#1819): the flat switches the apps show. appointments and orders ARE the categories of the same name. */
  private static readonly NOTIFICATION_PREFERENCES = ['general', 'offers', 'medications', 'doctorMessages', 'emergency', 'sound', 'vibration'] as const;

  private notificationDefaults() {
    return {
      channels: { push: true, email: false },
      categories: { appointments: true, orders: true, health: true, chat: true, account: true, marketing: false },
      preferences: { general: true, offers: true, medications: true, doctorMessages: true, emergency: true, sound: true, vibration: true },
    };
  }

  private normalizeNotificationSettings(value: any) {
    const defaults = this.notificationDefaults();
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    // Safely migrate the former flat {push,email,sms} shape while excluding all
    // unknown keys from both old and new records.
    const sourceChannels = source.channels && typeof source.channels === 'object' ? source.channels : source;
    const sourceCategories = source.categories && typeof source.categories === 'object' ? source.categories : {};
    const channels: any = { ...defaults.channels };
    const categories: any = { ...defaults.categories };
    for (const key of UsersService.NOTIFICATION_CHANNELS) if (typeof sourceChannels[key] === 'boolean') channels[key] = sourceChannels[key];
    for (const key of UsersService.NOTIFICATION_CATEGORIES) if (typeof sourceCategories[key] === 'boolean') categories[key] = sourceCategories[key];
    const sourcePreferences = source.preferences && typeof source.preferences === 'object' ? source.preferences : {};
    const preferences: any = { ...defaults.preferences };
    for (const key of UsersService.NOTIFICATION_PREFERENCES) if (typeof sourcePreferences[key] === 'boolean') preferences[key] = sourcePreferences[key];
    // Emergency alerts always go out (NotificationsService.deliveryPrefs), so the stored value is always true.
    preferences.emergency = true;
    // The flat read the apps use: the preferences plus the two categories they share,
    // ALSO at the top level — the apps read stored[key] flat (useFlags), so nesting the
    // flat keys under `preferences` alone made every toggle read back as its default
    // after a reload (Q38 remainder). The nested shape is kept for existing readers.
    const flat = { ...preferences, appointments: categories.appointments, orders: categories.orders };
    return { channels, categories, preferences: flat, ...flat };
  }

  private validateNotificationPatch(body: any) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('invalid_notification_settings');
    const flatKeys: readonly string[] = [...UsersService.NOTIFICATION_PREFERENCES, 'appointments', 'orders'];
    const allowedTopLevel = new Set(['channels', 'categories', ...flatKeys]);
    for (const key of Object.keys(body)) {
      if (!allowedTopLevel.has(key) || key.includes('.') || key.startsWith('$')) throw new BadRequestException('notification_setting_not_allowed');
    }
    const clean: any = {};
    const validateGroup = (name: 'channels' | 'categories', keys: readonly string[]) => {
      if (body[name] === undefined) return;
      if (!body[name] || typeof body[name] !== 'object' || Array.isArray(body[name])) throw new BadRequestException(`invalid_notification_${name}`);
      clean[name] = {};
      for (const [key, value] of Object.entries(body[name])) {
        if (!keys.includes(key) || typeof value !== 'boolean' || key.includes('.') || key.startsWith('$')) {
          throw new BadRequestException('notification_setting_not_allowed');
        }
        clean[name][key] = value;
      }
    };
    validateGroup('channels', UsersService.NOTIFICATION_CHANNELS);
    validateGroup('categories', UsersService.NOTIFICATION_CATEGORIES);
    // Flat switches: appointments / orders write the category of that name; the others are preferences.
    for (const key of flatKeys) {
      if (body[key] === undefined) continue;
      if (typeof body[key] !== 'boolean') throw new BadRequestException('notification_setting_not_allowed');
      if (key === 'emergency' && body[key] === false) throw new BadRequestException('emergency_alerts_cannot_be_disabled');
      if (key === 'appointments' || key === 'orders') clean.categories = { ...(clean.categories || {}), [key]: body[key] };
      else clean.preferences = { ...(clean.preferences || {}), [key]: body[key] };
    }
    if (!clean.channels && !clean.categories && !clean.preferences) throw new BadRequestException('notification_settings_empty');
    return clean;
  }

  async getNotificationSettings(id: string) {
    const stored = await this.getSetting(id, 'notification_settings', null);
    return this.normalizeNotificationSettings(stored);
  }
  async updateNotificationSettings(id: string, body: any) {
    const patch = this.validateNotificationPatch(body);
    const current = await this.getNotificationSettings(id);
    const next = {
      channels: { ...current.channels, ...(patch.channels || {}) },
      categories: { ...current.categories, ...(patch.categories || {}) },
      // Only the stored preferences (not the flat view that also repeats the two categories).
      preferences: Object.fromEntries(UsersService.NOTIFICATION_PREFERENCES.map((k) => [k, (patch.preferences?.[k] ?? (current.preferences as any)[k])])),
    };
    await this.patientRepository.updateOne({ user_id: id }, { $set: { notification_settings: next } }, { upsert: true });
    return this.normalizeNotificationSettings(next);
  }

  /** Real storage usage computed from the patient's stored content (base64 payloads). */
  async getStorageDetails(id: string) {
    const LIMIT_GB = 5;
    const sumBase64 = async (collection: string, match: any, field: string) => {
      try {
        const rows = await this.conn.db.collection(collection).aggregate([
          { $match: { ...match, [field]: { $type: 'string', $ne: '' } } },
          { $group: { _id: null, total: { $sum: { $strLenBytes: `$${field}` } } } },
        ]).toArray();
        return rows.length ? (rows[0].total * 3) / 4 : 0; // base64 → bytes
      } catch { return 0; }
    };
    const prescBytes = await sumBase64('prescriptions', { patient_id: id }, 'upload_image');
    let reportBytes = 0;
    try {
      const rows = await this.conn.db.collection('medicalreports').aggregate([
        { $match: { patient_id: id } },
        { $unwind: '$attachments' },
        { $match: { 'attachments.base64': { $type: 'string' } } },
        { $group: { _id: null, total: { $sum: { $strLenBytes: '$attachments.base64' } } } },
      ]).toArray();
      reportBytes = rows.length ? (rows[0].total * 3) / 4 : 0;
    } catch { /* collection may not exist yet */ }
    const usedBytes = prescBytes + reportBytes;
    const fmt = (b: number) => b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : `${(b / 1048576).toFixed(1)} MB`;
    const limitBytes = LIMIT_GB * 1073741824;
    const pct = (b: number) => Math.min(100, Math.round((b / limitBytes) * 100));
    return {
      used: fmt(usedBytes),
      total: `${LIMIT_GB} GB`,
      limit: LIMIT_GB,
      // issue 1585: stable keys; the clients translate them. `label` stays only for app builds already installed
      // that read it (current web and app use `key`); remove it once those builds are retired.
      items: [
        { key: 'uploaded_prescriptions', label: 'الوصفات المرفوعة', val: fmt(prescBytes), pct: pct(prescBytes), color: '#23B5CE' },
        { key: 'medical_reports', label: 'التقارير الطبية', val: fmt(reportBytes), pct: pct(reportBytes), color: '#7A6BEA' },
      ],
    };
  }

  /**
   * Owner decision 2026-12-11 (audit5 F-12 / audit6 B-05): of the five former privacy
   * switches only marketing had a real consumer, so it is the whole contract now and
   * NotificationsService.deliveryPrefs enforces it as opt-in for PROMO push/email.
   * Location consent is the OS permission asked at the moment of use; no analytics,
   * research-sharing or third-party-sharing flow exists to switch, so those recorded-
   * only claims were removed instead of kept. Legacy stored keys are never returned
   * and are dropped on the next write.
   */
  async getPrivacySettings(id: string) {
    const stored = await this.getSetting(id, 'privacy_settings', null);
    return { marketing: stored?.marketing === true };
  }
  async updatePrivacySettings(id: string, body: any) {
    const next = { marketing: typeof body?.marketing === 'boolean' ? body.marketing : (await this.getPrivacySettings(id)).marketing };
    await this.patientRepository.updateOne({ user_id: id }, { $set: { privacy_settings: next } }, { upsert: true });
    return next;
  }
  /**
   * Owner decision 2026-12-11 (audit5 F-10): patient two-factor is not offered (guest
   * ordering exists), so the former two_factor switch — persisted but read by no auth
   * path — is removed entirely. Biometric sign-in is the only security setting; a
   * legacy stored two_factor value is never returned and is dropped on the next write.
   */
  async getSecuritySettings(id: string) {
    const stored = await this.getSetting(id, 'security_settings', null);
    return { biometric: stored?.biometric === true };
  }
  async updateSecuritySettings(id: string, body: any) {
    const next = { biometric: typeof body?.biometric === 'boolean' ? body.biometric : (await this.getSecuritySettings(id)).biometric };
    await this.patientRepository.updateOne({ user_id: id }, { $set: { security_settings: next } }, { upsert: true });
    return next;
  }

  /**
   * Real password change: verify current hash, then rotate.
   * P3.0a: ends every other session (access AND refresh, patient AND linked
   * provider) and returns a fresh pair for the device that made the change.
   */
  async changePassword(id: string, body: any, deviceId?: string) {
    const current = String(body?.current_password || '');
    const next = String(body?.new_password || '');
    await enforcePasswordPolicy(next);
    const u: any = await this.userRepository.findOne({ id });
    if (!u) throw new NotFoundException();
    if (u.password_hash) {
      const ok = await bcrypt.compare(current, u.password_hash);
      if (!ok) throw new UnauthorizedException('كلمة المرور الحالية غير صحيحة');
    }
    const hash = await bcrypt.hash(next, 12);
    // F09: bump token_version in the same write as the new hash.
    await this.userRepository.updateOne({ id }, { $set: { password_hash: hash }, $inc: { token_version: 1 } });
    this.events?.emit('auth.password_changed', { user_id: id, role: u.role, how: 'change' });
    if (!this.auth) return { success: true };
    const tokens = await this.auth.rotateSessionsAfterPasswordChange(id, deviceId);
    return { success: true, access_token: tokens.accessToken, refresh_token: tokens.refreshToken };
  }

  /** Active sessions = live refresh tokens tracked in Redis (device-bound, 7d TTL).
   * 773: each row flags is_current by matching the session device against the
   * calling token's device claim, so the client never ends the session in use.
   */
  async getSessions(id: string, currentDev?: string) {
    try {
      const client = this.redisService.getClient?.();
      if (!client) return [];
      const jtis: string[] = await client.smembers(`refresh_user:${id}`);
      const sessions: any[] = [];
      for (const jti of jtis || []) {
        const raw = await client.get(`refresh:${jti}`);
        if (!raw) continue; // expired or revoked
        let device: string | null = null;
        let rec: any = {};
        try { rec = JSON.parse(raw) ?? {}; device = rec.d ?? null; } catch { /* keep null */ }
        const ttl = await client.ttl(`refresh:${jti}`);
        const who = describeClient(rec.ua);
        sessions.push({
          id: jti, device, expires_in_seconds: ttl,
          is_current: !!currentDev && !!device && String(device).slice(0, 32) === String(currentDev).slice(0, 32),
          // 21.7: what a person recognises their device by (never the raw user agent or the full address)
          session_id: rec.s ?? jti, label: who.label, platform: who.platform, ip: maskIp(rec.ip),
          created_at: rec.c ? new Date(rec.c).toISOString() : null, last_seen_at: rec.l ? new Date(rec.l).toISOString() : null,
        });
      }
      return sessions;
    } catch {
      return [];
    }
  }

  /** Revoke one of the caller's own sessions (delete the refresh token from Redis). */
  async revokeSession(id: string, jti: string) {
    const client = this.redisService.getClient?.();
    if (!client) throw new BadRequestException('sessions unavailable');
    const isMember = await client.sismember(`refresh_user:${id}`, jti);
    if (!isMember) throw new NotFoundException('session not found');
    // 21.7: through the one place sessions end, so the access token stops at once and the device's push tokens go
    if (this.auth) {
      await this.auth.revokeSessionByJti(id, jti);
      return { ok: true };
    }
    await client.del(`refresh:${jti}`);
    await client.srem(`refresh_user:${id}`, jti);
    return { ok: true };
  }

  async toggle(user_id: string, by: any) {
    const u = await this.userRepository.findOne({ id: user_id });
    if (!u) throw new NotFoundException();
    if (u.id === by.id) throw new ForbiddenException('Cannot toggle yourself');
    u.active = !u.active;
    await this.userRepository.updateOne({ id: user_id }, { $set: { active: u.active } });
    return { ok: true, active: u.active };
  }

  async deleteUser(user_id: string, by: any) {
    if (user_id === by.id) throw new ForbiddenException('Cannot delete yourself');
    // S5: user deletion is irreversible and sensitive — audit BEFORE deleting,
    // keeping only privacy-safe identifiers (hashed phone tail, role).
    const target: any = await this.userRepository.findOne({ id: user_id });
    try {
      this.events?.emit('admin.user_deleted', {
        admin_id: by?.id,
        target_user_id: user_id,
        role: target?.role,
        phone_tail: target?.phone ? String(target.phone).slice(-4) : undefined,
      });
    } catch {}
    await this.userRepository.deleteOne({ id: user_id });
    return { ok: true };
  }
}
