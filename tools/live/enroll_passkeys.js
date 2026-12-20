#!/usr/bin/env node
'use strict';
/**
 * Live-gate setup: enrol a passkey for the gate's seeded admin accounts
 * (tools/live/seed_admin.js) through the product's OWN enrolment endpoints.
 *
 *   node tools/live/enroll_passkeys.js        (run by run_gate.sh, after seed_admin.js)
 *
 * Why: audit5 S1 fails @StepUp() closed for accounts with no enrolled passkey,
 * and auth.service.ts gives an enrolled admin NO login fallback but the
 * passkey itself. So the gate accounts need one real credential each, enrolled
 * the way a human admin enrols (POST /auth/passkey/enroll/options ->
 * /auth/passkey/enroll/verify) with the software authenticator in
 * webauthn_authenticator.js. The first session still bootstraps with the
 * e-mailed OTP (the product's own first-key path); later runs sign in with the
 * passkey. The private key stays in the per-run key file (LIVE_PASSKEY_FILE,
 * default /tmp/nabd-live-passkeys.json, mode 0600) — never in the repo, and
 * this script only ever runs against the live-test stack (NABD_API default
 * http://127.0.0.1:8002/api/v1).
 *
 * Idempotent: a re-run against the same stack finds the credential already
 * enrolled (listed by GET /auth/passkey/devices) and leaves it alone. If the
 * account demands a passkey at login but the key file holds none, the account
 * was enrolled outside this gate run — the script stops with that diagnosis
 * instead of inventing a way around the second factor.
 */
const fs = require('fs');
const auth = require('./webauthn_authenticator');

