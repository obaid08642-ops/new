import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AppModule } from '../app.module';
import { PUBLIC_KEY, ROLES_KEY, SELF_SERVICE_KEY } from './auth.guard';
import { PERMISSIONS_KEY } from './permissions';

// Phase 1 items 12+14 (dead surfaces + role matrix), audit 2026-12-12 against main d58e6bc2:
// WriteGuard is deny-by-default — a POST/PUT/PATCH/DELETE handler with no access declaration
// (@Roles / @RequirePermissions / @Public / @SelfService on handler or class) answers
// 403 role_declaration_missing to EVERY caller, so an undeclared write is a dead surface, not a
// permissive one. Seven such writes existed (admin recovery-code generation, deferred-link mint,
// doctor appointment state/messages/note/availability, engagement events). This spec walks every
// controller registered in AppModule and fails when a write route is undeclared, when two handlers
// claim the same method+path, or when a literal route is registered after a parameter route that
// swallows it (GET /promotions/applicable behind GET /promotions/:id, GET /home-care/services/search
// behind GET /home-care/services/:id, GET /seo/indexnow/submissions behind GET /seo/:type/:id).
type Ctor = { prototype: Record<string, unknown>; name: string };
const VERB: Record<number, string> = {
  [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PUT]: 'PUT',
  [RequestMethod.PATCH]: 'PATCH', [RequestMethod.DELETE]: 'DELETE',
};
const WRITE = new Set<number>([RequestMethod.POST, RequestMethod.PUT, RequestMethod.PATCH, RequestMethod.DELETE]);

function collectControllers(): Ctor[] {
  const seen = new Set<unknown>();
  const out: Ctor[] = [];
  const visit = (mod: unknown): void => {
    if (!mod || seen.has(mod)) return;
    seen.add(mod);
    const record = mod as { module?: unknown; imports?: unknown[]; controllers?: Ctor[] };
    const target = typeof mod === 'function' ? mod : record.module;
    if (record.module) {
      for (const c of record.controllers || []) if (!out.includes(c)) out.push(c);
      for (const i of record.imports || []) visit(i);
    }
    if (typeof target !== 'function') return;
    for (const c of (Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, target) as Ctor[] | undefined) || []) {
      if (!out.includes(c)) out.push(c);
    }
    for (const i of (Reflect.getMetadata(MODULE_METADATA.IMPORTS, target) as unknown[] | undefined) || []) {
      const resolved = i && typeof i === 'object' && 'forwardRef' in (i as object)
        ? (i as { forwardRef: () => unknown }).forwardRef() : i;
      visit(resolved);
    }
  };
  visit(AppModule);
  return out;
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);
const join = (...parts: string[]): string =>
  '/' + parts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');

interface Route { label: string; method: number; path: string; declared: boolean }

function allRoutes(): Route[] {
  const routes: Route[] = [];
  for (const ctrl of collectControllers()) {
    const classPaths = asList(Reflect.getMetadata(PATH_METADATA, ctrl));
    const classRoles = asList(Reflect.getMetadata(ROLES_KEY, ctrl));
    const classPerms = asList(Reflect.getMetadata(PERMISSIONS_KEY, ctrl));
    const classPublic = !!Reflect.getMetadata(PUBLIC_KEY, ctrl);
    const classSelf = !!Reflect.getMetadata(SELF_SERVICE_KEY, ctrl);
    let proto: object | null = ctrl.prototype;
    const handlers = new Map<string, Function>();
    while (proto && proto !== Object.prototype) {
      for (const n of Object.getOwnPropertyNames(proto)) {
        const value = Object.getOwnPropertyDescriptor(proto, n)?.value as unknown;
        if (n !== 'constructor' && typeof value === 'function' && !handlers.has(n)) handlers.set(n, value);
      }
      proto = Object.getPrototypeOf(proto);
    }
    for (const [name, fn] of handlers) {
      const method = Reflect.getMetadata(METHOD_METADATA, fn) as number | undefined;
      if (method === undefined || !(method in VERB)) continue;
      const handlerRoles = Reflect.getMetadata(ROLES_KEY, fn) as unknown;
      const roles = handlerRoles !== undefined ? asList(handlerRoles) : classRoles;
      const handlerPerms = Reflect.getMetadata(PERMISSIONS_KEY, fn) as unknown;
      const permissions = handlerPerms !== undefined ? asList(handlerPerms) : classPerms;
      const isPublic = (Reflect.getMetadata(PUBLIC_KEY, fn) as boolean | undefined) ?? classPublic;
      const isSelf = (Reflect.getMetadata(SELF_SERVICE_KEY, fn) as boolean | undefined) ?? classSelf;
      const declared = isPublic || isSelf || roles.length > 0 || permissions.length > 0;
      const paths = classPaths.length ? classPaths : [''];
      const methodPaths = asList(Reflect.getMetadata(PATH_METADATA, fn));
      for (const cp of paths) {
        for (const mp of methodPaths.length ? methodPaths : ['']) {
          const path = join(cp, mp);
          routes.push({ label: `${ctrl.name}.${name} ${VERB[method]} ${path}`, method, path, declared });
        }
      }
    }
  }
  return routes;
}

const norm = (p: string): string => p.replace(/:[^/]+/g, ':_').replace(/\*[^/]*/g, '*');

describe('route declarations, duplicates and shadowing (Phase 1 items 12+14)', () => {
  const routes = allRoutes();

  it('finds the route surface (guards the scan itself)', () => {
    expect(routes.length).toBeGreaterThan(1500);
    expect(routes.some((r) => r.path === '/promotions/applicable')).toBe(true);
  });

  it('every write route carries an access declaration (WriteGuard deny-by-default)', () => {
    const undeclared = routes.filter((r) => WRITE.has(r.method) && !r.declared).map((r) => r.label).sort();
    expect(undeclared).toEqual([]);
  });

  it('no two handlers claim the same method and path', () => {
    const seen = new Map<string, string>();
    const dup: string[] = [];
    for (const r of routes) {
      const key = `${VERB[r.method]} ${norm(r.path)}`;
      const first = seen.get(key);
      if (first) dup.push(`${key} — ${first} and ${r.label}`);
      else seen.set(key, r.label);
    }
    expect(dup.sort()).toEqual([]);
  });

  it('no literal route is registered after a parameter route that swallows it', () => {
    const shadowed: string[] = [];
    for (let i = 0; i < routes.length; i++) {
      const later = routes[i];
      const laterSegs = later.path.split('/');
      if (laterSegs.some((s) => s.startsWith(':') || s.startsWith('*'))) continue;
      for (let j = 0; j < i; j++) {
        const earlier = routes[j];
        if (earlier.method !== later.method) continue;
        const earlierSegs = earlier.path.split('/');
        if (earlierSegs.length !== laterSegs.length) continue;
        const swallows = earlierSegs.every((s, k) => s === laterSegs[k] || s.startsWith(':'));
        const hasParam = earlierSegs.some((s, k) => s.startsWith(':') && s !== laterSegs[k]);
        if (swallows && hasParam) shadowed.push(`${later.label} is swallowed by ${earlier.label}`);
      }
    }
    expect(shadowed.sort()).toEqual([]);
  });
});
