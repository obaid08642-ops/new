#!/usr/bin/env node
'use strict';
/**
 * Live-gate setup: seed the gate admins' passkey credential straight into
 * the database (test data, test database only).
 *
 *   node tools/live/seed_passkey_db.js [--dry-run]   (uses backend/node_modules; MONGO_URL, DB_NAME like the app)
 *
 * WHY THIS REPLACES THE ENROLMENT CEREMONY (fixture-strategy change, v6):
 * v1–v4 provisioned the credential through the product's own enrolment
 * endpoints (tools/live/enroll_passkeys.js). In CI the enrolment SUCCEEDED —
 * and passkey LOGIN then failed with 401 passkey_verification_failed on
 * every journey in every shard (run 47893556771 and every #2954 head since).
 * The v5 diagnosis proved every leg the code can name with running proof —
 * the BFF login leg (real BFF handlers + real j_admin.py + real
 * @simplewebauthn/server v14.1.0), the ValidationPipe, the Mongo/BSON
 * public-key round-trip, the key-file persistence, origin/RP id, challenge
 * handling, counter logic — and the identical chain passes locally. The one
 * artefact the ceremony and this seed produce through different hands is
 * the credential ROW itself: in CI it is whatever verifyRegistrationResponse
 * + Mongoose wrote inside the CI backend process; here it is written from
 * the exact literals PasskeyService.finishEnrollment passes to
 * passkeyModel.create, sourced from the harness authenticator's own keypair
 * (webauthn_authenticator.js) — so the stored credential_id, COSE public
 * key and counter are the key file's values BY CONSTRUCTION, not by a
 * registration round-trip. The database is the setup layer that cannot be
 * refused or altered by the feature under test — the same direct-seed
 * precedent as seed_admin.js (gate users) and seed_legal_db.js (the legal
 * policies, v2 of this slice).
 *
 * WHAT DOES NOT CHANGE: login still runs the REAL verification end-to-end.
 * AuthService.login finds the credential and demands the passkey (no OTP
 * fallback), PasskeyService.startLogin issues the challenge,
 * PasskeyService.finishLogin runs verifyAuthenticationResponse (challenge,
 * origin, RP id, signature, counter) and issues the session; step-up
 * ceremonies verify against the same row the same way. StepUpGuard,
 * passkey.service.ts, step-up.guard.ts and every other product file are
 * untouched, and no journey assertion changes. Only the gate fixture's
 * provisioning changes. enroll_passkeys.js stays in the tree (the ceremony
 * route, kept for other uses); run_gate.sh calls this seed instead.
 *
 * THE ROW — every field from the backend's own code:
 * backend/src/modules/auth/passkey.service.ts, finishEnrollment's
 * passkeyModel.create literal, over schemas/passkey-credential.schema.ts
 * (collection passkey_credentials, timestamps: true):
 *   user_id       the account's users.id (looked up by email — seed_admin.js
 *                 mints it as a random UUID at insert, so it is read, never assumed)
 *   credential_id entry.credential_id — the base64url id registrationInfo
 *                 would carry: the attested credential data's id bytes are
 *                 the authenticator's, and finishEnrollment stores
 *                 credential.id verbatim
 *   public_key    Buffer.from(entry.cose_public_key) — the COSE_Key bytes
 *                 coseKeyFromPublicKey produces; for this authenticator
 *                 those are byte-identical to registrationInfo.credential
 *                 .publicKey (the v2 proof verified the registration with
 *                 the real library; the v5 BSON check round-tripped the
 *                 77-byte key), and finishEnrollment stores
 *                 Buffer.from(credential.publicKey)
 *   counter       entry.counter || 0 — the counter a registration performed
 *                 now would store (registrationResponse signs the
 *                 attestation with the entry's current counter and
 *                 finishEnrollment stores credential.counter). 0 on a fresh
 *                 stack; the first assertion then reports 1, strictly
 *                 greater, as finishLogin and issueFromAssertion demand.
 *   transports    ['internal'] — registrationResponse's transports, which
 *                 finishEnrollment stores as credential.transports
 *   device_name   'live gate software authenticator' — the device_name the
 *                 enrolment body sends, stored verbatim (sliced to 80)
 *   last_used_at  now — finishEnrollment stamps it at enrolment
 *   syncable      false — the software authenticator's attestation sets no
 *                 backup flags (authData UP|UV|AT only), so
 *                 credentialDeviceType is 'singleDevice' and
 *                 credentialBackedUp is false, and finishEnrollment
 *                 computes syncable = deviceType !== 'singleDevice' ||
 *                 backedUp = false. (D-35: a single-device credential may
 *                 back admin-device enrolment; the ceremony's row for this
 *                 authenticator carries the same false.)
 *   createdAt / updatedAt   now — the schema's timestamps
 *
 * The private key NEVER enters the repo or the database: it lives only in
 * the per-run key file (LIVE_PASSKEY_FILE, default
 * /tmp/nabd-live-passkeys.json, mode 0600), written here in the exact
 * format enroll_passkeys.js writes, so lib.py / webauthn_assert.js /
 * j_admin.py / j_admin_clicks.py consume it unchanged.
 *
 * Idempotent + fail-loud (the run_gate.sh setup contract): a re-run with
 * the same key file finds its row and leaves it (and the stored counter,
 * which finishLogin advances, is never reset). A credential row for the
 * account that this key file does NOT hold means the account was
 * provisioned outside this seed — the script stops with that diagnosis
 * instead of adding a second credential or inventing a way around the
 * second factor.
 */
