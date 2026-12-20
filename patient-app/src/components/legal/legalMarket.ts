/**
 * A-48 (patient-app half): a legal text may only be shown for the market the
 * patient explicitly chose. The backend stamps every policy answer with
 * `market_id` (legacy launch-market rows are stamped SA); with an explicit
 * choice, an answer stamped for another market — or unstamped — is refused
 * instead of shown, so Saudi terms can never answer an Egypt choice while
 * Egypt's own texts are still draft. With no explicit choice the server
 * resolves account/IP itself and its answer stands, as everywhere in EG-4.
 */
export interface MarketStamped {
  market_id?: string | null;
}

export function policyAnswersChoice(policy: MarketStamped | null | undefined, choice: string | null | undefined): boolean {
  if (!choice) return true;
  const stamp = typeof policy?.market_id === 'string' ? policy.market_id.trim().toUpperCase() : '';
  return stamp !== '' && stamp === choice.trim().toUpperCase();
}
