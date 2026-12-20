import { Injectable, Logger, CanActivate, ExecutionContext, ForbiddenException, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import type { AuthenticatorTransport } from '@simplewebauthn/server';
import Redis from 'ioredis';
import { storedPublicKeyBytes, webauthnOrigins, webauthnRpId } from './webauthn-config';
import { PasskeyCredential } from '../modules/auth/schemas/passkey-credential.schema';

export const STEP_UP_KEY = 'stepUp';
export const StepUp = () => SetMetadata(STEP_UP_KEY, true);

export const STEP_UP_TTL = 120; // 2 minutes

/**
 * Body binding (security tail): a step-up token was bound to `METHOD:path`
 * only, so a token minted for one payload could be replayed — within its
 * 2 minutes, by whoever holds the session + token — against the same route
 * with a different body (e.g. a different refund amount). The admin client
 * now mints the action as `METHOD:path#body=<sha256>` over the canonical
 * JSON body; the guard accepts that form AND the legacy body-less form
 * (older clients, body-less calls like DELETE/export), so nothing that
 * worked before breaks. Canonical = object keys sorted recursively, array
 * order kept, `undefined` object values dropped (as JSON.stringify drops
 * them): the BFF forwards the body without injecting fields, and canonical
 * form makes key order / whitespace irrelevant on both sides.
 */
export function canonicalStepUpBody(body: unknown): string {
  if (body === null || typeof body !== 'object') return JSON.stringify(body) ?? 'null';
  if (Array.isArray(body)) return `[${body.map((v) => canonicalStepUpBody(v === undefined ? null : v)).join(',')}]`;
  const entries = Object.entries(body as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStepUpBody(v)}`).join(',')}}`;
}

export function stepUpBodyHash(body: unknown): string {
  return createHash('sha256').update(canonicalStepUpBody(body)).digest('hex');
}

/** The action strings a token for this request may legitimately be bound to. */
export function stepUpActionCandidates(method: string, path: string, body: unknown): string[] {
  const legacy = `${method}:${path}`;
  if (body === undefined) return [legacy];
  return [legacy, `${legacy}#body=${stepUpBodyHash(body)}`];
}
/** Seconds a step-up WebAuthn challenge stays usable, in seconds. */
export const STEP_UP_CHALLENGE_TTL_SECONDS = 300;

interface StepUpRecord {
  user_id: string;
  action_hash: string;
  expires_at: number;
}

/**
 * C4: Step-up re-authentication for sensitive actions. A fresh passkey
 * assertion (Touch/Face ID) issues a short-lived step-up token bound to a
 * specific action. The token is single-use and expires in 2 minutes.
 */
@Injectable()
export class StepUpService {
  private static readonly logger = new Logger(StepUpService.name);
  constructor(@InjectModel(PasskeyCredential.name) private passkeyModel: Model<any>) {}

  private get origin() {
    return webauthnOrigins();
  }
  private get rpID() {
    return webauthnRpId();
  }

  /** Challenge for a step-up assertion; consumed by issueFromAssertion. */
  async startAssertion(userId: string) {
    const creds: any[] = await this.passkeyModel.find({ user_id: userId }).lean();
    if (!creds.length) throw new ForbiddenException('no_passkey_registered');
    const options = await generateAuthenticationOptions({
      rpID: this.rpID,
      userVerification: 'required',
      allowCredentials: creds.map((c) => ({
        id: c.credential_id,
        transports: (c.transports?.length ? c.transports : ['internal', 'hybrid']) as AuthenticatorTransport[],
      })),
    });
    await this.setChallenge(`webauthn_stepup:${userId}`, options.challenge, STEP_UP_CHALLENGE_TTL_SECONDS);
    return options;
  }

  protected async setChallenge(key: string, challenge: string, ttl: number): Promise<void> {
    const client = new Redis(process.env.REDIS_URL || 'redis://127.0.0.1:6379');
    try {
      await client.set(key, challenge, 'EX', ttl);
    } finally {
      await client.disconnect();
    }
  }

  protected async takeChallenge(key: string): Promise<string | null> {
    const client = new Redis(process.env.REDIS_URL || 'redis://127.0.0.1:6379');
    try {
      const value = await client.get(key);
      if (value) await client.del(key); // single-use, like the login challenge
      return value;
    } finally {
      await client.disconnect();
    }
  }

  /**
   * F-B2: step-up TOKEN records live in the same shared Redis store as the
   * WebAuthn challenges above. They previously sat in a process-local Map, so a
   * token issued by one backend instance was unverifiable on any other (and was
   * lost on restart) — behind more than one instance, step-up broke at random.
   * Protected so tests can substitute an in-memory store, like the challenge seam.
   */
  protected async setTokenRecord(hash: string, rec: StepUpRecord): Promise<void> {
    const client = new Redis(process.env.REDIS_URL || 'redis://127.0.0.1:6379');
    try {
      await client.set(`stepup:token:${hash}`, JSON.stringify(rec), 'EX', STEP_UP_TTL, 'NX');
    } finally {
      await client.disconnect();
    }
  }

  protected async takeTokenRecord(hash: string): Promise<StepUpRecord | null> {
    const client = new Redis(process.env.REDIS_URL || 'redis://127.0.0.1:6379');
    try {
      // GETDEL: read + burn in one atomic step — the token stays single-use even
      // when two instances race to verify it.
      const raw = await (client as any).getdel(`stepup:token:${hash}`);
      return raw ? (JSON.parse(raw) as StepUpRecord) : null;
    } finally {
      await client.disconnect();
    }
  }

  async issue(userId: string, action: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    // A store error propagates: never hand out a token that cannot be verified.
    await this.setTokenRecord(hash, {
      user_id: userId,
      action_hash: createHash('sha256').update(action).digest('hex'),
      expires_at: Date.now() + STEP_UP_TTL * 1000,
    });
    return token;
  }

  /**
   * Issue a step-up token for `action` after a FRESH passkey assertion.
   *
   * The token is only ever handed out here — never by an admin session alone —
   * so a stolen or idle admin token cannot authorize a sensitive action without a
   * new biometric/PIN verification. The assertion is verified against the stored
   * public key, which is the same proof a login requires.
   */
  async issueFromAssertion(userId: string, action: string, response: any): Promise<string> {
    // `response` is user-provided: only a plain string may reach the query, and both fields are matched with $eq so an object such as {$ne: ''} is never read as an operator.
    const credentialId = typeof response?.id === 'string' ? response.id : '';
    if (!credentialId) throw new ForbiddenException('unknown_credential');
    const cred: any = await this.passkeyModel.findOne({ user_id: { $eq: String(userId) }, credential_id: { $eq: credentialId } }).lean();
    if (!cred) throw new ForbiddenException('unknown_credential');
    const challenge = await this.takeChallenge(`webauthn_stepup:${userId}`);
    if (!challenge) throw new ForbiddenException('challenge_expired');
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: this.origin,
        expectedRPID: this.rpID,
        requireUserVerification: true,
        credential: {
          id: cred.credential_id,
          publicKey: storedPublicKeyBytes(cred.public_key),
          counter: cred.counter || 0,
          transports: (cred.transports || []) as AuthenticatorTransport[],
        },
      });
    } catch (e: any) {
      // Reason only: never the credential id, user id, challenge or signature.
      StepUpService.logger.warn(`step_up_rejected rp=${this.rpID} origins=${this.origin.join(',')} reason=${e?.message}`);
      throw new ForbiddenException('passkey_verification_failed');
    }
    if (!verification.verified) throw new ForbiddenException('passkey_verification_failed');
    await this.passkeyModel.updateOne(
      { credential_id: cred.credential_id },
      { $set: { counter: verification.authenticationInfo.newCounter, last_used_at: new Date() } },
    );
    return this.issue(userId, action);
  }

  async verify(userId: string, action: string, token: string): Promise<boolean> {
    return this.verifyAny(userId, [action], token);
  }

  /**
   * Verify against any of `actions` with ONE take: the token is burned on
   * the attempt whichever candidate matches (trying candidates through
   * repeated verify() calls would burn it on the first miss).
   */
  async verifyAny(userId: string, actions: string[], token: string): Promise<boolean> {
    const hash = createHash('sha256').update(token).digest('hex');
    let rec: StepUpRecord | null;
    try {
      rec = await this.takeTokenRecord(hash); // single-use: taken (burned) on every attempt
    } catch {
      return false; // fail closed: an unreachable store verifies nothing
    }
    if (!rec) return false;
    if (rec.expires_at < Date.now()) return false;
    if (rec.user_id !== userId) return false;
    return actions.some((action) => {
      const actionHash = createHash('sha256').update(action).digest('hex');
      return timingSafeEqual(Buffer.from(rec.action_hash), Buffer.from(actionHash));
    });
  }
}

