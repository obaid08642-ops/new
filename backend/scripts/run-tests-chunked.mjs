// Chunked Jest runner — prevents single-process heap exhaustion (OOM).
// Runs src/**/*.spec.ts in separate Jest processes so each chunk gets a fresh heap.
//
// A chunk that dies of heap exhaustion (the V8 "JavaScript heap out of memory" abort) is NOT a test failure: it is split in half and each half is run in a fresh process, down to one file. Every
// spec still runs and every real failure still fails the run (a chunk that fails any other way is reported as it is, never retried). 2026-11-17: adding real-MongoDB explain specs moved the chunk
// boundaries and chunk 5 (the contract suites plus the mongo specs) exceeded the 2 GB heap of one process although each file passes alone.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const CHUNK_SIZE = Number(process.env.JEST_CHUNK_SIZE || 22);
const HEAP_MB = Number(process.env.JEST_HEAP_MB || 3072);

function collect(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) collect(p, out);
    else if (p.endsWith('.spec.ts')) out.push(p);
  }
  return out;
}

/** True when the process was killed by V8 running out of heap (stderr text, or the abort signal / exit code 134 node uses for it). */
export function diedOfHeapExhaustion(result) {
  const stderr = String(result.stderr || '');
  return /JavaScript heap out of memory|Ineffective mark-compacts near heap limit/.test(stderr) || result.signal === 'SIGABRT' || result.status === 134;
}

/** Escape a value for a GitHub Actions workflow-command property (`::error file=…,title=…::`). */
const escProp = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A').replace(/:/g, '%3A').replace(/,/g, '%2C');
/** Escape a value for the data part of a workflow command. */
const escData = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/**
 * Name the failing suites as GitHub Actions `::error` annotations. The Backend job log sits behind
 * owner 2FA, but check-run annotations are publicly readable — without this, a red Backend job says
 * only "exit code 1" and nobody can name the failing suite (2026-12-10→12: red on every head for
 * two days, cause unnameable from outside). Annotations change nothing about pass/fail.
 */
export function annotateFailure(result, label, log = console) {
  const suites = Array.isArray(result.failedSuites) ? result.failedSuites : [];
  if (!suites.length) {
    log.error(`::error title=${escProp('Backend chunk ' + label + ' failed')}::${escData('chunk ' + label + ' failed with status ' + result.status + (result.signal ? ' signal ' + result.signal : '') + ' and no suite result was recorded (heap abort or runner error) — see the job log')}`);
    return;
  }
  for (const s of suites.slice(0, 10)) {
    const file = s.file.startsWith('backend/') ? s.file : 'backend/' + s.file;
    const what = s.test ? s.file + ' — ' + s.test : s.file;
    log.error(`::error file=${escProp(file)},title=${escProp('Backend suite failed (chunk ' + label + ')')}::${escData(what + ' failed in chunk ' + label + ' — see the job log for the assertion')}`);
  }
}

function runOnce(files, extraArgs) {
  // Jest's JSON result file names the failing suites/assertions; the human output still streams as before.
  const dir = mkdtempSync(join(tmpdir(), 'chunked-jest-'));
  const outFile = join(dir, 'result.json');
  try {
    const r = spawnSync('npx', ['jest', '--runInBand', '--forceExit', '--json', '--outputFile=' + outFile, ...extraArgs, ...files], {
      stdio: ['inherit', 'inherit', 'pipe'],
      maxBuffer: 256 * 1024 * 1024,
      env: { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS || `--max-old-space-size=${HEAP_MB}` },
    });
    if (r.stderr && r.stderr.length) process.stderr.write(r.stderr);
    let failedSuites = [];
    try {
      const parsed = JSON.parse(readFileSync(outFile, 'utf8'));
      failedSuites = (parsed.testResults || [])
        .filter((t) => t.status === 'failed')
        .map((t) => {
          const failed = (t.assertionResults || []).find((a) => a.status === 'failed');
          return { file: relative(process.cwd(), t.name), test: failed ? String(failed.fullName || failed.title || '').slice(0, 200) : '' };
        });
    } catch { /* heap abort / killed process: no result file — annotateFailure falls back to the chunk line */ }
    return { ...r, failedSuites };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Run one chunk; on heap exhaustion split it in halves (fresh process each). Returns the number of FAILED chunks (0 = all passed). */
export function runChunk(files, extraArgs, label, run = runOnce, log = console) {
  const r = run(files, extraArgs);
  if (r.status === 0) return 0;
  if (files.length > 1 && diedOfHeapExhaustion(r)) {
    const mid = Math.ceil(files.length / 2);
    log.error('[chunked-jest] ' + label + ' ran out of heap (' + files.length + ' suites): running it again as two halves in fresh processes');
    return runChunk(files.slice(0, mid), extraArgs, label + 'a', run, log) + runChunk(files.slice(mid), extraArgs, label + 'b', run, log);
  }
  log.error('[chunked-jest] chunk ' + label + ' FAILED' + (diedOfHeapExhaustion(r) ? ' (out of heap even alone: ' + files[0] + ')' : ''));
  annotateFailure(r, label, log);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const files = collect('src').sort();
  const extraArgs = process.argv.slice(2).filter((a) => a !== '--runInBand');
  const chunks = [];
  for (let i = 0; i < files.length; i += CHUNK_SIZE) chunks.push(files.slice(i, i + CHUNK_SIZE));
  console.log('[chunked-jest] ' + files.length + ' suites in ' + chunks.length + ' chunks of ' + CHUNK_SIZE);

  let failed = 0;
  for (let i = 0; i < chunks.length; i++) {
    console.log('\n[chunked-jest] chunk ' + (i + 1) + '/' + chunks.length);
    failed += runChunk(chunks[i], extraArgs, String(i + 1));
  }
  console.log('\n[chunked-jest] done: ' + (chunks.length - Math.min(failed, chunks.length)) + '/' + chunks.length + ' chunks passed');
  process.exit(failed ? 1 : 0);
}
