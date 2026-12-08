/** The backend's password minimum (backend/src/common/password-security.service.ts MIN_PASSWORD_LENGTH). */
export const MIN_PASSWORD_LENGTH = 8;
/** The backend's password ceiling: MAX_PASSWORD_LENGTH_BYTES in the same service — 72 BYTES, not characters. */
export const MAX_PASSWORD_BYTES = 72;

/** The UTF-8 byte length of a password: the unit the backend's ceiling is measured in. */
export function passwordByteLength(password: string): number {
  return new TextEncoder().encode(password).length;
}

/** True when a password breaks the backend's local rules (min 8 characters, max 72 bytes). Breach screening stays server-side. */
export function passwordOutOfRule(password: string): boolean {
  return password.length < MIN_PASSWORD_LENGTH || passwordByteLength(password) > MAX_PASSWORD_BYTES;
}

/**
 * A register identifier the backend can actually verify (W-16): with an "@" it must be e-mail-shaped;
 * without one the backend treats it as a phone, so it must be phone-shaped (digits with an optional
 * leading +, spaces/dashes/parentheses ignored). Anything else creates an account that can never be
 * verified, so the form and the BFF refuse it up front.
 */
export function validIdentifier(raw: string): boolean {
  const value = raw.trim();
  if (value.includes("@")) return /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/.test(value);
  return /^\+?\d{7,15}$/.test(value.replace(/[\s()\-]/g, ""));
}

export type RegisterProblem = "errName" | "errIdentifier" | "errPassword" | "errPasswordLong" | "errMismatch" | "errAgree";

/** The first rule a registration breaks, in the order of the fields; null when the form can be sent. */
export function registerProblem(form: { name: string; identifier: string; password: string; confirm: string }, agreed: boolean): RegisterProblem | null {
  if (form.name.trim().length < 2) return "errName";
  if (!validIdentifier(form.identifier)) return "errIdentifier";
  if (form.password.length < MIN_PASSWORD_LENGTH) return "errPassword";
  if (passwordByteLength(form.password) > MAX_PASSWORD_BYTES) return "errPasswordLong";
  if (form.password !== form.confirm) return "errMismatch";
  if (!agreed) return "errAgree";
  return null;
}
