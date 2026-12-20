'use strict';
/**
 * Software WebAuthn authenticator for the live gate (TEST ENVIRONMENT ONLY).
 *
 * Why this exists: audit5 S1 made @StepUp() fail closed for admin accounts with
 * no enrolled passkey (403 step_up_enrolment_required), and an admin account
 * WITH a passkey gets no OTP fallback at login (auth.service.ts: the only next
 * step after the password is the WebAuthn assertion). The gate's seeded admins
 * (tools/live/seed_admin.js) are password-only, so every journey that calls a
 * @StepUp() route — and, once a passkey exists, every admin login itself —
 * needs a real credential and real assertions. This module is that credential:
 * a P-256 key pair that performs exactly the cryptographic operations a
 * Touch ID / Face ID authenticator performs (the same byte formats as the
 * backend's own test double, backend/src/modules/auth/passkey.fake-authenticator.ts),
 * provisioned into the gate database by tools/live/seed_passkey_db.js
 * (which writes the credential row finishEnrollment would write, from this
 * module's keypair) and used by tools/live/webauthn_assert.js.
 *
 * The private key NEVER enters the repo: it lives in a per-run key file
 * (default /tmp/nabd-live-passkeys.json, mode 0600, path override
 * LIVE_PASSKEY_FILE), in the same spirit as the per-run field-encryption key
 * file in start-backend.sh. Nothing here is imported by product code, and the
 * RP settings below mirror backend/src/common/webauthn-config.ts so the gate
 * scripts and the backend always agree on rpId/origin.
 */
const { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign } = require('crypto');
const fs = require('fs');

const FLAG_UP = 0x01; // user present
const FLAG_UV = 0x04; // user verified
const FLAG_AT = 0x40; // attested credential data included

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** Same resolution order as backend/src/common/webauthn-config.ts. */
function rpId(env = process.env) {
  return (env.WEBAUTHN_RP_ID || env.PASSKEY_RP_ID || 'nabd.plus').trim();
}
function origins(env = process.env) {
  const raw = env.WEBAUTHN_ORIGIN || env.PASSKEY_ORIGIN;
  const list = raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];
  return list.length ? list : ['https://admin.nabd.plus', 'https://nabd.plus'];
}
function origin(env = process.env) {
  return origins(env)[0];
}
function keyFilePath(env = process.env) {
  return env.LIVE_PASSKEY_FILE || '/tmp/nabd-live-passkeys.json';
}

function loadKeyFile(env = process.env) {
  try {
    const data = JSON.parse(fs.readFileSync(keyFilePath(env), 'utf8'));
    if (data && typeof data === 'object' && data.accounts) return data;
  } catch { /* first run: no file yet */ }
  return { accounts: {} };
}

function saveKeyFile(data, env = process.env) {
  const p = keyFilePath(env);
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, p);
  fs.chmodSync(p, 0o600);
}

/** COSE_Key for ES256 — byte-for-byte the layout of coseKeyFromPublicKey in passkey.fake-authenticator.ts. */
function coseKeyFromPublicKey(publicKey) {
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  return Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    x,
    Buffer.from([0x22, 0x58, 0x20]),
    y,
  ]);
}

/**
 * Minimal CBOR encoder — only what an attestation object needs
 * (maps with text keys, text, byte strings, nested maps). The registration
 * uses attestationType 'none' (passkey.service.ts startEnrollment), so the
 * attestation object is {fmt: 'none', attStmt: {}, authData: <bytes>}.
 */
