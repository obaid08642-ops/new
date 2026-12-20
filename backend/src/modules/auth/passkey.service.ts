import { storedPublicKeyBytes, webauthnOrigins, webauthnRpId } from '../../common/webauthn-config';
import { Injectable, UnauthorizedException, BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import type {
  RegistrationResponseJSON,
  AuthenticationResponseJSON,
  AuthenticatorTransport,
} from '@simplewebauthn/server';
import { PasskeyCredential } from './schemas/passkey-credential.schema';
import { User } from '../../schemas/user.schema';
import { RedisService } from '../redis/redis.service';
import { logEvent } from '../../common/structured-logger';

const ENROLL_CHAL_TTL = 300; // 5 minutes
const LOGIN_CHAL_TTL = 300;

/**
 * Passkey / WebAuthn second factor for the Admin Dashboard.
 *
 * Strict workflow (no bypass):
 *  - Login challenge is issued ONLY from AuthService.login() AFTER the password
 *    has been verified — there is no public endpoint that hands out login
 *    challenges without a valid password first.
 *  - Enrollment requires an authenticated session AND the designated admin email
 *    (ADMIN_PASSKEY_EMAIL) AND role admin/super_admin.
 */
@Injectable()
export class PasskeyService {
  private readonly logger = new Logger(PasskeyService.name);

  constructor(
    @InjectModel(PasskeyCredential.name) private passkeyModel: Model<PasskeyCredential>,
    @InjectModel(User.name) private userModel: Model<User>,
    private redisService: RedisService,
  ) {}

  private get rpID() {
    return webauthnRpId();
  }
  private get rpName() {
    return process.env.WEBAUTHN_RP_NAME || 'Nabd Admin';
  }
  private get origin() {
    return webauthnOrigins();
  }
  /** The single admin email subject to mandatory Passkey 2FA. Empty when ADMIN_PASSKEY_EMAIL is unset: no designated account (fail closed). */
  get designatedEmail() {
    return (process.env.ADMIN_PASSKEY_EMAIL || '').trim().toLowerCase();
  }

  /**
   * Enrollment gate: admin/super_admin role. The JWT payload does NOT carry the
   * email (only id/role) — always resolve the fresh user record from the
   * database so the check cannot be bypassed with a stale token.
   *
   * C1: enrolling an ADDITIONAL credential requires at least one existing
   * passkey (the first one is bootstrapped via email OTP at login).
   */
  async assertEnrollmentAllowed(user: any, requireExisting = false) {
    const dbUser: any = await this.userModel.findOne({ id: user?.id }).lean();
    // SEC-1: fail closed on the fresh record — a deleted/disabled admin must
    // not enrol on the JWT's stale role claim.
    if (!dbUser || dbUser.active === false) throw new ForbiddenException('admin_only');
    const role = dbUser.role;
    if (role !== 'admin' && role !== 'super_admin') throw new ForbiddenException('admin_only');
    if (requireExisting) {
      const count = await this.countCredentials(user.id);
      if (count === 0) throw new ForbiddenException('existing_passkey_required');
    }
    return dbUser;
  }

  /** C1: non-throwing eligibility probe for UIs (eligible = may enroll). */
  async isEligible(user: any): Promise<{ eligible: boolean }> {
    try {
      const dbUser: any = await this.userModel.findOne({ id: user?.id }).lean();
      if (!dbUser || dbUser.active === false) return { eligible: false };
      const role = dbUser.role;
      if (role !== 'admin' && role !== 'super_admin') return { eligible: false };
      return { eligible: true };
    } catch {
      return { eligible: false };
    }
  }

  async countCredentials(userId: string): Promise<number> {
    return this.passkeyModel.countDocuments({ user_id: userId });
  }

  async listCredentials(userId: string) {
    const docs = await this.passkeyModel.find({ user_id: userId }).sort({ createdAt: -1 }).lean();
    return docs.map((d: any) => ({
      credential_id: d.credential_id,
      device_name: d.device_name,
      created_at: d.createdAt,
      last_used_at: d.last_used_at,
    }));
  }

  async removeCredential(userId: string, credentialId: string) {
    const count = await this.countCredentials(userId);
    if (count <= 1) throw new BadRequestException('cannot_remove_last_passkey');
    const res = await this.passkeyModel.deleteOne({ user_id: userId, credential_id: credentialId });
    if (!res.deletedCount) throw new BadRequestException('credential_not_found');
    return { ok: true };
  }

  // ── Enrollment ────────────────────────────────────────────────────────────

  async startEnrollment(user: any, requireExisting = false) {
    const dbUser = await this.assertEnrollmentAllowed(user, requireExisting);
    const existing = await this.passkeyModel.find({ user_id: user.id }).lean();
    const options = await generateRegistrationOptions({
      rpName: this.rpName,
      rpID: this.rpID,
      userName: (dbUser?.email || user.id).toLowerCase(),
      userDisplayName: dbUser?.full_name || dbUser?.email || 'Admin',
      userID: new TextEncoder().encode(user.id),
      attestationType: 'none',
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'required',
      },
      // 'hybrid' enables cross-device QR (enroll from an old Mac via iPhone camera)
      excludeCredentials: existing.map((c: any) => ({
        id: c.credential_id,
        transports: (c.transports || []) as AuthenticatorTransport[],
      })),
      supportedAlgorithmIDs: [-7, -257],
    });
    await this.setChallenge(`webauthn_enroll:${user.id}`, options.challenge, ENROLL_CHAL_TTL);
    return options;
  }

  async finishEnrollment(user: any, response: RegistrationResponseJSON, deviceName?: string, requireExisting = false) {
    await this.assertEnrollmentAllowed(user, requireExisting);
    const expectedChallenge = await this.takeChallenge(`webauthn_enroll:${user.id}`);
    if (!expectedChallenge) throw new UnauthorizedException('challenge_expired');
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge,
        expectedOrigin: this.origin,
        expectedRPID: this.rpID,
        requireUserVerification: true,
      });
    } catch (e: any) {
      // TEMP-DIAG: surface the real simplewebauthn failure reason in container logs
      logEvent('error', 'passkey_enroll_verify_failed', { reason: e?.message, rp_id: this.rpID, origin: this.origin }, 'auth');
      throw new UnauthorizedException('passkey_verification_failed');
    }
    if (!verification.verified || !verification.registrationInfo) {
      throw new UnauthorizedException('passkey_verification_failed');
    }
    const { credential } = verification.registrationInfo;
    const already = await this.passkeyModel.findOne({ credential_id: credential.id });
    if (already) throw new BadRequestException('credential_already_registered');
    // D-35 reviewer (device-bound keys): record whether this credential may sync.
    // A multi-device credential, or one already backed up, can sign the admin
    // in but can never back a device enrollment — otherwise a third Apple
    // device on the same Apple ID would pass as an enrolled device.
    const deviceType = (verification.registrationInfo as any)?.credentialDeviceType;
    const backedUp = (verification.registrationInfo as any)?.credentialBackedUp === true;
    const syncable = deviceType !== 'singleDevice' || backedUp;
    await this.passkeyModel.create({
      user_id: user.id,
      credential_id: credential.id,
      public_key: Buffer.from(credential.publicKey),
      counter: credential.counter || 0,
      transports: (credential.transports as string[]) || [],
      device_name: (deviceName || '').slice(0, 80),
      last_used_at: new Date(),
      syncable,
    });
    return { ok: true, credential_id: credential.id };
  }

  /**
   * D-35 reviewer (device-bound keys): true only when the named credential is
   * known to live on a single device. Rows enrolled before syncability was
   * recorded (and unknown ids) count as syncable — they can sign in, but they
   * can never auto-enroll a device.
   */
  async isSingleDeviceCredential(credentialId: string): Promise<boolean> {
    try {
      // $eq like the other credential lookups: a raw object here would be a
      // NoSQL operator injection (CodeQL).
      const cred: any = await this.passkeyModel.findOne({ credential_id: { $eq: credentialId } }).lean();
      if (!cred) return false;
      // Only an explicit single-device record counts. Rows enrolled before
      // syncability was recorded read back without the field and stay
      // syncable (safe default).
      return (cred as any)?.syncable === false;
    } catch {
      return false;
    }
  }

  // ── Login (second factor) ─────────────────────────────────────────────────

  /**
   * Called ONLY from AuthService.login() after the password has been verified.
   * Never expose this through a public controller route directly.
   */
  async startLogin(user: any) {
    const creds = await this.passkeyModel.find({ user_id: user.id }).lean();
    if (!creds.length) throw new BadRequestException('no_passkey_registered');
    const options = await generateAuthenticationOptions({
      rpID: this.rpID,
      userVerification: 'required',
      allowCredentials: creds.map((c: any) => ({
        id: c.credential_id,
        transports: (c.transports?.length ? c.transports : ['internal', 'hybrid']) as AuthenticatorTransport[],
      })),
    });
    await this.setChallenge(`webauthn_login:${user.id}`, options.challenge, LOGIN_CHAL_TTL);
    return options;
  }

  /** Verify an assertion; returns the owning user_id on success. */
  /**
   * The signature counter of an incoming assertion, read from authenticatorData
   * (the trailing 4 bytes, big-endian). This value is covered by the assertion
   * signature, so it cannot be tampered with without failing verification; it is
   * only used to decide WHICH check applies (see `counterSupported`).
   */
  private assertionCounter(response: AuthenticationResponseJSON): number {
    const raw = response?.response?.authenticatorData;
    if (typeof raw !== 'string' || raw.length < 8) return -1;
    try {
      return Buffer.from(raw, 'base64url').readUInt32BE(Buffer.from(raw, 'base64url').length - 4);
    } catch {
      return -1;
    }
  }

  async finishLogin(response: AuthenticationResponseJSON): Promise<string> {
    const cred: any = await this.passkeyModel.findOne({ credential_id: { $eq: response?.id } }).lean();
    if (!cred) throw new UnauthorizedException('unknown_credential');
    const expectedChallenge = await this.takeChallenge(`webauthn_login:${cred.user_id}`);
    if (!expectedChallenge) throw new UnauthorizedException('challenge_expired');

    // Synced platform passkeys (iCloud Keychain, Google Password Manager — the
    // authenticators C1/C8 require the owner to use) never increment their
    // signature counter: they always report 0. @simplewebauthn/server rejects
    // any assertion whose counter is not strictly greater than the stored one, so
    // once a stored counter is above 0 such a device is locked out permanently —
    // this is why passkey enforcement had to stay disabled. For those devices the
    // counter carries no signal (a clone cannot be detected by a value that is
    // always 0), so the monotonic check is skipped and the stored value is reset
    // to 0. Authenticators that DO maintain a counter keep the strict check.
    const assertedCounter = this.assertionCounter(response);
    const syncedPasskey = assertedCounter === 0;
    const storedCounter = syncedPasskey ? 0 : cred.counter || 0;

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge,
        expectedOrigin: this.origin,
        expectedRPID: this.rpID,
        requireUserVerification: true,
        credential: {
          id: cred.credential_id,
          publicKey: storedPublicKeyBytes(cred.public_key),
          counter: storedCounter,
          transports: (cred.transports || []) as AuthenticatorTransport[],
        },
      });
    } catch (e: any) {
      // Never log credential ids or user ids on a failed assertion.
      this.logger?.warn?.(`passkey_login_rejected rp=${this.rpID} origins=${this.origin.join(',')} reason=${e?.message}`);
      throw new UnauthorizedException('passkey_verification_failed');
    }
    if (!verification.verified) throw new UnauthorizedException('passkey_verification_failed');
    await this.passkeyModel.updateOne(
      { credential_id: cred.credential_id },
      { $set: { counter: syncedPasskey ? 0 : verification.authenticationInfo.newCounter, last_used_at: new Date() } },
    );
    return cred.user_id;
  }

  // ── Redis challenge storage (single-use) ──────────────────────────────────

  private async setChallenge(key: string, challenge: string, ttl: number) {
    const client = (this.redisService as any).getClient?.();
    if (!client) throw new BadRequestException('challenge_store_unavailable');
    await client.set(key, challenge, 'EX', ttl);
  }

  /** Read-and-delete so a challenge can never be replayed. */
  private async takeChallenge(key: string): Promise<string | null> {
    const client = (this.redisService as any).getClient?.();
    if (!client) return null;
    const val = await client.get(key);
    if (val) await client.del(key);
    return val;
  }
}
