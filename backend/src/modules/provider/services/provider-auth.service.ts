import { Injectable, BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnauthorizedException, Logger, Inject, Optional } from '@nestjs/common';
import { Model } from 'mongoose';
import * as bcrypt from '../../../common/password-hash';
import { isEmail } from 'class-validator';
import { JwtService } from '@nestjs/jwt';
import { ProviderAccount, ProviderProfile, ProviderAuditLog } from '../schemas';
import { ProviderAccountStatus, ProviderType, REQUIRED_DOCS_BY_PROVIDER_TYPE, PROVIDER_STATUS_TRANSITIONS , normalizeProviderType, isLaunchOpenProviderType } from '../provider.enums';
import { ProviderOtpService } from './provider-otp.service';
import { OtpPurpose } from '../schemas';
import { ProviderAccountRepository } from "./repositories/provideraccount.repository";
import { ProviderAccountProfileRepository } from "./repositories/provideraccountprofile.repository";
import { ProviderAuditLogRepository } from "./repositories/providerauditlog.repository";
import { ProviderSessionRepository } from "./repositories/providersession.repository";
import * as crypto from 'crypto';
import { revokeAllCredentialSessions } from '../../../common/credential-revocation';
import { RedisService } from '../../redis/redis.service';
import { findLinkedUser } from '../provider-credential';
import { enforcePasswordPolicy, dummyPasswordHash } from '../../../common/password-security.service';
import { LoginLockService } from '../../../common/login-lock.service';
import { creationMarketStamp } from '../../markets/account-market-stamp';

@Injectable()
export class ProviderAuthService {
  private logger = new Logger('ProviderAuth');
  constructor(
    @Inject('ProviderAccountRepository') private accounts: ProviderAccountRepository,
    @Inject('ProviderAccountProfileRepository') private profiles: ProviderAccountProfileRepository,
    @Inject('ProviderAuditLogRepository') private audit: ProviderAuditLogRepository,
    @Inject('ProviderSessionRepository') private sessions: ProviderSessionRepository,
    private readonly otp: ProviderOtpService,
    private readonly jwt: JwtService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly loginLock?: LoginLockService,
  ) {}

  private signToken(a: ProviderAccount) {
    return this.jwt.sign({ sub: a.id, id: a.id, role: 'provider', provider_type: a.provider_type, scope: 'provider', tv: Number((a as any).token_version ?? 0) });
  }
  private publicAccount(a: ProviderAccount) {
    return { id: a.id, email: a.email, provider_type: a.provider_type, status: a.status, email_verified: a.email_verified, onboarding_progress: a.onboarding_progress };
  }
  private validateEmail(email: string) {
    if (typeof email !== 'string' || email.length > 254 || !isEmail(email)) throw new BadRequestException('invalid email');
  }
  /** 16.2: the one password rule (10+ characters, not breached, within bcrypt's 72 bytes). */
  private validatePassword(p: string) {
    return enforcePasswordPolicy(p);
  }

  async register(input: { email: string; password: string; confirm_password: string; provider_type: ProviderType; meta?: any }) {
    this.validateEmail(input.email);
    await this.validatePassword(input.password);
    if (input.password !== input.confirm_password) throw new BadRequestException('passwords do not match');
    if (!Object.values(ProviderType).includes(input.provider_type)) throw new BadRequestException('invalid provider_type');
    // A11: five core verticals only at launch; closed types cannot register.
    if (!isLaunchOpenProviderType(input.provider_type)) throw new BadRequestException('provider_type_not_open');
    const email = input.email.toLowerCase().trim();
    const exists = await this.accounts.findOne({ email });
    if (exists) throw new ConflictException('email already registered');
    // P3.0b: the credential lives on users. Create the login identity first
    // (restricted until approval, like the onboarding wizard) and share its id.
    const users = this.db().collection('users');
    if (await users.findOne({ email })) throw new ConflictException('email already registered');
    const userId = crypto.randomUUID();
    const now = new Date();
    await users.insertOne({
      // EG-8: raw insert bypasses the market-scope plugin — stamp the login
      // identity and the provider account with the same resolved market.
      ...creationMarketStamp(),
      id: userId, email, full_name: '', password_hash: await bcrypt.hash(input.password, 12),
      role: 'guest', active: true, onboarding_only: true, token_version: 0, createdAt: now, updatedAt: now,
    });
    const acc = await this.accounts.create({ ...creationMarketStamp(), id: userId, user_id: userId, email, provider_type: input.provider_type, status: ProviderAccountStatus.EMAIL_UNVERIFIED, status_history: [{ from: '', to: ProviderAccountStatus.EMAIL_UNVERIFIED, by_user_id: 'system', by_role: 'system', at: new Date() }] });
    await this.profiles.create({ account_id: acc.id, provider_type: input.provider_type });
    await this.audit.create({ provider_account_id: acc.id, actor_id: acc.id, actor_role: 'provider', action: 'auth.register', target: { collection: 'provider_accounts', id: acc.id } });
    const otpRes = await this.otp.issue(email, OtpPurpose.EMAIL_VERIFICATION, { ip: input.meta?.ip, ua: input.meta?.ua, account_id: acc.id });
    return { account: this.publicAccount(acc), otp: otpRes, required_documents: REQUIRED_DOCS_BY_PROVIDER_TYPE[normalizeProviderType(input.provider_type) as ProviderType] ?? [] };
  }