function cborEncode(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    const buf = Buffer.from(value);
    let head;
    if (buf.length < 24) head = Buffer.from([0x40 + buf.length]);
    else if (buf.length < 256) head = Buffer.from([0x58, buf.length]);
    else { head = Buffer.alloc(3); head[0] = 0x59; head.writeUInt16BE(buf.length, 1); }
    return Buffer.concat([head, buf]);
  }
  if (typeof value === 'string') {
    const buf = Buffer.from(value, 'utf8');
    let head;
    if (buf.length < 24) head = Buffer.from([0x60 + buf.length]);
    else if (buf.length < 256) head = Buffer.from([0x78, buf.length]);
    else { head = Buffer.alloc(3); head[0] = 0x79; head.writeUInt16BE(buf.length, 1); }
    return Buffer.concat([head, buf]);
  }
  if (value instanceof Map) {
    const entries = [...value.entries()];
    let head;
    if (entries.length < 24) head = Buffer.from([0xa0 + entries.length]);
    else { head = Buffer.alloc(2); head[0] = 0xb8; head[1] = entries.length; }
    return Buffer.concat([head, ...entries.flatMap(([k, v]) => [cborEncode(k), cborEncode(v)])]);
  }
  throw new Error(`cborEncode: unsupported value ${typeof value}`);
}

/** A fresh credential record for the key file (private key as PKCS#8 DER, base64url). */
function createCredential() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return {
    credential_id: b64url(randomBytes(32)),
    private_key: b64url(privateKey.export({ type: 'pkcs8', format: 'der' })),
    cose_public_key: b64url(coseKeyFromPublicKey(publicKey)),
    counter: 0,
    user_id: null,
  };
}

/** RegistrationResponseJSON for POST /auth/passkey/enroll/verify (attestation 'none'). */
function registrationResponse(entry, { challenge, origin: o, rpId: rp }) {
  const credId = Buffer.from(entry.credential_id, 'base64url');
  const cose = Buffer.from(entry.cose_public_key, 'base64url');
  const rpIdHash = createHash('sha256').update(rp).digest();
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(entry.counter || 0, 0);
  const credIdLen = Buffer.alloc(2);
  credIdLen.writeUInt16BE(credId.length, 0);
  const authData = Buffer.concat([
    rpIdHash, Buffer.from([FLAG_UP | FLAG_UV | FLAG_AT]), counter,
    Buffer.alloc(16), // AAGUID: zeroed, as platform authenticators in tests present
    credIdLen, credId, cose,
  ]);
  const attestationObject = cborEncode(new Map([
    ['fmt', 'none'],
    ['attStmt', new Map()],
    ['authData', authData],
  ]));
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin: o, crossOrigin: false }), 'utf8');
  return {
    id: entry.credential_id,
    rawId: entry.credential_id,
    type: 'public-key',
    authenticatorAttachment: 'platform',
    clientExtensionResults: {},
    response: {
      clientDataJSON: b64url(clientDataJSON),
      attestationObject: b64url(attestationObject),
      transports: ['internal'],
    },
  };
}

/**
 * AuthenticationResponseJSON signed by the entry's private key. Bumps the
 * entry's signature counter (the caller persists the key file afterwards):
 * the server rejects a counter that does not increase, exactly as it would
 * for a cloned hardware authenticator.
 */
function assertionResponse(entry, { challenge, origin: o, rpId: rp, userHandle } = {}) {
  entry.counter = (entry.counter || 0) + 1;
  const rpIdHash = createHash('sha256').update(rp).digest();
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(entry.counter, 0);
  const authenticatorData = Buffer.concat([rpIdHash, Buffer.from([FLAG_UP | FLAG_UV]), counter]);
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin: o, crossOrigin: false }), 'utf8');
  const clientDataHash = createHash('sha256').update(clientDataJSON).digest();
  const key = createPrivateKey({ key: Buffer.from(entry.private_key, 'base64url'), format: 'der', type: 'pkcs8' });
  const signature = sign('sha256', Buffer.concat([authenticatorData, clientDataHash]), key);
  const response = {
    clientDataJSON: b64url(clientDataJSON),
    authenticatorData: b64url(authenticatorData),
    signature: b64url(signature),
  };
  if (userHandle) response.userHandle = b64url(Buffer.from(String(userHandle), 'utf8'));
  return {
    id: entry.credential_id,
    rawId: entry.credential_id,
    type: 'public-key',
    authenticatorAttachment: 'platform',
    clientExtensionResults: {},
    response,
  };
}

module.exports = {
  rpId, origins, origin, keyFilePath, loadKeyFile, saveKeyFile,
  createCredential, registrationResponse, assertionResponse, coseKeyFromPublicKey, cborEncode,
};