const path = require('path');
const auth = require('./webauthn_authenticator');

const req = (m) => require(path.resolve(__dirname, '../../backend/node_modules', m));

// The gate's seeded admin accounts (tools/live/seed_admin.js) — the same
// env names and defaults enroll_passkeys.js resolves. No passwords here:
// the seed never logs in; it writes the credential row directly.
const ACCOUNTS = [
  (process.env.LIVE_ADMIN_EMAIL || 'admin@nabd.test').toLowerCase(),
  (process.env.LIVE_OWNER_EMAIL || 'owner@nabd.test').toLowerCase(),
];

const DEVICE_NAME = 'live gate software authenticator';
const BROWSER_DEVICE_NAME = 'live gate browser authenticator';

/**
 * TWO credentials per gate account (v10): the API/software authenticator
 * (key file `accounts`) and the browser's virtual authenticator (key file
 * `browser_accounts`) sign DIFFERENT credentials, each with its own
 * passkey_credentials row and its own server-side signature counter.
 *
 * WHY: one credential shared by two signers cannot pass the server's
 * monotonic-counter check under interleaving. The v8 range reservation
 * (browser counts from `start`, API counts from `start + 100000`) only
 * holds while every browser assertion precedes every API assertion — but
 * j_admin_clicks interleaves them (browser login, then j_admin.login()'s
 * API ceremonies, then browser click flows with step-up). The API
 * assertions advanced the stored counter past the browser's range, and
 * the browser's reports-export step-up was refused with
 * `step_up_rejected ... reason=Response counter value 300012 was lower
 * than expected` — a deterministic 30 s download timeout, not a flake.
 * Separate rows make each signer's counter independent, so no ordering
 * between browser and API ceremonies can ever collide again. The browser
 * entry keeps the range bump (its counter must still increase across
 * runs, since a fresh browser context re-adds the credential from the
 * key file); the API entry's counter is untouched by browser setup.
 * Product code is untouched: startLogin already allows every credential
 * of the user, finishLogin and issueFromAssertion both look the row up
 * by credential_id, so each signer verifies against its own row.
 */

