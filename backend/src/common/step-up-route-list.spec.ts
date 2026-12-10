import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AppModule } from '../app.module';
import { PERMISSIONS_KEY } from './permissions';
import { STEP_UP_KEY } from './step-up.guard';

// B-2 / QA Q66+Q89: the money, privilege and impersonation routes an admin session must not be able to call with a
// plain session token. Every route in this list must carry @StepUp() (StepUpGuard then demands a fresh passkey
// step-up token) AND name a permission. The list is the Q66/Q89 inventory re-verified route by route on main:
// Q66 named `admin/finance/withdrawals/:id/execute`, which no longer exists under that path — payout execution
// lives on as POST /admin/finance/payouts/:id/execute in the finance suite, and is listed in its place.
const STEP_UP_ROUTES: Array<{ verb: string; path: string }> = [
  // Finance suite: commission config + payout decisions (admin-finance.controller).
  { verb: 'POST', path: '/admin/finance/commissions/config' },
  { verb: 'POST', path: '/admin/finance/payouts/:id/approve' },
  { verb: 'POST', path: '/admin/finance/payouts/:id/execute' },
  { verb: 'POST', path: '/admin/finance/payouts/:id/reject' },
  // Finance approvals + the refund decision that already carried @StepUp (regression pin).
  { verb: 'POST', path: '/admin/finance-engine/approvals/:id/decide' },
  { verb: 'POST', path: '/admin/finance/refunds/:id/decide' },
  // Order refund (admin-orders.controller).
  { verb: 'POST', path: '/admin/orders/:kind/:id/refund' },
  // RBAC: role definitions and role assignment (admin-security.controller).
  { verb: 'POST', path: '/admin/rbac/roles' },
  { verb: 'PATCH', path: '/admin/rbac/roles/:id' },
  { verb: 'DELETE', path: '/admin/rbac/roles/:id' },
  { verb: 'POST', path: '/admin/rbac/users/:userId/roles' },
  // Impersonation start (admin-impersonation.controller).
  { verb: 'POST', path: '/admin/impersonation/start' },
  // Provider suspension (admin-authority).
  { verb: 'POST', path: '/admin/authority/providers/:id/suspend' },
  // Legal policy upsert (legal.module) — Q89's `admin/legal/commissions-policy` successor route.
  { verb: 'PUT', path: '/admin/legal/policy/:key' },
  // The permission list itself (compat admin-spa, @Controller('system')).
  { verb: 'PUT', path: '/system/permissions' },
  // Return decisions refund money (returns.controller, both controller surfaces).
  { verb: 'POST', path: '/admin/returns/:id/decide' },
  { verb: 'POST', path: '/pharmacy/returns/:id/decide' },
  // Insurer writes + claim decisions (insurance.module).
  { verb: 'POST', path: '/admin/insurance/claims/:id/decide' },
  { verb: 'POST', path: '/insurance/companies' },
  { verb: 'PATCH', path: '/insurance/companies/:id' },
  { verb: 'DELETE', path: '/insurance/companies/:companyId/networks/:networkId' },
  { verb: 'POST', path: '/insurance/companies/:companyId/networks' },
  { verb: 'POST', path: '/insurance/networks/:networkId/rules' },
  // SEC-4: gateway refund/capture endpoints (payments + moyasar controllers).
  { verb: 'POST', path: '/payments/refund/:txn' },
  { verb: 'POST', path: '/payments/capture/:txn' },
  { verb: 'POST', path: '/moyasar/payments/:moyasarId/refund' },
];

type Ctor = { prototype: Record<string, unknown>; name: string };
const VERB: Record<number, string> = {
  [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PUT]: 'PUT',
  [RequestMethod.PATCH]: 'PATCH', [RequestMethod.DELETE]: 'DELETE',
};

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

interface FoundRoute { stepUp: boolean; permissions: string[] }

function routeIndex(): Map<string, FoundRoute> {
  const index = new Map<string, FoundRoute>();
  for (const ctrl of collectControllers()) {
    const classPaths = asList(Reflect.getMetadata(PATH_METADATA, ctrl));
    const classStepUp = Reflect.getMetadata(STEP_UP_KEY, ctrl) as boolean | undefined;
    const classPerms = asList(Reflect.getMetadata(PERMISSIONS_KEY, ctrl));
    let proto: object | null = ctrl.prototype;
    const handlers = new Map<string, Function>();
    while (proto && proto !== Object.prototype) {
      for (const n of Object.getOwnPropertyNames(proto)) {
        const value = Object.getOwnPropertyDescriptor(proto, n)?.value as unknown;
        if (n !== 'constructor' && typeof value === 'function' && !handlers.has(n)) handlers.set(n, value as Function);
      }
      proto = Object.getPrototypeOf(proto);
    }
    for (const [, fn] of handlers) {
      const method = Reflect.getMetadata(METHOD_METADATA, fn) as number | undefined;
      if (method === undefined || !(method in VERB)) continue;
      const handlerPerms = Reflect.getMetadata(PERMISSIONS_KEY, fn) as unknown;
      const permissions = handlerPerms !== undefined ? asList(handlerPerms) : classPerms;
      const stepUp = (Reflect.getMetadata(STEP_UP_KEY, fn) as boolean | undefined) ?? classStepUp ?? false;
      const paths = classPaths.length ? classPaths : [''];
      const methodPaths = asList(Reflect.getMetadata(PATH_METADATA, fn));
      for (const cp of paths) {
        for (const mp of methodPaths.length ? methodPaths : ['']) {
          index.set(`${VERB[method]} ${join(cp, mp)}`, { stepUp: !!stepUp, permissions });
        }
      }
    }
  }
  return index;
}

describe('Q66/Q89 step-up route list (B-2)', () => {
  const index = routeIndex();

  it('finds every listed route in the application', () => {
    const missing = STEP_UP_ROUTES.filter((r) => !index.has(`${r.verb} ${r.path}`)).map((r) => `${r.verb} ${r.path}`);
    expect(missing).toEqual([]);
  });

  it('every listed route carries @StepUp()', () => {
    const lacking = STEP_UP_ROUTES.filter((r) => index.get(`${r.verb} ${r.path}`)?.stepUp !== true).map((r) => `${r.verb} ${r.path}`);
    expect(lacking).toEqual([]);
  });

  it('every listed route names at least one permission', () => {
    const lacking = STEP_UP_ROUTES.filter((r) => (index.get(`${r.verb} ${r.path}`)?.permissions.length ?? 0) === 0).map((r) => `${r.verb} ${r.path}`);
    expect(lacking).toEqual([]);
  });
});
