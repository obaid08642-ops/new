import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Audit leftover (2026-12-11): 22 admin pages had no <title> at all and
// security.tsx had a title with no brand, while #3047 renamed the other
// 46 titles to «| نبض بلس». This pins coverage: every admin page carries a
// <title>, except the redirect-only order-detail page (it renders null and
// getServerSideProps redirects to /admin/orders/:kind/:id).
const SRC = resolve(__dirname, '../..');

function pageFiles(dir: string, base = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory()
      ? pageFiles(p, `${base}/${name}`)
      : /\.tsx$/.test(name)
        ? [`${base}/${name}`]
        : [];
  });
}

const EXEMPT = new Set(['/order-detail.tsx']);

describe('admin page titles coverage', () => {
  it('every admin page has a <title> or is the documented redirect exemption', () => {
    const missing = pageFiles(join(SRC, 'pages/admin'))
      .filter((rel) => !EXEMPT.has(rel))
      .filter((rel) => !readFileSync(join(SRC, 'pages/admin', rel), 'utf8').includes('<title>'));
    expect(missing).toEqual([]);
  });

  it('the exemption stays honest: order-detail really is redirect-only', () => {
    const src = readFileSync(join(SRC, 'pages/admin/order-detail.tsx'), 'utf8');
    expect(src).toContain('getServerSideProps');
    expect(src).not.toContain('<title>');
  });

  it('security title carries the brand like the renamed pages', () => {
    const src = readFileSync(join(SRC, 'pages/admin/security.tsx'), 'utf8');
    expect(src).toContain('<title>الأمان ومفاتيح الدخول | نبض بلس</title>');
  });
});