// SEC-2: no committed fallback passwords/gate token — env or explicit failure.
function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (SEC-2: no fallback secret; export it before running)`);
  return value;
}
const API = (process.env.NABD_API || 'http://127.0.0.1:8002/api/v1').replace(/\/$/, '');
const MAIL = process.env.NABD_MAIL || '/tmp/nabd-mail.jsonl';
// v4 — 7C-C2/C3: JwtAuthGuard rejects an admin JWT on ANY non-public route
// without the admin-gate token (C3: x-admin-gate-token == ADMIN_GATE_TOKEN) and
// an enrolled device (C2: x-admin-device in admin_devices). The gate backend
// is started with ADMIN_GATE_TOKEN=live-gate-token (start-backend.sh) and the
// Python harness sends both headers on every admin call (tools/live/lib.py);
// this script called the API directly with NEITHER, so GET /auth/me 403'd on
// the v3 proof run (annotation: "/auth/me returned no user id (403)") and the
// gate died at setup. Same env names and defaults as lib.py — run_gate.sh
// exports them before the setup seeds.
const GATE_TOKEN = process.env.ADMIN_GATE_TOKEN || process.env.NABD_ADMIN_GATE_TOKEN;
if (!GATE_TOKEN) throw new Error('NABD_ADMIN_GATE_TOKEN/ADMIN_GATE_TOKEN is not set (SEC-2: no fallback gate token; export it before running)');
const DEVICE_ID = process.env.NABD_ADMIN_DEVICE || 'live-gate-owner-macbook-01';
const ACCOUNTS = [
  // Passwords: the seed's own env values (tools/live/seed_admin.js) — required, no fallback (SEC-2).
  { email: (process.env.LIVE_ADMIN_EMAIL || 'admin@nabd.test').toLowerCase(), password: requiredEnv('LIVE_ADMIN_PASSWORD') },
  { email: (process.env.LIVE_OWNER_EMAIL || 'owner@nabd.test').toLowerCase(), password: requiredEnv('LIVE_OWNER_PASSWORD') },
];

async function api(method, p, { token, body } = {}) {
  const res = await fetch(API + p, {
    method,
    headers: {
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      // v4: both headers on EVERY call, like the Python Client. The public
      // login legs ignore them; every authenticated leg requires them (C3 on
      // all of them, C2 on all but /admin/devices/* and /auth/login|heartbeat
      // — and /admin/devices/requests/:id/confirm reads the caller device
      // from x-admin-device). Sending them unconditionally cannot 403 a leg
      // that would otherwise pass: a public leg returns before C2/C3 run.
      'x-admin-gate-token': GATE_TOKEN,
      'x-admin-device': DEVICE_ID,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { ok: res.status >= 200 && res.status < 300, status: res.status, body: parsed };
}

/** Field read that tolerates the {data: ...} envelope some responses carry (same dig as lib.py's Resp.get). */
function dig(body, key) {
  if (body && typeof body === 'object') {
    if (body[key] !== undefined) return body[key];
    if (body.data && typeof body.data === 'object') return body.data[key];
  }
  return undefined;
}
function asList(body) {
  if (Array.isArray(body)) return body;
  if (body && Array.isArray(body.data)) return body.data;
  return [];
}
function tokenOf(body) {
  const t = dig(body, 'token');
  if (typeof t === 'string' && t) return t;
  if (t && typeof t === 'object' && typeof t.accessToken === 'string') return t.accessToken;
  const at = dig(body, 'access_token');
  return typeof at === 'string' && at ? at : null;
}

/** Newest 6-digit code mailed to `to` at/after `sinceSec` — the same read lib.py's mail_code does of
 * the SMTP sink file (whose `at` is time.time(), seconds). `subjectNeedle`, when given, restricts
 * to mails whose subject contains it (v4: the device-enrolment code mail is 'New admin device
 * approval code'; without the filter an OTP mail to the same address could be mistaken for it). */
async function waitMailCode(to, sinceSec, timeoutMs = 30000, subjectNeedle) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const lines = fs.readFileSync(MAIL, 'utf8').split('\n').filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        const m = JSON.parse(lines[i]);
        if (m.at >= sinceSec && (m.to || []).some((t) => String(t).toLowerCase() === to)
            && (!subjectNeedle || String(m.subject || '').toLowerCase().includes(subjectNeedle.toLowerCase()))) {
          const hit = `${m.subject || ''} ${m.body || ''}`.match(/(?<!\d)(\d{6})(?!\d)/);
          if (hit) return hit[1];
        }
      }
    } catch { /* sink has written nothing yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

/** One-line diagnosis of the sink file for the OTP timeout error: how many
 * mails it holds, the newest timestamp, and whether anything was ever mailed
 * to this address. A stale mail to the address proves the sink works but this
 * login's OTP never arrived; no mail at all points at the sink or the send
 * path. Printed with the failure so the next proof run names the leg. */
function mailState(to) {
  try {
    const lines = fs.readFileSync(MAIL, 'utf8').split('\n').filter(Boolean);
    let newest = 0; let toCount = 0; let newestTo = 0;
    for (const line of lines) {
      const m = JSON.parse(line);
      if (typeof m.at === 'number' && m.at > newest) newest = m.at;
      if ((m.to || []).some((t) => String(t).toLowerCase() === to)) {
        toCount++;
        if (typeof m.at === 'number' && m.at > newestTo) newestTo = m.at;
      }
    }
    return `${MAIL}: ${lines.length} mail(s), newest at ${newest || 'none'}; ${toCount} to ${to} (newest ${newestTo || 'none'}), now ${Date.now() / 1000}`;
  } catch (e) {
    return `${MAIL}: unreadable (${e.message})`;
  }
}

/**
 * A session token for the account, completing whichever second factor the
 * account currently has: e-mailed OTP while no passkey is enrolled (the
 * product's bootstrap), the enrolled passkey afterwards.
 */
async function loginSession(email, password, keyData) {
  const t0 = Date.now() / 1000; // the sink's `at` is in seconds, like lib.py's mail_code window
  const r = await api('POST', '/auth/login', { body: { identifier: email, password } });
  const direct = tokenOf(r.body);
  if (r.ok && direct) return direct;
  if (dig(r.body, 'requires_passkey')) {
    const entry = keyData.accounts[email];
    if (!entry) {
      throw new Error(`${email}: login requires a passkey but ${auth.keyFilePath()} holds none for this account — ` +
        'it was enrolled outside this gate run. Wipe the test database (fresh stack) or restore the key file; ' +
        'there is deliberately no way around the second factor.');
    }
    const options = dig(r.body, 'passkey_options') || {};
    const assertion = auth.assertionResponse(entry, {
      challenge: options.challenge, origin: auth.origin(), rpId: auth.rpId(), userHandle: entry.user_id,
    });
    auth.saveKeyFile(keyData); // the assertion bumped the signature counter
    const v = await api('POST', '/auth/passkey/login/verify', { body: { identifier: email, response: assertion } });
    const token = tokenOf(v.body);
    if (!v.ok || !token) throw new Error(`${email}: passkey login failed (${v.status}): ${JSON.stringify(v.body).slice(0, 300)}`);
    return token;
  }
  if (dig(r.body, 'requires_2fa')) {
    const code = await waitMailCode(email, t0);
    if (!code) throw new Error(`${email}: no OTP mail arrived within 30s — ${mailState(email)} (is smtp_sink.py running? did /auth/login send the OTP?)`);
    const v = await api('POST', '/auth/login/verify-2fa', { body: { identifier: email, code } });
    const token = tokenOf(v.body);
    if (!v.ok || !token) throw new Error(`${email}: OTP verify failed (${v.status}): ${JSON.stringify(v.body).slice(0, 300)}`);
    return token;
  }
  throw new Error(`${email}: unexpected login answer (${r.status}): ${JSON.stringify(r.body).slice(0, 300)}`);
}

/**
 * v4 — enrol the gate's shared device id for this account (D-35 bootstrap)
 * BEFORE any authenticated call. The device id is the SAME one the Python
 * harness sends (NABD_ADMIN_DEVICE, default live-gate-owner-macbook-01): the
 * 2-device limit (MAX_ACTIVE_ADMIN_DEVICES) leaves no room for a second
 * script-owned id — the browser device takes the second slot at journey time,
 * and j_admin.py's enrolment of this id is then an idempotent no-op
 * (already_enrolled). The FIRST device needs only the e-mailed code
 * (admin-device-approval.service.ts confirm(): active == 0 skips approval);
 * an already-enrolled id answers already_enrolled. A 409 here (limit, or
 * approval_required because some other device got in first) fails loudly
 * instead of letting /auth/me 403 later with no diagnosis.
 */
async function ensureGateDevice(token, email) {
  const t0 = Date.now() / 1000; // the sink's `at` is in seconds; the code mail is sent by the enroll call below
  const r = await api('POST', '/admin/devices/enroll', { token, body: { device_id: DEVICE_ID, name: 'live gate admin device' } });
  if (dig(r.body, 'status') === 'already_enrolled') {
    console.log(`admin device already enrolled for ${email} (${DEVICE_ID})`);
    return;
  }
  if (!(r.status === 202 && dig(r.body, 'status') === 'pending_approval' && dig(r.body, 'request_id'))) {
    throw new Error(`${email}: admin device enrol failed (${r.status}): ${JSON.stringify(r.body).slice(0, 300)}`);
  }
  const requestId = dig(r.body, 'request_id');
  const code = await waitMailCode(email, t0, 30000, 'device approval');
  if (!code) throw new Error(`${email}: no device-enrolment code mail arrived within 30s — ${mailState(email)} (is smtp_sink.py running? did /admin/devices/enroll send it?)`);
  const c = await api('POST', `/admin/devices/requests/${requestId}/confirm`, { token, body: { code } });
  if (!c.ok) throw new Error(`${email}: admin device confirm failed (${c.status}): ${JSON.stringify(c.body).slice(0, 300)}`);
  console.log(`admin device enrolled for ${email} (${DEVICE_ID})`);
}

async function enrolAccount({ email, password }) {
  const keyData = auth.loadKeyFile();
  let entry = keyData.accounts[email] || null;
  const token = await loginSession(email, password, keyData);

  // v4: the device must be enrolled before the first authenticated call —
  // GET /auth/me below is that call, and it 403'd on the v3 proof run
  // without these headers. Its success here proves C2+C3 both pass.
  await ensureGateDevice(token, email);

  const me = await api('GET', '/auth/me', { token });
  const userId = dig(me.body, 'id') || dig(dig(me.body, 'user') || {}, 'id');
  if (!userId) throw new Error(`${email}: /auth/me returned no user id (${me.status})`);
  if (entry && entry.user_id !== userId) entry.user_id = userId;

  const devices = await api('GET', '/auth/passkey/devices', { token });
  if (entry && devices.ok && asList(devices.body).some((d) => d.credential_id === entry.credential_id)) {
    auth.saveKeyFile(keyData);
    console.log(`passkey already enrolled for ${email} (${entry.credential_id})`);
    return;
  }

  // Fresh stack (or a key file kept across a DB wipe): enrol the stored
  // keypair, or mint one on first sight of the account.
  if (!entry) {
    entry = auth.createCredential();
    keyData.accounts[email] = entry;
  }
  entry.user_id = userId;
  const opts = await api('POST', '/auth/passkey/enroll/options', { token });
  const challenge = dig(opts.body, 'challenge');
  if (!opts.ok || !challenge) throw new Error(`${email}: enroll/options failed (${opts.status}): ${JSON.stringify(opts.body).slice(0, 300)}`);
  const response = auth.registrationResponse(entry, { challenge, origin: auth.origin(), rpId: auth.rpId() });
  const verify = await api('POST', '/auth/passkey/enroll/verify', {
    token,
    body: { response, device_name: 'live gate software authenticator' },
  });
  if (!verify.ok) throw new Error(`${email}: enroll/verify failed (${verify.status}): ${JSON.stringify(verify.body).slice(0, 300)}`);
  auth.saveKeyFile(keyData);

  const after = await api('GET', '/auth/passkey/devices', { token });
  if (!(after.ok && asList(after.body).some((d) => d.credential_id === entry.credential_id))) {
    throw new Error(`${email}: enrolment answered ok but the credential is not listed by /auth/passkey/devices`);
  }
  console.log(`passkey enrolled for ${email} (${entry.credential_id})`);
}

(async () => {
  for (const account of ACCOUNTS) {
    await enrolAccount(account);
  }
})().catch((e) => { console.error(`enroll_passkeys: ${e.message || e}${e.cause ? ` (cause: ${e.cause.message || e.cause})` : ''}`); process.exit(1); });
