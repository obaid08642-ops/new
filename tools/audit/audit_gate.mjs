#!/usr/bin/env node
// Phase 16.7 - dependency audit as a CI gate for every app.
//   node tools/audit/audit_gate.mjs <app>        app = backend | admin | patient-web | patient-app | provider-app
//   node tools/audit/audit_gate.mjs <app> --print  print the high/critical package names (to refresh the baseline)
// Fails on a high or critical runtime advisory that is not listed in tools/audit/audit-baseline.json, and on a baseline
// entry that is no longer vulnerable (so the baseline only shrinks). Dev-only tooling is not audited (--omit=dev / --prod).
//
// Fail closed on a broken audit (Phase 1 item 13, 2026-12-12): when the registry audit endpoint
// refuses the request (e.g. a proxy policy 403), `npm audit --json` still prints a JSON *error*
// object — with no `vulnerabilities` key. Reading that as "0 vulnerabilities" turned the gate
// green for apps with an empty baseline and reported every baseline entry as stale for the rest.
// A report that is not a well-formed audit result is now an error (exit 2), never a verdict.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Extract the high/critical package map from an npm/pnpm audit report.
 * Throws on anything that is not a well-formed audit result (error payload,
 * missing section, non-object entries) so a broken audit can never read as clean.
 */
export function parseAuditReport(report, pnpm) {
  if (!isPlainObject(report)) throw new Error('audit report is not a JSON object');
  const section = pnpm ? 'advisories' : 'vulnerabilities';
  if (!isPlainObject(report[section])) {
    const detail = report.message || report.error?.summary || report.error?.message || report.error?.code || '';
    throw new Error(`audit report has no ${section} section${detail ? `: ${detail}` : ''}`);
  }
  const found = new Map();   // package -> severity
  const keep = (name, sev) => { if (sev === 'high' || sev === 'critical') found.set(name, found.get(name) === 'critical' ? 'critical' : sev); };
  if (pnpm) {
    for (const a of Object.values(report.advisories)) {
      if (!isPlainObject(a) || typeof a.module_name !== 'string') throw new Error('malformed pnpm advisory entry');
      keep(a.module_name, a.severity);
    }
  } else {
    for (const [name, v] of Object.entries(report.vulnerabilities)) {
      if (!isPlainObject(v) || typeof v.severity !== 'string') throw new Error(`malformed npm vulnerability entry: ${name}`);
      keep(name, v.severity);
    }
  }
  return found;
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const app = process.argv[2];
  const print = process.argv.includes('--print');
  const baseline = JSON.parse(readFileSync(join(root, 'tools/audit/audit-baseline.json'), 'utf8'));
  if (!app || !(app in baseline.apps)) {
    console.error(`usage: audit_gate.mjs <${Object.keys(baseline.apps).join('|')}> [--print]`);
    process.exit(2);
  }
  const cwd = join(root, app);
  const pnpm = app === 'patient-web';
  const run = spawnSync(pnpm ? 'pnpm' : 'npm', pnpm ? ['audit', '--prod', '--json'] : ['audit', '--omit=dev', '--json'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (run.error) { console.error(`cannot run the audit of ${app}: ${run.error.message}`); process.exit(2); }
  let report;
  try { report = JSON.parse(run.stdout); } catch { console.error(`cannot read the audit of ${app}:\n${(run.stdout || run.stderr || '').slice(0, 600)}`); process.exit(2); }
  let found;
  try { found = parseAuditReport(report, pnpm); } catch (e) {
    console.error(`audit of ${app} did not produce a verdict (${e.message}); refusing to read it as clean`);
    process.exit(2);
  }

  if (print) { console.log(JSON.stringify(Object.fromEntries([...found].sort()), null, 2)); process.exit(0); }

  const known = baseline.apps[app];
  const fresh = [...found].filter(([n]) => !(n in known));
  const stale = Object.keys(known).filter((n) => !found.has(n));
  const old = [...found].filter(([n]) => n in known);
  console.log(`${app}: ${found.size} high/critical runtime package(s); ${old.length} in the baseline, ${fresh.length} new`);
  if (old.length) console.log(`  baseline (${baseline.reasons[app] ?? 'see tools/audit/audit-baseline.json'}): ${old.map(([n, s]) => `${n} (${s})`).join(', ')}`);
  if (fresh.length) { console.error('NEW high/critical runtime vulnerabilities:'); for (const [n, s] of fresh) console.error(`  - ${n} (${s})`); }
  if (stale.length) { console.error('No longer vulnerable, remove from tools/audit/audit-baseline.json:'); for (const n of stale) console.error(`  - ${n}`); }
  process.exit(fresh.length || stale.length ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
