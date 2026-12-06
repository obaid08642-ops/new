#!/usr/bin/env node
/**
 * `index-manifest` — the one index manifest D-7 asked for.
 *
 * Index assurance in the backend was split-brain: Mongoose schema indexes
 * (which only materialise via `autoIndex` on the app connection), 100+
 * scattered runtime `createIndex` calls, and nothing at all for the rest —
 * `family_members` shipped with no index defined anywhere in code (D-6).
 * There was no single place that answered "which collections have which
 * indexes, from which mechanism".
 *
 * Spec/test files are not scanned: they are not runtime, and their fixture
 * collections and fixture ensures would pollute a production manifest.
 *
 * This script is that place. It statically enumerates, over `backend/src`:
 *   - schema-declared indexes: `@Schema({ collection })` files' `@Prop`
 *     `index: true` / `unique: true` fields and `Schema.index({...})` calls;
 *   - runtime ensures: `createIndex` / `ensureIndex` calls, attributed to a
 *     collection through a direct `.collection('name')` chain or a local
 *     variable assigned from one;
 *   - every collection referenced via `.collection('name')`, so a collection
 *     with NEITHER mechanism is visible instead of silent.
 *
 * Modes:
 *   node tools/ci/index-manifest.mjs            # (re)write tools/ci/index-manifest.json
 *   node tools/ci/index-manifest.mjs --check    # fail on manifest drift, or on a collection
 *                                               # with neither schema index nor runtime ensure
 *                                               # that is not in index-manifest.baseline.json
 *   node tools/ci/index-manifest.mjs --check --root <dir> --manifest <file> --baseline <file>
 *                                               # the same check over another tree (the CI
 *                                               # negative control runs it over a fixture)
 *
 * The baseline is a ratchet in the `migration-safety.baseline` sense: it
 * records the collections that are uncovered TODAY. `--check` fails only on
 * a NEW uncovered collection (or on drift) — never on the recorded debt —
 * and prints a note when a baselined collection gains coverage, so the
 * baseline can be shrunk by hand.
 *
 * Static analysis, deliberately conservative: a dynamic collection name
 * (template literal, variable) cannot be attributed and is not guessed; such
 * a call site is counted in `unattributed_ensures` so the blind spot is
 * measured, not hidden.
 */

import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const args = process.argv.slice(2);
const CHECK_ONLY = args.includes('--check');
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? resolve(args[i + 1]) : fallback;
};
const SRC = opt('--root', join(REPO, 'backend', 'src'));
const MANIFEST_PATH = opt('--manifest', join(HERE, 'index-manifest.json'));
const BASELINE_PATH = opt('--baseline', join(HERE, 'index-manifest.baseline.json'));

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts') && !entry.endsWith('.spec.ts') && !entry.endsWith('.test.ts')) yield full;
  }
}