/**
 * Guard: requires a valid step-up token on endpoints marked with @StepUp().
 * The token is passed as `X-Step-Up-Token` header.
 */
@Injectable()
export class StepUpGuard implements CanActivate {
  constructor(private reflector: Reflector, private stepUp: StepUpService, @InjectModel(PasskeyCredential.name) private passkeyModel: Model<any>) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<boolean>(STEP_UP_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!required) return true;
    const req = ctx.switchToHttp().getRequest();
    const user = req.user;
    if (!user) throw new ForbiddenException('authentication_required');

    // Step-up is a SECOND authentication and it fails CLOSED: an account with
    // no enrolled passkey cannot satisfy a @StepUp() route at all. Waiving the
    // check for non-enrolled accounts (the previous behaviour) left every
    // sensitive action protected by the base session alone for exactly the
    // accounts that never enrolled. Enrolment itself stays reachable — the
    // PasskeyController enroll endpoints are not @StepUp()-gated (SEC-1 gates
    // them conditionally instead: step-up once a credential exists, the
    // bootstrap login proof for the first one) — so a non-enrolled account
    // enrols first, then re-presents the factor here.
    // A failed lookup also denies (catch -> null): a security guard must not
    // fail open on a database error.
    const hasFactor = await this.passkeyModel.findOne({ user_id: user.id || user.sub }).lean().catch(() => null);
    if (!hasFactor) throw new ForbiddenException('step_up_enrolment_required');

    const token = req.headers['x-step-up-token'];
    if (!token) throw new ForbiddenException('step_up_required');
    const candidates = stepUpActionCandidates(req.method, req.path, req.body);
    if (!(await this.stepUp.verifyAny(user.id || user.sub, candidates, String(token)))) {
      throw new ForbiddenException('step_up_invalid');
    }
    return true;
  }
}
