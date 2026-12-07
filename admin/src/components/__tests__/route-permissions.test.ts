import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Re-audit A3 NEW-1: four admin pages had no ROUTE_PERMISSIONS key, so the
// page-level block in AdminGuard never fired for them and any authenticated
// admin could open them by direct URL (nav-link hiding is not a gate).
// This test pins the fix: every page under pages/admin/ must resolve a
// required permission — exact key or prefix, mirroring requiredPermissionFor —
// except the documented exemptions below.
const SRC = resolve(__dirname, '../..');
const guard = readFileSync(join(SRC, 'components/AdminGuard.tsx'), 'utf8');

const mapStart = guard.indexOf('const ROUTE_PERMISSIONS');
const mapBlock = guard.slice(mapStart, guard.indexOf('};', mapStart));
const keys = [...mapBlock.matchAll(/'(\/admin\/[^']+)':/g)].map((m) => m[1]);

function pageFiles(dir: string, base = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? pageFiles(p, `${base}/${name}`) : /\.tsx$/.test(name) ? [`${base}/${name.replace(/\.tsx$/, '').replace(/\/index$/, '')}`.replace(/\/index$/, '')] : [];
  });
}
const pages = pageFiles(join(SRC, 'pages/admin'), '/admin');

function resolves(route: string): boolean {
  return keys.some((k) => route === k || route.startsWith(`${k}/`));
}

// Pages that deliberately resolve NO page permission. /admin/approvals is a
// cross-domain inbox: each row inside it is gated by its own list permission
// (useCan in the page), so one page gate would hide the inbox from roles that
// hold only some of the row permissions (facility.edit / finance.read /
// catalog.read / reviews.moderate). The backend endpoints enforce their own
// permissions regardless.
const EXEMPT = new Set(['/admin/approvals']);

describe('admin route permissions coverage (re-audit A3 NEW-1)', () => {
  it('every admin page resolves a required permission or is a documented exemption', () => {
    const ungated = pages.filter((p) => !resolves(p) && !EXEMPT.has(p));
    expect(ungated).toEqual([]);
  });

  it('the pages A3 NEW-1 named are gated with the permissions their surfaces already use', () => {
    expect(guard).toContain("'/admin/reports': 'analytics.read'");
    expect(guard).toContain("'/admin/search': 'user.read'");
    expect(guard).toContain("'/admin/security': 'security.manage'");
  });

  it('the exemption list stays honest: an exempt page really has no key', () => {
    for (const p of EXEMPT) expect(keys).not.toContain(p);
  });
});
