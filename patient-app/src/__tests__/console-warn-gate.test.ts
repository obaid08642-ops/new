import fs from 'fs';
import path from 'path';

// Production console policy (patient-app): console.log/debug/info/warn are
// dev-only diagnostics and must sit behind __DEV__ (the utils/logger policy:
// warn is dev-only, error always logs). console.error is deliberately not
// scanned here — real failures keep logging in production. #3044 gated the
// log calls; this guards the warn tail so it cannot regrow ungated.
const appRoot = path.join(__dirname, '..', '..');

function scan(dir: string, offenders: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__' && entry.name !== 'node_modules') scan(full, offenders);
      continue;
    }
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.(test|spec)\.(ts|tsx)$/.test(entry.name)) continue;
    const lines = fs.readFileSync(full, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (!/console\.(log|debug|info|warn)\s*\(/.test(line)) return;
      if (line.trim().startsWith('//')) return;
      if (line.includes('__DEV__') || line.includes('isDev')) return;
      let prev = index - 1;
      while (prev >= 0 && lines[prev].trim() === '') prev -= 1;
      if (prev >= 0 && lines[prev].trim() === 'if (__DEV__) {') return;
      offenders.push(`${path.relative(appRoot, full)}:${index + 1}: ${line.trim()}`);
    });
  }
}

describe('production console gate (patient-app)', () => {
  it('every console.log/debug/info/warn in app+src is behind __DEV__', () => {
    const offenders: string[] = [];
    scan(path.join(appRoot, 'app'), offenders);
    scan(path.join(appRoot, 'src'), offenders);
    expect(offenders).toEqual([]);
  });
});
