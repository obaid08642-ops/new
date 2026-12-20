#!/usr/bin/env node
/**
 * Inline Filipino dictionary check (B-2 / A-11).
 *
 * The patient app's core dictionary is an inline literal in `patient-app/src/i18n/index.ts` (`translations`),
 * which the JSON locale-parity gate cannot see. Its `fil` block carried 40 of 92 values byte-identical to the
 * English block, including full phrases ('Welcome Back', 'Home Visit', 'Mental Health'). This check keeps the
 * inline block honest: every fil value that is byte-identical to its en twin must be one of the accepted
 * Taglish loanwords below — terms the app's own fil.json and this block's translated entries already use in
 * English form (Idagdag sa Cart, Nakalimutan password, Nasa online). Anything else identical fails.
 *
 *   node tools/design/inline-fil-check.mjs          check (exit 1 on an untranslated value)
 *   node tools/design/inline-fil-check.mjs --list   also print every identical pair
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = join(ROOT, 'patient-app', 'src', 'i18n', 'index.ts');

/** Accepted loanwords: the key stays byte-identical to English on purpose (see header). */
export const LOANWORD_KEYS = ['password', 'cart', 'online', 'wallet', 'checkout', 'videoCall', 'audioCall'];

function block(source, lang) {
  const m = source.match(new RegExp(`\\n  ${lang}: \\{([\\s\\S]*?)\\n  \\},`));
  if (!m) throw new Error(`inline dictionary block not found: ${lang}`);
  const out = {};
  for (const pair of m[1].matchAll(/(\w+): '([^']*)'/g)) out[pair[1]] = pair[2];
  return out;
}

const source = readFileSync(FILE, 'utf8');
const en = block(source, 'en');
const fil = block(source, 'fil');

const keys = Object.keys(en);
const missing = keys.filter((k) => !(k in fil));
const identical = keys.filter((k) => fil[k] === en[k]);
const untranslated = identical.filter((k) => !LOANWORD_KEYS.includes(k));

if (process.argv.includes('--list')) {
  for (const k of identical) console.log(`identical: ${k} = '${en[k]}'${LOANWORD_KEYS.includes(k) ? ' (loanword)' : ''}`);
}
if (missing.length) {
  console.error(`inline-fil-check: fil block is missing ${missing.length} key(s): ${missing.join(', ')}`);
  process.exit(1);
}
if (untranslated.length) {
  console.error(`inline-fil-check: ${untranslated.length} fil value(s) still byte-identical to English and not accepted loanwords:`);
  for (const k of untranslated) console.error(`  ${k}: '${fil[k]}'`);
  process.exit(1);
}
console.log(`inline-fil-check: ok — ${keys.length} keys, ${identical.length} identical to English, all accepted loanwords (${LOANWORD_KEYS.join(', ')}).`);
