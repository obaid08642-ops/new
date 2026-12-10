import { currentMarketContext } from '../modules/markets/market-context';

/**
 * Per-market tax gate (Egypt launch). A market whose tax scheme is still marked
 * `*-unconfirmed` (Egypt: health-service exemption vs commission treatment not yet
 * counsel-confirmed) must never inherit the Saudi finance_config VAT rate.
 * Returns: undefined = use the legacy finance_config path (SA / no context, unchanged);
 * null = show no VAT line for this market; number = the market config's confirmed rate.
 */
export function marketVatRateOverride(): number | null | undefined {
  const ctx = currentMarketContext();
  if (!ctx || ctx.market_id === 'SA') return undefined;
  const scheme = ctx.config?.tax?.scheme ?? '';
  if (!scheme || scheme.endsWith('-unconfirmed')) return null;
  const pct = Number(ctx.config.tax.vat_percent);
  return Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct / 100 : null;
}

/** Quote currency from the resolved market; Saudi default only when there is no market context. */
export function marketCurrency(fallback: string): string {
  return currentMarketContext()?.currency ?? fallback;
}
