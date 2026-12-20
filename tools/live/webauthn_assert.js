#!/usr/bin/env node
'use strict';
/**
 * One WebAuthn assertion from a gate account's enrolled software
 * authenticator, for tools/live/lib.py (webauthn_assertion).
 *
 *   stdin:  {"email": "admin@nabd.test", "challenge": "<base64url>"}
 *   stdout: the AuthenticationResponseJSON
 *
 * Used for the two ceremonies an enrolled gate admin meets: passkey login
 * (j_admin.login) and step-up token issue (lib.py's step_up_token). The
 * signature counter lives in the key file (webauthn_authenticator.js) and is
 * bumped + persisted on every assertion, so counters never repeat across the
 * API and browser ceremonies of a run (the browser's virtual authenticator
 * counts inside its own reserved range — see lib.py).
 */
const auth = require('./webauthn_authenticator');

let input = '';
process.stdin.on('data', (d) => { input += d; }).on('end', () => {
  try {
    const { email, challenge } = JSON.parse(input);
    if (!email || !challenge) throw new Error('email and challenge are required');
    const keyData = auth.loadKeyFile();
    const entry = keyData.accounts[String(email).toLowerCase()];
    if (!entry) throw new Error(`no enrolled passkey for ${email} in ${auth.keyFilePath()}`);
    const assertion = auth.assertionResponse(entry, {
      challenge, origin: auth.origin(), rpId: auth.rpId(), userHandle: entry.user_id,
    });
    auth.saveKeyFile(keyData);
    process.stdout.write(JSON.stringify(assertion));
  } catch (e) {
    console.error(`webauthn_assert: ${e.message || e}`);
    process.exit(1);
  }
});
