/**
 * C5 (owner+lawyer decisions 2026-12-13): a Saudi provider may not be
 * approved/listed until their VAT-registration status is declared.
 *
 * Why: from January 2026 a marketplace that facilitates a supply by a
 * resident provider who is NOT VAT-registered becomes responsible for the
 * VAT on that supply itself (deemed-supplier rule). The platform therefore
 * has to know, per Saudi provider and before listing, whether they are
 * registered — and if they claim to be, hold the VAT number that will be
 * invoiced against. `not_registered` is a valid declaration (the accountant
 * decides how those supplies are treated); a MISSING or malformed
 * declaration is what blocks approval.
 *
 * Scope: Saudi market only. Egypt has its own tax gate (C2/C3, accountant)
 * and is never blocked by this rule. Legacy unstamped rows are Saudi (the
 * launch market), matching the market-stamp convention.
 */

export type VatRegistrationStatus = 'registered' | 'not_registered';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Saudi VAT numbers are 15 digits. Format only — ZATCA verification is the accountant's step. */
export function isSaudiVatNumber(raw: unknown): boolean {
  return /^[0-9]{15}$/.test(str(raw).replace(/[\s-]/g, ''));
}

/**
 * Problem codes blocking approval of this provider, [] when the declaration
 * is complete (or the provider is not Saudi). Stable codes for the admin UI.
 */
export function saudiVatGateProblems(
  profile: Record<string, unknown> | null | undefined,
  marketId: unknown,
): string[] {
  const market = str(marketId).toUpperCase();
  if (market && market !== 'SA') return [];
  const status = str(profile?.vat_registration_status);
  if (!status) return ['vat_registration_status_missing'];
  if (status !== 'registered' && status !== 'not_registered') {
    return ['vat_registration_status_invalid'];
  }
  if (status === 'registered') {
    const number = str(profile?.vat_number) || str(profile?.tax_number);
    if (!number) return ['vat_number_missing'];
    if (!isSaudiVatNumber(number)) return ['vat_number_invalid'];
  }
  return [];
}