const keysOf = (objText) =>
  [...objText.matchAll(/['"]?([A-Za-z_$][\w$]*)['"]?\s*:/g)].map((m) => m[1]);

function scan() {
  const collections = new Map();
  const get = (name) => {
    if (!collections.has(name))
      collections.set(name, { schema_indexes: [], runtime_ensures: [], referenced_in: new Set() });
    return collections.get(name);
  };
  let unattributed = 0;

  for (const file of walk(SRC)) {
    const rel = relative(REPO, file).split('\\').join('/');
    const src = readFileSync(file, 'utf8');

    // Every literal collection reference: the universe for the "neither" test.
    for (const m of src.matchAll(/\.collection\(\s*'([^']+)'/g)) get(m[1]).referenced_in.add(rel);
    for (const m of src.matchAll(/\.collection\(\s*"([^"]+)"/g)) get(m[1]).referenced_in.add(rel);

    // Schema-declared indexes (this file's @Schema collection, if any).
    const schemaColl = src.match(/@Schema\(\{[^}]*collection:\s*'([^']+)'/)?.[1];
    if (schemaColl) {
      const entry = get(schemaColl);
      for (const m of src.matchAll(/@Prop\(\{([^}]*)\}\)\s*(?:@\w+\([^)]*\)\s*)*([A-Za-z_$][\w$]*)\s*[?:]/g)) {
        if (/\b(index|unique):\s*true/.test(m[1]))
          entry.schema_indexes.push({ file: rel, keys: [m[2]], unique: /\bunique:\s*true/.test(m[1]) });
      }
      for (const m of src.matchAll(/\.index\(\s*\{([^}]*)\}\s*(?:,\s*\{([^}]*)\})?\)/g))
        entry.schema_indexes.push({ file: rel, keys: keysOf(m[1]), unique: /\bunique:\s*true/.test(m[2] ?? '') });
    }

    // Runtime ensures: variable -> collection map for this file, then createIndex receivers.
    const varColl = new Map();
    for (const m of src.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*(?:await\s+)?[\w.]*\.collection\(\s*'([^']+)'/g))
      varColl.set(m[1], m[2]);
    for (const m of src.matchAll(/([\w.]+)\.createIndex\(\s*\{([^}]*)\}\s*(?:,\s*\{([^}]*)\})?\)/g)) {
      const receiver = m[1];
      const direct = receiver.match(/\.collection\(\s*'([^']+)'\)$/)?.[1];
      const viaVar = varColl.get(receiver.split('.').pop());
      const coll = direct ?? viaVar;
      if (!coll) {
        unattributed++;
        continue;
      }
      get(coll).runtime_ensures.push({
        file: rel,
        keys: keysOf(m[2]),
        name: m[3]?.match(/name:\s*'([^']+)'/)?.[1] ?? null,
        unique: /\bunique:\s*true/.test(m[3] ?? ''),
      });
    }
    for (const m of src.matchAll(/([\w.]+)\.ensureIndex\(\s*\{([^}]*)\}/g)) {
      const receiver = m[1];
      const direct = receiver.match(/\.collection\(\s*'([^']+)'\)$/)?.[1];
      const viaVar = varColl.get(receiver.split('.').pop());
      const coll = direct ?? viaVar;
      if (!coll) {
        unattributed++;
        continue;
      }
      get(coll).runtime_ensures.push({ file: rel, keys: keysOf(m[2]), name: null, unique: false });
    }
  }

  const out = {};
  for (const name of [...collections.keys()].sort()) {
    const c = collections.get(name);
    out[name] = {
      schema_indexes: c.schema_indexes,
      runtime_ensures: c.runtime_ensures,
      referenced_in: [...c.referenced_in].sort(),
      covered: c.schema_indexes.length > 0 || c.runtime_ensures.length > 0,
    };
  }
  return {
    generated_by: 'tools/ci/index-manifest.mjs',
    unattributed_ensures: unattributed,
    collections: out,
  };
}

const manifest = scan();
const serialised = JSON.stringify(manifest, null, 2) + '\n';

if (!CHECK_ONLY) {
  writeFileSync(MANIFEST_PATH, serialised, 'utf8');
  const uncovered = Object.entries(manifest.collections).filter(([, c]) => !c.covered).map(([n]) => n);
  console.log(
    `index-manifest: wrote ${relative(REPO, MANIFEST_PATH)} — ${Object.keys(manifest.collections).length} collections, ` +
      `${uncovered.length} uncovered, ${manifest.unattributed_ensures} unattributed ensure call(s).`,
  );
  process.exit(0);
}

// --check: drift + the "neither" rule against the ratchet baseline.
let failed = 0;
if (!existsSync(MANIFEST_PATH)) {
  console.error(`index-manifest: ${relative(REPO, MANIFEST_PATH)} does not exist — run the script without --check first.`);
  process.exit(1);
}
if (readFileSync(MANIFEST_PATH, 'utf8') !== serialised) {
  console.error('index-manifest: the committed manifest drifts from the code. Regenerate: node tools/ci/index-manifest.mjs');
  failed++;
}
const baseline = existsSync(BASELINE_PATH)
  ? new Set(JSON.parse(readFileSync(BASELINE_PATH, 'utf8')).uncovered ?? [])
  : new Set();
const uncovered = Object.entries(manifest.collections).filter(([, c]) => !c.covered).map(([n]) => n);
for (const name of uncovered) {
  if (!baseline.has(name)) {
    console.error(
      `index-manifest: collection '${name}' has neither a schema index nor a runtime ensure and is not in the baseline. ` +
        'Add the index, add the runtime ensure, or — if it truly needs none — record it in index-manifest.baseline.json with the reason in the PR.',
    );
    failed++;
  }
}
for (const name of baseline)
  if (!uncovered.includes(name))
    console.log(`index-manifest: note — baselined collection '${name}' is now covered (or gone); shrink the baseline by hand.`);
if (failed) process.exit(1);
console.log(
  `index-manifest: OK — ${Object.keys(manifest.collections).length} collections, ${uncovered.length} uncovered (all baselined), no drift.`,
);
