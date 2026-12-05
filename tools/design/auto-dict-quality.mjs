#!/usr/bin/env node
/**
 * Auto-dictionary quality gate (FP-A-13, finding B-3).
 *
 * `patient-app/src/i18n/autoTranslationsPhase5.json` is the Phase-5 machine-translated dictionary
 * (2,796 Arabic source strings x ar/en/ur/hi/bn/fil). No other gate reads it: locale-parity covers
 * the locale files, not this fallback dictionary (consumed at patient-app/src/i18n/index.ts).
 * It shipped a machine-translation error class: the Arabic verb تطبيق ("apply") was read as the
 * noun "app" — تطبيق الفلاتر rendered "Filters app" in five languages at once.
 *
 * Three rules, all with a zero baseline (a violation is a violation; there is no ratchet to hide in):
 *   missing     a value is the literal placeholder "(missing)" or an empty string
 *   appClass    an `en` value ends in " app" for a source key that is not on the reviewed list
 *               (the reviewed list is the noun-sense keys where "app" is correct, e.g. عن التطبيق)
 *   filEqualsEn a `fil` value byte-identical to `en` for a source key that is not on the reviewed
 *               list (the reviewed list is the loanword/proper-noun set verified in FP-A-13: Filipino
 *               UI vocabulary borrows these English words wholesale; a NEW identical pair is an
 *               unreviewed machine translation until a human adds the key to the baseline)
 *
 * The reviewed lists live in tools/design/auto-dict-quality.baseline.json. Adding a key to a list is
 * a review act, not a ratchet move: it asserts a human read the entry and the rendering is correct.
 *
 *   node tools/design/auto-dict-quality.mjs            check (exit 1 on any violation)
 *   node tools/design/auto-dict-quality.mjs --list     print the offending keys per rule
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DICT = join(REPO, 'patient-app/src/i18n/autoTranslationsPhase5.json');
const BASELINE = join(REPO, 'tools/design/auto-dict-quality.baseline.json');
const LIST = process.argv.includes('--list');

const dict = JSON.parse(readFileSync(DICT, 'utf8'));
const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
const reviewedApp = new Set(baseline.reviewed.enEndsWithApp);
const reviewedFil = new Set(baseline.reviewed.filEqualsEn);

const violations = { missing: [], appClass: [], filEqualsEn: [] };
for (const [key, entry] of Object.entries(dict.translations ?? {})) {
  for (const [lang, value] of Object.entries(entry)) {
    if (typeof value !== 'string' || value.trim() === '' || value.trim() === '(missing)') {
      violations.missing.push(`${key} [${lang}]`);
    }
  }
  const en = entry.en;
  if (typeof en === 'string' && en.trimEnd().endsWith(' app') && !reviewedApp.has(key)) {
    violations.appClass.push(key);
  }
  if (typeof entry.fil === 'string' && entry.fil !== '' && entry.fil === entry.en && !reviewedFil.has(key)) {
    violations.filEqualsEn.push(key);
  }
}

let failed = false;
for (const [rule, keys] of Object.entries(violations)) {
  console.log(`auto-dict-quality ${rule}: ${keys.length}`);
  if (keys.length > 0) {
    failed = true;
    if (LIST) for (const k of keys) console.log(`  ${k}`);
  }
}
if (failed) {
  console.error('auto-dict-quality: FAIL — fix the entries, or review them and add the keys to tools/design/auto-dict-quality.baseline.json');
  process.exit(1);
}
console.log('auto-dict-quality: OK');
