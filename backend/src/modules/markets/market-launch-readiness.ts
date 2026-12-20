import { MarketConfig, MarketInfo, OperatorInfo } from './market-config.types';
import { validateMarketConfig } from './market-config.validate';

/**
 * Why a market may not be flipped to pilot/live yet, as stable codes the admin
 * console shows verbatim. Pure. A live (or internal-test) market reports no
 * blockers: readiness is a pre-launch gate, not a retroactive audit of a
 * market already serving. Nothing here invents a value — a missing legal
 * name, tax registration or confirmed tax scheme stays a named blocker until
 * the owner/lawyer/accountant supplies it, and cash-only payments stay named
 * until a real gateway adapter + account exist (online checkout is
 * fail-closed meanwhile: no gateway is ever borrowed from another market).
 */
export function marketLaunchBlockers(
  market: MarketInfo,
  operator: OperatorInfo | null,
  config: MarketConfig | null,
): string[] {
  if (market.status === 'live' || market.status === 'internal_test') return [];
  const blockers: string[] = [];
  if (!operator) blockers.push('operator_missing');
  else {
    if (!operator.legal_name?.trim()) blockers.push('operator_legal_name_missing');
    if (!operator.tax_registration?.trim()) blockers.push('operator_tax_registration_missing');
  }
  if (!config) {
    blockers.push('config_missing');
    return blockers;
  }
  for (const problem of validateMarketConfig(config)) blockers.push(`config_invalid:${problem}`);
  if (config.tax.scheme.includes('unconfirmed')) blockers.push(`tax_scheme_unconfirmed:${config.tax.scheme}`);
  if (!config.payments) blockers.push('payments_config_missing');
  else if (config.payments.gateways.length === 0) blockers.push('online_payments_not_configured');
  return blockers;
}
