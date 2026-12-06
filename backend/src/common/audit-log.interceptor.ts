import { Injectable, NestInterceptor, ExecutionContext, CallHandler, RequestMethod, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { AuditService } from '../modules/security/security.module';
import { PUBLIC_KEY, ROLES_KEY } from './auth.guard';
import { UserRole } from './enums';

export const AUDITED_KEY = 'audited';

export interface AuditMetadata {
  model: string;
  idParam?: string; // route param name (e.g. 'id')
  action?: string;   // custom action string
}

/**
 * Keys whose values must never land in the audit store in cleartext.
 * Audit logs are long-lived and broadly readable; credentials, OTP material,
 * national identifiers and payment instruments would otherwise expand the
 * breach scope of every audited mutation. H-9: contact details, person names,
 * addresses and medical keys join them — the same PII families the structured
 * logger masks (common/structured-logger.ts PII_KEY). Name matching uses the
 * compound forms only, so display_name and other descriptive fields stay
 * visible as change evidence.
 */
const SENSITIVE_KEY_PATTERN =
  /password|passwd|secret|token|otp|national[_-]?id|iqama|passport|iban|card[_-]?number|cvv|cvc|biometric|private[_-]?key|api[_-]?key|phone|mobile|tel|e[_-]?mail|full[_-]?name|first[_-]?name|last[_-]?name|user[_-]?name|address|diagnos|prescription|medical|medication|allerg|symptom|complaint|lab[_-]?result|vitals|health[_-]?(record|data|condition)|dob|birth|insurance[_-]?(no|number)|policy[_-]?(no|number)/i;

const REDACTED = '[REDACTED]';
const MAX_AUDIT_BODY_CHARS = 10_000;

export function redactAuditValue(value: any, depth = 0): any {
  if (depth > 6) return REDACTED;
  if (Array.isArray(value)) return value.map((v) => redactAuditValue(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const key of Object.keys(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        // Preserve {old,new} diff-pair shape with redacted values so audits
        // keep change evidence without leaking secrets (spec contract).
        const v = (value as any)[key];
        out[key] = (v && typeof v === 'object' && !Array.isArray(v) && 'old' in v && 'new' in v)
          ? { old: REDACTED, new: REDACTED }
          : REDACTED;
      } else {
        out[key] = redactAuditValue(value[key], depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function redactAuditBody(body: any): any {
  const redacted = redactAuditValue(body);
  try {
    const serialized = JSON.stringify(redacted);
    if (serialized && serialized.length > MAX_AUDIT_BODY_CHARS) return REDACTED;
  } catch {
    return REDACTED;
  }
  return redacted;
}

/**
 * Decorator to mark controller routes for automated audit logging and data diffing.
 */
export const Audited = (metadata: AuditMetadata) => SetMetadata(AUDITED_KEY, metadata);

const WRITE_METHODS: ReadonlySet<number> = new Set([RequestMethod.POST, RequestMethod.PUT, RequestMethod.PATCH, RequestMethod.DELETE]);
const ADMIN_WRITE_ROLES: ReadonlySet<string> = new Set<string>([UserRole.ADMIN, UserRole.SUPER_ADMIN]);

export interface DefaultAuditRouteMeta {
  method?: number;
  paths: string[];
  roles: string[];
  isPublic: boolean;
}

/**
 * E-6 (part 2) / FP-A-38: which routes this interceptor audits by DEFAULT, without @Audited — a write method on
 * an admin surface: a route under /admin, or a route only admin roles may call (the admin SPA's compat mounts
 * live outside the /admin prefix: /coupons, /system, /medicines/admin/…). Public routes are never default-audited:
 * an unauthenticated caller must not be able to mint audit rows. Exported so `audit-coverage.spec.ts` pins this
 * exact rule against the whole admin write surface — one implementation, two callers.
 */
export function isDefaultAuditedAdminWrite(meta: DefaultAuditRouteMeta): boolean {
  if (meta.isPublic) return false;
  if (meta.method === undefined || !WRITE_METHODS.has(meta.method)) return false;
  if (meta.paths.some((p) => /^\/admin(\/|$)/.test(p))) return true;
  return meta.roles.length > 0 && meta.roles.every((r) => ADMIN_WRITE_ROLES.has(r));
}

const asPathList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);
const joinPaths = (...parts: string[]): string => '/' + parts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');

@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  constructor(
    private reflector: Reflector,
    @InjectConnection() private connection: Connection,
    private auditService: AuditService,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<any>> {
    const request = context.switchToHttp().getRequest();
    const handler = context.getHandler();

    const auditMeta = this.reflector.get<AuditMetadata>(
      AUDITED_KEY,
      handler,
    );

    if (!auditMeta) {
      // FP-A-38 default-on: an admin write with no @Audited metadata still leaves an audit row — who, from
      // where, which route, and the (redacted) request body. There is no model metadata, so no before/after
      // diff; the row lands in the same hash-chained AuditService store as @Audited rows.
      const meta = this.defaultAuditMeta(context, handler);
      if (!isDefaultAuditedAdminWrite(meta)) {
        return next.handle();
      }
      const route = meta.paths[0];
      const methodName = RequestMethod[meta.method as number] ?? String(meta.method);
      return next.handle().pipe(
        tap(async () => {
          try {
            const user = request.user;
            const ip = request.ip || request.socket?.remoteAddress;
            await this.auditService.write({
              action: 'admin_write',
              user_id: user?.id,
              role: user?.role,
              ip: typeof ip === 'string' ? ip : undefined,
              user_agent: request.headers['user-agent'],
              resource_kind: route,
              resource_id: typeof request.params?.id === 'string' ? request.params.id : undefined,
              details: {
                method: methodName,
                route,
                request_body: redactAuditBody(request.body),
              },
              severity: 'info',
              correlation_id: request.correlation_id,
            });
          } catch (err) {
            // Fail-safe to avoid blocking requests if auditing fails
          }
        }),
      );
    }

    const { model: modelName, idParam = 'id', action } = auditMeta;
    const reqId = request.params[idParam];

    let docBefore: any = null;
    let model: any = null;

    try {
      model = this.connection.model(modelName);
      if (reqId && model) {
        docBefore = await model.findOne({ id: reqId }).lean();
      }
    } catch (err) {
      // If model is not registered, continue silently
    }

    return next.handle().pipe(
      tap(async (data) => {
        try {
          const user = request.user;
          // req.ip already applies the configured trust-proxy policy; reading
          // X-Forwarded-For directly would let a client forge audit attribution.
          const ip = request.ip || request.socket?.remoteAddress;
          const userAgent = request.headers['user-agent'];
          const correlationId = request.correlation_id;

          let docAfter: any = null;
          if (reqId && model) {
            docAfter = await model.findOne({ id: reqId }).lean();
          } else if (model && data && data.id) {
            docAfter = await model.findOne({ id: data.id }).lean();
          }

          const diff = this.calculateDiff(docBefore, docAfter);

          await this.auditService.write({
            action: action || `${modelName.toLowerCase()}_modified`,
            user_id: user?.id,
            role: user?.role,
            ip: typeof ip === 'string' ? ip : undefined,
            user_agent: userAgent,
            resource_kind: modelName,
            resource_id: reqId || data?.id || docAfter?.id,
            details: {
              diff: redactAuditValue(diff),
              request_body: redactAuditBody(request.body),
            },
            severity: 'info',
            correlation_id: correlationId,
          });
        } catch (err) {
          // Fail-safe to avoid blocking requests if auditing fails
        }
      }),
    );
  }

  /** The route metadata the default-on rule reads — the same decorator metadata the router itself uses
   * (adapter-independent; no reliance on the HTTP layer's matched-route string). */
  private defaultAuditMeta(context: ExecutionContext, handler: unknown): DefaultAuditRouteMeta {
    const cls = typeof context.getClass === 'function' ? context.getClass() : undefined;
    const target = handler as object;
    const classPaths = cls ? asPathList(Reflect.getMetadata(PATH_METADATA, cls)) : [];
    const methodPaths = asPathList(Reflect.getMetadata(PATH_METADATA, target));
    const paths = (classPaths.length ? classPaths : ['']).flatMap((cp) =>
      (methodPaths.length ? methodPaths : ['']).map((mp) => joinPaths(cp, mp)));
    const handlerRoles = Reflect.getMetadata(ROLES_KEY, target) as unknown;
    const classRoles = cls ? (Reflect.getMetadata(ROLES_KEY, cls) as unknown) : undefined;
    const roles = asPathList(handlerRoles !== undefined ? handlerRoles : classRoles);
    const handlerPublic = Reflect.getMetadata(PUBLIC_KEY, target) as boolean | undefined;
    const classPublic = cls ? (Reflect.getMetadata(PUBLIC_KEY, cls) as boolean | undefined) : undefined;
    return {
      method: Reflect.getMetadata(METHOD_METADATA, target) as number | undefined,
      paths,
      roles,
      isPublic: handlerPublic ?? classPublic ?? false,
    };
  }

  private calculateDiff(before: any, after: any) {
    if (!before && !after) return null;
    const diff: Record<string, { old: any; new: any }> = {};

    if (!before && after) {
      // Creation diff
      for (const key of Object.keys(after)) {
        if (['_id', '__v', 'createdAt', 'updatedAt'].includes(key)) continue;
        diff[key] = { old: null, new: after[key] };
      }
      return diff;
    }

    if (before && !after) {
      // Deletion diff
      for (const key of Object.keys(before)) {
        if (['_id', '__v', 'createdAt', 'updatedAt'].includes(key)) continue;
        diff[key] = { old: before[key], new: null };
      }
      return diff;
    }

    const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of allKeys) {
      if (['_id', '__v', 'createdAt', 'updatedAt'].includes(key)) continue;

      const valBefore = before[key];
      const valAfter = after[key];

      if (JSON.stringify(valBefore) !== JSON.stringify(valAfter)) {
        diff[key] = { old: valBefore, new: valAfter };
      }
    }

    return Object.keys(diff).length > 0 ? diff : null;
  }
}
