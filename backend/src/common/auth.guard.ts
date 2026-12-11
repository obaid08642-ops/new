import { Injectable, CanActivate, ExecutionContext, Optional, UnauthorizedException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AdminSessionService } from '../modules/auth/admin-session.service';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { SetMetadata } from '@nestjs/common';
import { Request } from 'express';
import { UserRole } from './enums';
import { Permission, PERMISSIONS_KEY, CHECK_OWNERSHIP_KEY, OwnershipOptions } from './permissions';
import { roleSatisfies } from './rbac';
export { roleSatisfies } from './rbac';
import { ImpersonationSessionService } from './impersonation-session.service';
import { adminGateSatisfied } from './admin-gate.guard';
import { resolveEffectivePermissions } from './effective-permissions';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { setLogUser } from './structured-logger';
import { currentMarketContext } from '../modules/markets/market-context';

/**
 * Compatibility hook for RBAC mutation handlers. Effective permissions are no
 * longer cached in this guard, so there is no stale in-process entry to clear.
 */
export function invalidateDynamicRoleCache() {}

export const PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(PUBLIC_KEY, true);
export const ROLES_KEY = 'roles';
export const Roles = (...roles: Array<UserRole | string>) => SetMetadata(ROLES_KEY, roles);
/**
 * Marks an endpoint as self-service: the authenticated actor operates only on
 * their own resources (patient creating their own order, provider updating
 * their own profile, etc.). Unlike @Public(), it still requires a valid JWT;
 * unlike @Roles(), it does not restrict to a fixed role set. Ownership itself
 * is enforced at the service layer (owner checks) — this decorator is the
 * explicit declaration that satisfies the deny-by-default write guard.
 */
export const SELF_SERVICE_KEY = 'isSelfService';
export const SelfService = () => SetMetadata(SELF_SERVICE_KEY, true);

const PENDING_PROVIDER_ONBOARDING_PATH = /^\/api\/v1\/provider-onboarding\/(my-profile|step2|step3|submit|progress|contract)$/;

/**
 * Lead decision 2026-11-17 (G6 rest): a provider whose application was REJECTED or sent back for changes may see WHICH documents must be replaced (type, reason, status; never the file) and upload
 * the replacements, and nothing else: every other provider route stays behind the approval gate. `GET /provider/kyc/documents` (the full list, with file references) stays closed to them.
 */
const DOC_REPLACEMENT_STATUSES = new Set(['rejected', 'needs_changes']);
const DOC_REPLACEMENT_ROUTES: Array<{ method: string; path: RegExp }> = [
  { method: 'GET', path: /^\/api\/v1\/provider\/kyc\/replacements$/ },
  { method: 'POST', path: /^\/api\/v1\/provider\/kyc\/documents$/ },
];

/** Normalize role/provider_type aliases before evaluating @Roles. */
export function normalizeEffectiveRole(value: unknown): string {
  const role = String(value || '').trim().toLowerCase();
  const aliases: Record<string, string> = {
    laboratory: UserRole.LAB,
    lab: UserRole.LAB,
    radiology_center: UserRole.RADIOLOGY,
    radiology: UserRole.RADIOLOGY,
    hospital: UserRole.HOSPITAL,
    // A clinic/facility/center account is the facility scope (the provider app routes it to the
    // facility dashboard); without this its token matched no @Roles(HOSPITAL) route at all.
    clinic: UserRole.HOSPITAL,
    facility: UserRole.HOSPITAL,
    center: UserRole.HOSPITAL,
    hospital_admin: UserRole.HOSPITAL_ADMIN,
    pharmacy: UserRole.PHARMACY,
    pharmacist: UserRole.PHARMACIST,
    homecare: UserRole.HOME_CARE,
    home_care: UserRole.HOME_CARE,
    nursing: UserRole.NURSING,
    nurse: UserRole.NURSE,
  };
  return aliases[role] || role;
}

/** True when the user's role or provider_type (provider-auth tokens carry role 'provider') is one of `roles`. */
export function hasEffectiveRole(user: any, ...roles: string[]): boolean {
  const mine = getEffectiveRoles(user);
  return roles.some((r) => mine.includes(normalizeEffectiveRole(r)));
}

