import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AppModule } from '../app.module';
import { PUBLIC_KEY, ROLES_KEY, SELF_SERVICE_KEY } from './auth.guard';
import { AUDITED_KEY, isDefaultAuditedAdminWrite } from './audit-log.interceptor';
import { UserRole } from './enums';

// E-6 / FP-A-37 + FP-A-38: audit coverage of the admin write surface.
//
// FP-A-37 (part 1) authored this spec as a REPORT: of 346 admin write routes (the same surface the permission
// coverage spec enumerates — admin-role-only handlers, plus non-self-service writes under /admin; own-account
// device/step-up routes excluded for the same reason as there), exactly 2 carried an audit mechanism (@Audited),
// and the other 344 were named one by one as exceptions.
//
// FP-A-38 (part 2) dispositions that list: the AuditLogInterceptor is now default-on for admin writes
// (`isDefaultAuditedAdminWrite` in audit-log.interceptor.ts — a write method on an admin surface: under /admin,
// or callable only by admin roles, which covers the admin SPA's compat mounts outside the prefix; public routes
// excluded). This spec now asserts FULL coverage with that rule: every enumerated route is either @Audited or
// default-audited, computed by feeding each route's own decorator metadata through the interceptor's exported
// predicate — one implementation of the rule, pinned against the whole surface. A new admin write route that
// the rule does not reach fails here until it is dispositioned deliberately.
type Ctor = { prototype: Record<string, unknown>; name: string };
const WRITE = new Set<number>([RequestMethod.POST, RequestMethod.PUT, RequestMethod.PATCH, RequestMethod.DELETE]);
const VERB: Record<number, string> = { [RequestMethod.POST]: 'POST', [RequestMethod.PUT]: 'PUT', [RequestMethod.PATCH]: 'PATCH', [RequestMethod.DELETE]: 'DELETE' };
const ADMIN_ROLES = new Set<string>([UserRole.ADMIN, UserRole.SUPER_ADMIN]);
// Mirrors admin-write-permission-coverage.spec.ts: each admin acts only on their own account here.
const OWN_ACCOUNT_ROUTES = new Set<string>([
  'AdminDevicesController.enroll',
  'AdminDevicesController.approve',
  'AdminDevicesController.confirm',
  'AdminDevicesController.revoke',
  'AdminDevicesController.setLock',
  'StepUpController.options',
]);

// The admin write routes carrying @Audited (diff auditing) — pinned exactly, as in FP-A-37.
const AUDITED_ROUTES: string[] = [
  'AdminRecruitmentController.review POST /admin/recruitment/guest-jobs/:id/review',
  'ApprovalWorkflowController.decide POST /approval-workflow/requests/:id/decide',
];

function collectControllers(): Ctor[] {
  const seen = new Set<unknown>();
  const out = new Set<Ctor>();
  const visit = (mod: unknown): void => {
    if (!mod || seen.has(mod)) return;
    seen.add(mod);
    const record = mod as { module?: unknown; imports?: unknown[]; controllers?: Ctor[] };
    const target = typeof mod === 'function' ? mod : record.module;
    if (record.module) {
      for (const c of record.controllers || []) out.add(c);
      for (const i of record.imports || []) visit(i);
    }
    if (typeof target !== 'function') return;
    for (const c of (Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, target) as Ctor[] | undefined) || []) out.add(c);
    for (const i of (Reflect.getMetadata(MODULE_METADATA.IMPORTS, target) as unknown[] | undefined) || []) {
      const resolved = i && typeof i === 'object' && 'forwardRef' in (i as object) ? (i as { forwardRef: () => unknown }).forwardRef() : i;
      visit(resolved);
    }
  };
  visit(AppModule);
  return [...out];
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);
const join = (...parts: string[]): string => '/' + parts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');

interface AdminWriteAuditRoute {
  label: string;
  audited: boolean;
  method: number;
  paths: string[];
  roles: string[];
  isPublic: boolean;
}

function adminWriteAuditRoutes(): AdminWriteAuditRoute[] {
  const routes: AdminWriteAuditRoute[] = [];
  for (const ctrl of collectControllers()) {
    const classPaths = asList(Reflect.getMetadata(PATH_METADATA, ctrl));
    const classRoles = asList(Reflect.getMetadata(ROLES_KEY, ctrl));
    const classPublic = !!Reflect.getMetadata(PUBLIC_KEY, ctrl);
    const classSelf = !!Reflect.getMetadata(SELF_SERVICE_KEY, ctrl);
    let proto: object | null = ctrl.prototype;
    const handlers = new Map<string, Function>();
    while (proto && proto !== Object.prototype) {
      for (const n of Object.getOwnPropertyNames(proto)) {
        // Read the descriptor, never the property: getters on a controller prototype need an instance.
        const value = Object.getOwnPropertyDescriptor(proto, n)?.value as unknown;
        if (n !== 'constructor' && typeof value === 'function' && !handlers.has(n)) handlers.set(n, value as Function);
      }
      proto = Object.getPrototypeOf(proto);
    }
    for (const [name, fn] of handlers) {
      const method = Reflect.getMetadata(METHOD_METADATA, fn) as number | undefined;
      if (method === undefined || !WRITE.has(method)) continue;
      const handlerRoles = Reflect.getMetadata(ROLES_KEY, fn) as unknown;
      const roles = handlerRoles !== undefined ? asList(handlerRoles) : classRoles;
      const isPublic = (Reflect.getMetadata(PUBLIC_KEY, fn) as boolean | undefined) ?? classPublic;
      const isSelf = (Reflect.getMetadata(SELF_SERVICE_KEY, fn) as boolean | undefined) ?? classSelf;
      if (isPublic) continue;
      const adminOnly = roles.length > 0 && roles.every((r) => ADMIN_ROLES.has(r));
      const paths = classPaths.length ? classPaths : [''];
      const methodPaths = asList(Reflect.getMetadata(PATH_METADATA, fn));
      const full = paths.flatMap((cp) => (methodPaths.length ? methodPaths : ['']).map((mp) => join(cp, mp)));
      const underAdmin = full.some((p) => /^\/admin(\/|$)/.test(p));
      // Same route set as admin-write-permission-coverage.spec.ts (verified label-for-label against it when
      // FP-A-37 was authored: 346 routes, identical sets).
      if (!adminOnly && !(underAdmin && !isSelf && (roles.length === 0 || roles.some((r) => ADMIN_ROLES.has(r))))) continue;
      if (OWN_ACCOUNT_ROUTES.has(`${ctrl.name}.${name}`)) continue;
      routes.push({
        label: `${ctrl.name}.${name} ${VERB[method]} ${full.join(' | ')}`,
        audited: Reflect.getMetadata(AUDITED_KEY, fn) !== undefined,
        method,
        paths: full,
        roles,
        isPublic,
      });
    }
  }
  return routes;
}

describe('admin write routes audit coverage (E-6, with FP-A-38 default-on)', () => {
  const routes = adminWriteAuditRoutes();

  it('finds the admin write surface', () => {
    expect(routes.length).toBeGreaterThan(150);
  });

  it('the @Audited-covered routes are exactly the pinned list', () => {
    expect(routes.filter((r) => r.audited).map((r) => r.label).sort()).toEqual([...AUDITED_ROUTES].sort());
  });

  it('every admin write route is audited: @Audited, or default-on under the interceptor rule', () => {
    const uncovered = routes
      .filter((r) => !r.audited && !isDefaultAuditedAdminWrite({ method: r.method, paths: r.paths, roles: r.roles, isPublic: r.isPublic }))
      .map((r) => r.label)
      .sort();
    expect(uncovered).toEqual([]);
  });
});