  private db() {
    const db = (this.accounts as any).model?.db;
    if (!db) throw new Error('provider_accounts_db_unavailable');
    return db;
  }

  /** P3.0b: the users row that owns this account's credential (single source of truth). */
  private linkedUser(a: any): Promise<any | null> {
    return findLinkedUser(this.db(), a);
  }

  /** True when the users row linked to this provider account is banned (active=false). Lookup failures fail open to the account's own status checks. */
  private async isLinkedUserBanned(a: any): Promise<boolean> {
    const u: any = await this.linkedUser(a).catch(() => null);
    return !!u && u.active === false;
  }

  /** Create a device-bound provider refresh session and the login-shaped response. */
  private async openSession(a: any, deviceIdentifier?: string) {
    const refresh_token = crypto.randomBytes(40).toString('hex');
    const refresh_token_hash = await bcrypt.hash(refresh_token, 10);
    const session = await this.sessions.create({
      provider_account_id: a.id,
      device_identifier: deviceIdentifier || 'unknown',
      refresh_token_hash,
      status: 'active',
      expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) // 30 days
    });
    const p = await this.profiles.findOne({ account_id: a.id });
    const profileData = p ? p.toObject() : null;
    return {
      access_token: this.signToken(a),
      refresh_token,
      session_id: session.id,
      provider_id: a.id,
      provider_type: a.provider_type,
      role: 'provider',
      permissions: ['*'],
      profile_status: a.status,
      account: this.publicAccount(a),
      profile: profileData
    };
  }

  /** P3.0a: end every session derived from this account's credential (all stores). */
  private async revokeCredentialSessions(a: any, userId?: string) {
    const db = this.db();
    const res = await revokeAllCredentialSessions(db, this.redis?.getClient?.() ?? null, userId || a.user_id || a.id);
    // Unlinked legacy account (no user_id, id ≠ user id) is still revoked.
    if (!res.provider_accounts.includes(a.id)) {
      await db.collection('provider_accounts').updateOne({ id: a.id }, { $inc: { token_version: 1 } });
      await db.collection('provider_sessions').updateMany({ provider_account_id: a.id, status: 'active' }, { $set: { status: 'revoked', revoked_reason: 'credential_changed', revoked_at: new Date() } });
    }
    return res;
  }

  async login(input: { email: string; password: string; meta?: any }) {
    const email = (input.email || '').toLowerCase().trim();
    const ip = input.meta?.ip;
    // 16.2: one progressive lockout for every password sign-in, counted per identifier whether or not the account exists.
    await this.loginLock?.assertNotLocked(email, ip);
    const a = await this.accounts.findOne({ email });
    if (!a) {
      // The same bcrypt work as a real check, so an unknown e-mail does not answer faster.
      await bcrypt.compare(typeof input.password === 'string' ? input.password : '', await dummyPasswordHash());
      await this.loginLock?.recordFailure(email, ip);
      throw new UnauthorizedException('invalid credentials');
    }
    // P3.0b: verify against the linked users.password_hash only.
    const user = await this.linkedUser(a);
    if (!user) this.logger.warn(`provider_account_unlinked ${a.id}: no users row — run 2026-09-unify-provider-passwords`);
    const ok = !!user?.password_hash && typeof input.password === 'string' && await bcrypt.compare(input.password, user.password_hash);
    if (!ok) {
      if (!user?.password_hash) await bcrypt.compare(typeof input.password === 'string' ? input.password : '', await dummyPasswordHash());
      a.failed_login_attempts = (a.failed_login_attempts || 0) + 1;
      await a.save();
      await this.loginLock?.recordFailure(email, ip);
      throw new UnauthorizedException('invalid credentials');
    }
    // Only a caller who knows the password learns the state of the account (a suspended or banned account used to
    // answer "suspended" to anybody who typed its e-mail).
    // F09: suspended providers cannot start new sessions at all.
    if (a.status === ProviderAccountStatus.SUSPENDED) throw new ForbiddenException('account_suspended');
    // A banned linked user (admin ban sets users.active=false) must not start provider sessions either.
    if (user && user.active === false) throw new ForbiddenException('account_suspended');
    await this.loginLock?.recordSuccess(email, ip);
    a.failed_login_attempts = 0; a.locked_until = undefined as any; a.last_login_at = new Date(); await a.save();
    await this.audit.create({ provider_account_id: a.id, actor_id: a.id, actor_role: 'provider', action: 'auth.login', meta: { ip: input.meta?.ip, device: input.meta?.device_identifier } });
    return this.openSession(a, input.meta?.device_identifier);
  }

  /**
   * P3.0b change password (provider app). Verifies and writes users only,
   * then (P3.0a) ends every session of the credential and opens a fresh
   * provider session for this device.
   */
  async changePassword(principal: any, input: { current_password: string; new_password: string; device_identifier?: string; meta?: any }) {
    await this.validatePassword(input.new_password);
    const a = await this.accounts.findOne({ id: principal?.id });
    if (!a) throw new NotFoundException('provider_account_not_found');
    const user = await this.linkedUser(a);
    if (!user?.password_hash) throw new BadRequestException('provider_account_unlinked');
    const ok = typeof input.current_password === 'string' && await bcrypt.compare(input.current_password, user.password_hash);
    if (!ok) throw new UnauthorizedException('current_password_incorrect');
    await this.db().collection('users').updateOne({ id: user.id }, { $set: { password_hash: await bcrypt.hash(input.new_password, 12) } });
    await this.revokeCredentialSessions(a, user.id);
    const fresh = (await this.accounts.findOne({ id: a.id })) || a;
    await this.audit.create({ provider_account_id: a.id, actor_id: a.id, actor_role: 'provider', action: 'auth.password_change', meta: { ip: input.meta?.ip } });
    return this.openSession(fresh, input.device_identifier);
  }

  async refresh(input: { refresh_token: string; device_identifier: string; session_id: string; meta?: any }) {
    const session = await this.sessions.findOne({ id: input.session_id, status: 'active' });
    if (!session) {
      this.logger.warn(`Refresh failed: Session ${input.session_id} not found or revoked`);
      throw new UnauthorizedException('invalid session');
    }

    if (session.device_identifier !== input.device_identifier) {
      await this.sessions.model.updateOne({ id: input.session_id }, { status: 'revoked' });
      await this.audit.create({ provider_account_id: session.provider_account_id, actor_id: 'system', actor_role: 'system', action: 'auth.session_revoked', meta: { reason: 'device_mismatch' } });
      throw new UnauthorizedException('device mismatch');
    }

    if (new Date() > session.expires_at) {
      await this.sessions.model.updateOne({ id: input.session_id }, { status: 'revoked' });
      throw new UnauthorizedException('session expired');
    }

    const ok = await bcrypt.compare(input.refresh_token, session.refresh_token_hash);
    if (!ok) {
      await this.sessions.model.updateOne({ id: input.session_id }, { status: 'revoked' });
      throw new UnauthorizedException('invalid refresh token');
    }

    const a = await this.accounts.findOne({ id: session.provider_account_id });
    if (!a) throw new UnauthorizedException('account not found');

    // Strict Status Checks
    if (a.locked_until && a.locked_until.getTime() > Date.now()) throw new UnauthorizedException('account locked');
    const invalidStatuses = [ProviderAccountStatus.SUSPENDED, ProviderAccountStatus.REJECTED];
    if (invalidStatuses.includes(a.status)) throw new UnauthorizedException(`account ${a.status.toLowerCase()}`);
    if (await this.isLinkedUserBanned(a)) throw new UnauthorizedException('account suspended');

    // Refresh Token Rotation
    const new_refresh_token = crypto.randomBytes(40).toString('hex');
    session.refresh_token_hash = await bcrypt.hash(new_refresh_token, 10);
    session.expires_at = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await session.save();

    await this.audit.create({ provider_account_id: a.id, actor_id: a.id, actor_role: 'provider', action: 'auth.refresh', meta: { ip: input.meta?.ip, device: input.device_identifier } });

    const p = await this.profiles.findOne({ account_id: a.id });
    const profileData = p ? p.toObject() : null;

    return { 
      access_token: this.signToken(a),
      refresh_token: new_refresh_token,
      provider_id: a.id,
      provider_type: a.provider_type,
      role: 'provider',
      permissions: ['*'],
      profile_status: a.status,
      account: this.publicAccount(a),
      profile: profileData
    };
  }

  async logout(input: { session_id: string; user_id?: string; meta?: any }) {
    const session = await this.sessions.findOne({ id: input.session_id });
    // H-4: a provider may only revoke its own sessions — the session id alone is not proof of ownership.
    if (session && input.user_id && session.provider_account_id !== input.user_id) {
      throw new ForbiddenException('session_not_owned');
    }
    await this.sessions.model.updateOne({ id: input.session_id }, { status: 'revoked' });
    if (session) {
      await this.audit.create({ provider_account_id: session.provider_account_id, actor_id: session.provider_account_id, actor_role: 'provider', action: 'auth.logout', meta: { ip: input.meta?.ip } });
    }
    return { ok: true };
  }

  async sendOtp(input: { email: string; purpose: OtpPurpose; meta?: any }) {
    return this.otp.issue(input.email, input.purpose, { ip: input.meta?.ip, ua: input.meta?.ua });
  }

  async verifyEmail(input: { email: string; code: string; meta?: any }) {
    // During ONBOARDING the provider record lives in users/provider_profiles,
    // not provider_accounts — so the OTP check must not hard-require an account.
    const a = await this.accounts.findOne({ email: input.email.toLowerCase().trim() });
    await this.otp.verify(input.email, OtpPurpose.EMAIL_VERIFICATION, input.code, { ip: input.meta?.ip, ua: input.meta?.ua, account_id: a?.id });
    if (!a) return { ok: true, onboarding: true };
    if (!a.email_verified) {
      a.email_verified = true; a.email_verified_at = new Date();
      const allowed = PROVIDER_STATUS_TRANSITIONS[a.status] || [];
      if (allowed.includes(ProviderAccountStatus.EMAIL_VERIFIED)) {
        a.status_history.push({ from: a.status, to: ProviderAccountStatus.EMAIL_VERIFIED, by_user_id: a.id, by_role: 'provider', at: new Date() });
        a.status = ProviderAccountStatus.EMAIL_VERIFIED;
      }
      await a.save();
    }
    return { account: this.publicAccount(a), token: this.signToken(a) };
  }

  async forgotPassword(input: { email: string; meta?: any }) {
    const a = await this.accounts.findOne({ email: input.email.toLowerCase().trim() });
    // Always return a generic OK to prevent email enumeration
    if (!a) return { ok: true };
    await this.otp.issue(a.email, OtpPurpose.PASSWORD_RESET, { ip: input.meta?.ip, ua: input.meta?.ua, account_id: a.id });
    return { ok: true };
  }

  /** Non-consuming code check for the reset screen's OTP step. Generic OK
   *  when the account doesn't exist (anti-enumeration, same as forgot). */
  async verifyResetCode(input: { email: string; code: string; meta?: any }) {
    const a = await this.accounts.findOne({ email: input.email.toLowerCase().trim() });
    if (!a) throw new BadRequestException('no active code — please request a new one');
    return this.otp.check(input.email, OtpPurpose.PASSWORD_RESET, input.code, { ip: input.meta?.ip, ua: input.meta?.ua, account_id: a.id });
  }

  async resetPassword(input: { email: string; code: string; new_password: string; meta?: any }) {
    await this.validatePassword(input.new_password);
    const a = await this.accounts.findOne({ email: input.email.toLowerCase().trim() });
    if (!a) throw new NotFoundException();
    const user = await this.linkedUser(a);
    if (!user) throw new BadRequestException('provider_account_unlinked');
    await this.otp.verify(input.email, OtpPurpose.PASSWORD_RESET, input.code, { ip: input.meta?.ip, ua: input.meta?.ua, account_id: a.id });
    // P3.0b: the new credential is written to users only.
    await this.db().collection('users').updateOne({ id: user.id }, { $set: { password_hash: await bcrypt.hash(input.new_password, 12) } });
    a.failed_login_attempts = 0; a.locked_until = undefined as any;
    await a.save();
    // F09 + P3.0a: reset ends every session of this credential — provider
    // access (token_version) AND provider refresh sessions, plus the linked
    // user's patient sessions — then signs a fresh token for this device.
    await this.revokeCredentialSessions(a, user.id);
    const fresh = (await this.accounts.findOne({ id: a.id })) || a;
    await this.audit.create({ provider_account_id: a.id, actor_id: a.id, actor_role: 'provider', action: 'auth.password_reset' });
    return { account: this.publicAccount(fresh), token: this.signToken(fresh) };
  }

  /** 23.6 — the provider's own signed-in devices: active sessions, newest first. The device id is shown only as a short tail. */
  async listSessions(user: any, currentSessionId?: string) {
    const rows: any[] = await this.sessions.model
      .find({ provider_account_id: user.id, status: 'active', expires_at: { $gt: new Date() } }, { refresh_token_hash: 0 })
      .sort({ createdAt: -1 }).limit(50).lean();
    return rows.map((r) => ({
      session_id: r.id,
      device: r.device_identifier ? `…${String(r.device_identifier).slice(-4)}` : null,
      signed_in_at: r.createdAt ?? null,
      last_used_at: r.updatedAt ?? null,
      expires_at: r.expires_at,
      current: !!currentSessionId && r.id === currentSessionId,
    }));
  }

  /** 23.6 — the provider's own sign-in history (sign-up, sign-in, sign-out, password change, revoked sessions). */
  async history(user: any, page = 1, limit = 30) {
    const pageN = Math.max(1, Math.floor(page) || 1);
    const limitN = Math.max(1, Math.min(100, Math.floor(limit) || 30));
    const filter = { provider_account_id: user.id, action: { $in: ['auth.register', 'auth.login', 'auth.logout', 'auth.password_change', 'auth.session_revoked'] } };
    const [rows, total] = await Promise.all([
      this.audit.model.find(filter).sort({ createdAt: -1 }).skip((pageN - 1) * limitN).limit(limitN).lean() as Promise<any[]>,
      this.audit.model.countDocuments(filter),
    ]);
    const ip = (v: unknown) => { const m = /^(?:::ffff:)?(\d+)\.(\d+)\.\d+\.\d+$/.exec(String(v || '')); return m ? `${m[1]}.${m[2]}.*.*` : null; };
    return {
      total, page: pageN, limit: limitN,
      events: rows.map((r) => ({
        id: r.id, at: r.createdAt, action: r.action.replace(/^auth\./, ''),
        outcome: r.action === 'auth.session_revoked' ? 'revoked' : 'success',
        ip: ip(r.meta?.ip ?? r.ip),
        device: r.meta?.device ? `…${String(r.meta.device).slice(-4)}` : null,
        reason: r.meta?.reason ?? null,
      })),
    };
  }

  async me(user: any) {
    const a = await this.accounts.findOne({ id: user.id });
    if (!a) throw new NotFoundException();
    const p = await this.profiles.findOne({ account_id: a.id });
    return { account: this.publicAccount(a), profile: p?.toObject(), required_documents: REQUIRED_DOCS_BY_PROVIDER_TYPE[normalizeProviderType(a.provider_type) as ProviderType] ?? [] };
  }
}