export function getEffectiveRoles(user: any): string[] {
  return Array.from(new Set([
    normalizeEffectiveRole(user?.role),
    normalizeEffectiveRole(user?.provider_type),
    normalizeEffectiveRole(user?.providerType),
  ].filter(Boolean)));
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private jwt: JwtService,
    private reflector: Reflector,
    @InjectConnection() private connection: Connection,
    private impersonationSessions: ImpersonationSessionService,
    @Optional() private adminIdle?: AdminSessionService,
  ) {}

  /** D-34: count requests refused by a security guard. Observes only — never throws. */
  private async auditBlocked(userId: unknown, path: string, message: string): Promise<void> {
    try {
      await (this.connection?.collection?.('security_events') as any)?.insertOne?.({
        type: 'blocked_request', at: new Date(), user_id: userId ?? null, path, message,
      });
    } catch {
      // Observability must never break auth on DB hiccups.
    }
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()]);
    const req = ctx.switchToHttp().getRequest<Request & { user?: any; impersonator?: any; impersonationSession?: any; auditInfo?: any }>();
    
    // Extract IP and User Agent
    // Express applies the configured trusted-proxy policy to req.ip. Reading a
    // caller-supplied X-Forwarded-For value directly would let a client forge
    // security audit attribution.
    const ip = req.ip || req.socket.remoteAddress || '';
    const userAgent = req.headers['user-agent'] || '';
    req.auditInfo = { ip, userAgent };

    const auth = req.headers.authorization || '';
    let token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    
    // Browser authentication is terminated by the admin BFF. The backend accepts
    // only the Authorization header forwarded by that trusted boundary.
    if (!token) {
      if (isPublic) return true;
      throw new UnauthorizedException('Missing token');
    }

    let payload: any;
    try {
      const secret = process.env.JWT_SECRET;
      if (!secret) throw new UnauthorizedException('JWT secret is not configured');
      payload = await this.jwt.verifyAsync(token, { secret });
    } catch (e) {
      if (isPublic) return true;
      throw new UnauthorizedException('Invalid token');
    }

    // Attach original user payload to request. Support tokens are validated against
    // durable session on every request, so revoke/expiry takes effect immediately.
    req.user = payload;
    // 20.3: every log line of this request now carries the account id (id only)
    setLogUser((payload as any)?.id ?? (payload as any)?.sub, (payload as any)?.role, (payload as any)?.impersonator?.id);
    // F09 session revocation: login access tokens carry `tv` (token_version).
    // Ban, suspend, password change and role change bump the stored version,
    // so stale tokens 401 on their next request. On public routes a stale
    // token degrades to anonymous, matching the existing invalid-token
    // leniency for public endpoints.
    //
    // The version is compared against the store that SIGNED the token:
    // provider-scope tokens are signed from provider_accounts.token_version,
    // everything else from users.token_version. Since P2.1 a provider account
    // shares its id with the linked user, so checking users first would
    // compare against the wrong counter (suspend would not revoke, and a
    // provider password reset would lock the provider out).
    //
    // Tokens without `tv` (impersonation/support sessions — validated against
    // their durable session above — health-passport QR tokens, and access
    // tokens issued before this release, max 1h) are not version-checked.
    const subjectId = payload?.id || payload?.sub;
    if (subjectId && payload?.tv !== undefined && payload?.tv !== null) {
      // Throw-safe lookup: test doubles may return non-promises or throw
      // synchronously. A lookup FAILURE degrades to "unknown subject" (the
      // version check is skipped, as before); a lookup that succeeds and
      // finds NO row is different — the account was deleted (admin permanent
      // delete / users deleteUser hard-delete the row without a token_version
      // bump to compare against), so its still-unexpired access token must
      // die now, not at the 1 h expiry. The old `?? 0` default let a deleted
      // account whose token carried tv 0 straight through. Same for a
      // deactivated user (`active: false` toggled without a bump): login
      // already refuses them, and now so does every authenticated request.
      const lookup = async (fn: () => any): Promise<{ row: any; failed: boolean }> => {
        try { return { row: (await fn()) || null, failed: false }; } catch { return { row: null, failed: true }; }
      };
      const { row: current, failed: lookupFailed } = payload?.scope === 'provider'
        ? await lookup(() => this.connection.collection('provider_accounts').findOne(
          { id: subjectId }, { projection: { token_version: 1 } },
        ))
        : await lookup(() => this.connection.collection('users').findOne(
          { id: subjectId }, { projection: { token_version: 1, active: 1 } },
        ));
      const currentTv = Number(current?.token_version ?? 0);
      const tokenTv = Number(payload.tv);
      const subjectGone = !lookupFailed && (!current || (payload?.scope !== 'provider' && current.active === false));
      if (subjectGone || tokenTv !== currentTv) {
        if (isPublic) {
          req.user = undefined;
          return true;
        }
        throw new UnauthorizedException('session_revoked');
      }
    }
    // 21.7: a sign-in that was ended ("sign out other devices", sign-out, logout-all) refuses its access tokens at once,
    // not when the 1 h token expires. A lookup failure degrades to "not revoked", like the version check above.
    if (payload?.sid && subjectId) {
      const ended = await (async () => {
        try { return await this.connection.collection('revoked_sessions').findOne({ sid: payload.sid }, { projection: { _id: 1 } }); } catch { return null; }
      })();
      if (ended) {
        if (isPublic) {
          req.user = undefined;
          return true;
        }
        throw new UnauthorizedException('session_revoked');
      }
    }
    // C2: Admin device allow-list — MANDATORY for every admin/super_admin JWT.
    // Device-bound, never IP-bound (mobile IPs rotate). Any admin API call from
    // an unregistered device is rejected. The device-management endpoints and
    // login are exempt so the owner can enroll devices.
    try {
      const path = String((req as any).path || (req as any).originalUrl || (req as any).url || '').split('?')[0];
      const isAdminRole = payload?.role === 'admin' || payload?.role === 'super_admin'
        || (Array.isArray(payload?.roles) && payload.roles.some((r: string) => /admin/i.test(r)));
      const isDeviceEndpoint = /\/admin\/devices(\/|$)/.test(path) || /\/auth\/(login|heartbeat)/.test(path);
      if (isAdminRole && !isPublic) {
        // C3: an admin token is only honoured when it came through the admin gate (the BFF),
        // on EVERY path, not just /api/v1/admin/* (96 admin routes live elsewhere).
        if (!adminGateSatisfied(req.headers as any)) {
          // D-34: count requests refused by a security guard (blocked_requests on the ops page).
          await this.auditBlocked(payload?.id || payload?.sub, path, 'admin_gate_required').catch(() => undefined);
          throw new ForbiddenException('admin_gate_required');
        }
      }
      if (isAdminRole && !isDeviceEndpoint && !isPublic) {
        const uid = payload?.id || payload?.sub;
        if (uid) {
          const devId = String((req.headers as any)?.['x-admin-device'] || '');
          const { createHash } = require('crypto');
          const dev = devId.length >= 16 && await this.connection.collection('admin_devices').findOne(
            { user_id: uid, device_hash: createHash('sha256').update(devId).digest('hex'), revoked: { $ne: true } },
          ).catch(() => null);
          if (!dev) {
            // D-34: count requests refused by a security guard (blocked_requests on the ops page).
            await this.auditBlocked(uid, path, 'device_not_enrolled').catch(() => undefined);
            throw new ForbiddenException('device_not_enrolled');
          }
          // C5: sliding 15-minute idle window for admin sessions.
          if (this.adminIdle) {
            if (await this.adminIdle.isIdleExpired(uid)) {
              throw new UnauthorizedException('admin_session_idle_expired');
            }
            await this.adminIdle.touch(uid);
          }
        }
      }
    } catch (e: any) {
      if (e?.message === 'device_not_enrolled' || e?.message === 'admin_session_idle_expired' || e?.status === 403 || e?.status === 401) throw e;
      // Observability must never break auth on DB hiccups (fail-open here would
      // defeat the lock; fail-closed would lock everyone on a blip) — fail OPEN
      // but only when the lookup itself errored, never on a negative result.
    }
    if (payload?.scope === 'impersonation') {
      const context = await this.impersonationSessions.validate(payload);
      req.impersonator = context.impersonator;
      req.impersonationSession = context.session;
      req.auditInfo = { ...req.auditInfo, impersonator_id: context.impersonator.id, impersonation_session_id: context.session.id, target_user_id: payload.id || payload.sub };
    }

    // A provider JWT is not itself proof of operational approval. Pending KYC
    // accounts may access only their own onboarding/contract steps; every other
    // provider operation fails closed until the provider account is approved.
    if (payload?.scope === 'provider') {
      // F-A9: this lookup used to be the one unwrapped DB call in the guard — a
      // DB hiccup surfaced as an unhandled 500. Degrade to a typed 503 instead
      // (never fail open: the approval gate below depends on this row).
      let account: any;
      try {
        account = await this.connection.collection('provider_accounts').findOne(
          { id: payload.id }, { projection: { status: 1 } },
        );
      } catch {
        throw new ServiceUnavailableException('provider_account_lookup_failed');
      }
      if (!account) throw new UnauthorizedException('provider_account_not_found');
      const path = String((req as any).path || (req as any).originalUrl || (req as any).url || '').split('?')[0];
      // B2: a restricted account (lapsed licence) keeps its login to finish existing work and upload the renewed licence; new bookings/orders/offers are refused by assertProviderLicenceCurrent.
      const status = String(account.status || '').toLowerCase();
      const method = String((req as any).method || 'GET').toUpperCase();
      const replacementRoute = DOC_REPLACEMENT_STATUSES.has(status) && DOC_REPLACEMENT_ROUTES.some((r) => r.method === method && r.path.test(path));
      if (status !== 'approved' && status !== 'restricted' && !PENDING_PROVIDER_ONBOARDING_PATH.test(path) && !replacementRoute) {
        throw new ForbiddenException('provider_approval_required');
      }
    }

    // Header-based impersonation carries no case, purpose, approval, expiry,
    // target scope or durable session proof. Do not substitute identities until
    // a separately governed impersonation-session contract exists.
    const impersonateUserId = req.headers['x-impersonate-user-id'] as string;
    if (impersonateUserId) {
      throw new ForbiddenException('impersonation_session_required');
    }

    // Role check (fallback compatibility) — hierarchy-aware: super_admin
    // satisfies @Roles(ADMIN); nothing else inherits (fixes the A1 bug where
    // super_admin accounts were 403'd out of every admin controller).
    const effectiveRoles = getEffectiveRoles(payload);
    // A @Public route is open to everyone: signing in must not turn it into a 403. Without this a
    // class-level @Roles(ADMIN) was applied to its public handlers (medicine search, provider
    // directory, legal pages, feature flags) whenever the caller sent a token, i.e. for every
    // signed-in patient and provider.
    if (isPublic) return true;
    const roles = this.reflector.getAllAndOverride<Array<UserRole | string>>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (roles && roles.length && !roles.some(required => roleSatisfies(normalizeEffectiveRole(String(required)), effectiveRoles))) {
      throw new ForbiddenException('Insufficient role');
    }

    // Fine-grained Permission check — one resolver is shared with the
    // impersonation-session validator, so a permission cannot grant session
    // creation and then fail solely because the actor uses a custom role.
    const requiredPermissions = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (requiredPermissions && requiredPermissions.length) {
      const userPermissions = await resolveEffectivePermissions(this.connection, payload);
      const hasPermission = requiredPermissions.every(p => userPermissions.includes(p));
      if (!hasPermission) {
        throw new ForbiddenException('Insufficient permissions');
      }
    }

    // Ownership Isolation check. SEC-3: the plain built-in admin role grants nothing (owner decision 29), so an
    // admin bypasses ownership only when they actually hold a permission (custom role / direct grant / owner);
    // super_admin always may. A permissionless admin is treated like any other non-owner.
    const ownershipOptions = this.reflector.getAllAndOverride<OwnershipOptions>(CHECK_OWNERSHIP_KEY, [ctx.getHandler(), ctx.getClass()]);
    let ownershipBypass = payload.role === UserRole.SUPER_ADMIN;
    if (!ownershipBypass && ownershipOptions && payload.role === UserRole.ADMIN) {
      ownershipBypass = (await resolveEffectivePermissions(this.connection, payload).catch(() => [])).length > 0;
    }
    if (ownershipOptions && !ownershipBypass) {
      const resourceId = req.params[ownershipOptions.paramName || 'id'] ||
                         req.query[ownershipOptions.paramName || 'id'] ||
                         req.body?.[ownershipOptions.paramName || 'id'];
      
      if (resourceId) {
        const modelName = ownershipOptions.model;
        const model = this.connection.model(modelName);
        if (model) {
          // Attempt string match or ObjectId match ($eq-wrapped: resourceId
          // arrives from params/query/body and must never be read as a
          // query-operator object).
          const query = { id: { $eq: resourceId } };
          const resource = (await model.findOne(query).lean()) as any;
          if (!resource) {
            throw new NotFoundException(`Resource ${modelName} not found`);
          }

          const userId = payload.id;
          const facilityId = payload.facility_id || payload.parent_provider_account_id;

          const isOwner = resource[ownershipOptions.ownerField] === userId;
          let isProvider = false;
          
          if (ownershipOptions.providerField) {
            const pField = resource[ownershipOptions.providerField];
            isProvider = pField === userId || (facilityId && pField === facilityId);
          }

          if (!isOwner && !isProvider) {
            throw new ForbiddenException('Access denied: You do not own this resource');
          }
        }
      }
    }

    // SEC-3 market binding: an authenticated account writes in ITS market, not in whatever market the client
    // header names. The X-Market hint stays for anonymous catalogue browsing and for permission-gated admin
    // surfaces; for a patient/provider/guest write, a known account market that differs from the resolved
    // context is refused instead of stamping child rows into the wrong market (where scoped reads then hide
    // them). Legacy accounts with no stamped market are not blocked (backfill stamps them); reads are not
    // bound, so cross-market catalogue browsing keeps working. Auth routes are exempt: signing in and guest
    // conversion are how an account acquires its market in the first place.
    const marketCtx = currentMarketContext();
    const method = String((req as any).method || 'GET').toUpperCase();
    const reqPath = String((req as any).path || (req as any).originalUrl || (req as any).url || '').split('?')[0];
    if (marketCtx && subjectId && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
      && payload?.role !== UserRole.ADMIN && payload?.role !== UserRole.SUPER_ADMIN
      && payload?.scope !== 'impersonation' && !/\/auth\//.test(reqPath)) {
      let accountMarket: unknown;
      try {
        const row: any = await this.connection.collection(payload?.scope === 'provider' ? 'provider_accounts' : 'users')
          .findOne({ id: subjectId }, { projection: { market_id: 1 } });
        accountMarket = row?.market_id;
      } catch { accountMarket = undefined; }
      if (typeof accountMarket === 'string' && accountMarket && accountMarket !== marketCtx.market_id) {
        await this.auditBlocked(subjectId, reqPath, 'market_mismatch').catch(() => undefined);
        throw new ForbiddenException('market_mismatch');
      }
    }

    return true;
  }
}

import { createParamDecorator } from '@nestjs/common';
export const CurrentUser = createParamDecorator((data: string, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest();
  return data ? req.user?.[data] : req.user;
});

/** Blocks guest accounts from member-only areas (insurance, family, records). */
@Injectable()
export class NoGuestsGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    // Block by flag OR by role — a missing is_guest flag must never grant access
    if (req.user?.is_guest || req.user?.role === 'guest') {
      throw new ForbiddenException('هذه الميزة تتطلب إنشاء حساب — Registration required');
    }
    return true;
  }
}