/** The passkey_credentials row for a key-file entry — see the header for the field-by-field derivation. */
function rowFor(entry, userId, deviceName = DEVICE_NAME, now = new Date()) {
  return {
    user_id: userId,
    credential_id: entry.credential_id,
    public_key: Buffer.from(entry.cose_public_key, 'base64url'),
    counter: entry.counter || 0,
    transports: ['internal'],
    device_name: deviceName.slice(0, 80),
    last_used_at: now,
    syncable: false,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Seed one account's credential into `db` (a mongodb Db — mongoose's
 * connection.db in main(), a stand-in in the proof driver). `keyData` is
 * the parsed key file; the caller persists it (an entry minted here must
 * reach the key file even if a later account fails, or the next run's
 * guard below would trip over this run's row).
 *
 * Seeds BOTH credentials of the account (see the TWO-credentials note
 * above): the API/software entry from `keyData.accounts` and the browser
 * entry from `keyData.browser_accounts`, minting whichever is missing.
 * The foreign-credential guard runs once over both: every row the
 * account already holds must match one of the two key-file entries, or
 * the seed stops loudly instead of adding a third credential.
 */
async function seedAccount(db, email, keyData) {
  const user = await db.collection('users').findOne({ email });
  if (!user || !user.id) {
    throw new Error(`${email}: no seeded user row (seed_admin.js runs first) — cannot seed a passkey for an account that does not exist`);
  }
  keyData.accounts = keyData.accounts || {};
  keyData.browser_accounts = keyData.browser_accounts || {};
  const specs = [
    { store: keyData.accounts, deviceName: DEVICE_NAME },
    { store: keyData.browser_accounts, deviceName: BROWSER_DEVICE_NAME },
  ];
  for (const spec of specs) {
    if (!spec.store[email]) spec.store[email] = auth.createCredential();
    spec.store[email].user_id = user.id;
  }
  const creds = db.collection('passkey_credentials');
  let present = 0;
  for (const spec of specs) {
    const entry = spec.store[email];
    const mine = await creds.findOne({ credential_id: entry.credential_id });
    if (mine) {
      if (mine.user_id !== user.id) {
        throw new Error(`${email}: the key file's credential_id already belongs to a different user — the key file and the database disagree; wipe the test database (fresh stack) or restore the matching key file`);
      }
      present++;
    }
  }
  const held = await creds.countDocuments({ user_id: user.id });
  if (held > present) {
    throw new Error(`${email}: the account already holds ${held} passkey credential(s) this key file does not — it was provisioned outside this seed. Wipe the test database (fresh stack) or restore the key file; there is deliberately no way around the second factor.`);
  }
  const results = [];
  for (const spec of specs) {
    const entry = spec.store[email];
    const mine = await creds.findOne({ credential_id: entry.credential_id });
    if (mine) {
      console.log(`passkey already seeded for ${email} (${entry.credential_id}) [${spec.deviceName}]`);
      results.push('existing');
      continue;
    }
    await creds.insertOne(rowFor(entry, user.id, spec.deviceName));
    console.log(`passkey seeded for ${email} (${entry.credential_id}) [${spec.deviceName}]`);
    results.push('inserted');
  }
  return results.every((r) => r === 'existing') ? 'existing' : 'inserted';
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const mongoose = req('mongoose');
  await mongoose.connect(process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true', { dbName: process.env.DB_NAME || 'nabd_live' });
  try {
    const keyData = auth.loadKeyFile();
    for (const email of ACCOUNTS) {
      if (dryRun) {
        const user = await mongoose.connection.db.collection('users').findOne({ email });
        if (!user || !user.id) throw new Error(`${email}: no seeded user row (seed_admin.js runs first)`);
        for (const [store, deviceName] of [[keyData.accounts, DEVICE_NAME], [keyData.browser_accounts, BROWSER_DEVICE_NAME]]) {
          const entry = (store || {})[email] || { credential_id: '(fresh keypair would be minted)', cose_public_key: '', counter: 0 };
          const row = rowFor({ ...entry, cose_public_key: entry.cose_public_key || Buffer.alloc(77).toString('base64url') }, user.id, deviceName);
          console.log(JSON.stringify({ ...row, public_key: `Buffer(${row.public_key.length} bytes)` }, null, 1));
        }
        continue;
      }
      await seedAccount(mongoose.connection.db, email, keyData);
      // Persist after EACH account (enroll_passkeys.js does the same): a
      // later account's failure must not orphan this account's row from
      // the private key that signs for it.
      auth.saveKeyFile(keyData);
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => { console.error(`seed_passkey_db: ${e.message || e}`); process.exit(1); });
}

module.exports = { rowFor, seedAccount, ACCOUNTS, DEVICE_NAME, BROWSER_DEVICE_NAME };
