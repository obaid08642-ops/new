/**
 * Single source of truth for WebAuthn relying-party settings, shared by passkey
 * enrollment/login (PasskeyService) and step-up re-authentication (StepUpService).
 *
 * Two copies of this logic used to disagree: PasskeyService used rpID 'nabd.plus'
 * and origin https://admin.nabd.plus, while StepUpService derived the rpID from
 * PASSKEY_ORIGIN/APP_ORIGIN (default http://localhost:3001) and accepted a single
 * origin. A credential registered for rpID nabd.plus then failed every step-up
 * assertion. Both services now read this module.
 */
export const DEFAULT_RP_ID = 'nabd.plus';
export const DEFAULT_ORIGINS = ['https://admin.nabd.plus', 'https://nabd.plus'];

export function webauthnRpId(env: NodeJS.ProcessEnv = process.env): string {
  // PASSKEY_RP_ID is the legacy name once used by the step-up guard.
  return (env.WEBAUTHN_RP_ID || env.PASSKEY_RP_ID || DEFAULT_RP_ID).trim();
}

export function webauthnOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.WEBAUTHN_ORIGIN || env.PASSKEY_ORIGIN;
  const list = raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];
  return list.length ? list : [...DEFAULT_ORIGINS];
}

/**
 * The stored COSE public key as raw bytes, whatever shape the read returned.
 *
 * Credential rows are read with `.lean()`, and under lean a Buffer-typed
 * field comes back as a BSON Binary, NOT a Buffer. `new Uint8Array(binary)`
 * is silently EMPTY (Binary.length is a method, not a number), so passing a
 * lean-read key straight to verifyAuthenticationResponse handed the library
 * zero key bytes and every assertion — login and step-up alike — was
 * rejected (the COSE decoder's "No data"). A hydrated document instead
 * returns a real Buffer. Normalize every representation (Buffer, Uint8Array,
 * BSON Binary, {type:'Buffer',data:[...]}, number[]) to the actual bytes so
 * verification always runs against the stored key.
 */
export function storedPublicKeyBytes(value: any): Uint8Array<ArrayBuffer> {
  if (!value) return new Uint8Array(0);
  if (value instanceof Uint8Array) return new Uint8Array(value);
  // BSON Binary (what a .lean() read returns): its bytes live in .buffer.
  if (value.buffer instanceof Uint8Array) return new Uint8Array(value.buffer);
  if (value.type === 'Buffer' && Array.isArray(value.data)) return new Uint8Array(value.data);
  if (Array.isArray(value)) return new Uint8Array(value);
  return new Uint8Array(0);
}
