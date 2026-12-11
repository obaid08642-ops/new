import { currentMarketContext, MarketContext } from './market-context';
import { stampMarketFields } from './market-scope';

/**
 * EG-8: the market stamped on an account at CREATION (patient signup, guest
 * creation, social first sign-in, provider registration/onboarding).
 *
 * The stamp is the request's already-resolved MarketContext — i.e. the EG-1
 * resolution (explicit choice > account > trusted IP > Egypt default, Saudi
 * fallback until Egypt is served) as applied by MarketContextMiddleware, and
 * for an authenticated conversion the EG-4 AccountMarketGuard re-resolution.
 * Creation paths never re-derive a market from client input: the only client
 * influence is the validated X-Market choice the middleware already honoured
 * (an unserved/malformed choice 400s before any handler runs).
 *
 * Served-only, following the EG-4 precedent (the picker stamps served markets
 * only): a DRAFT market can never be stamped, because it can never be the
 * resolved context — resolveMarket only returns a served market or the Saudi
 * fallback, and the middleware refuses an unserved choice. So while Egypt is
 * draft, an Egyptian signup resolves (and stamps) the Saudi fallback, never
 * draft EG; once Egypt is served, choice/IP/Egypt-default resolutions stamp
 * EG. The fallback/default stamp is deliberately sticky — it is the market
 * the account was created under — and the EG-4 picker
 * (PUT /config/market/choice) remains the way an account re-stamps itself
 * when its owner moves or Egypt launches.
 *
 * No context (jobs, seeds, tests, context-less writers) -> no stamp: legacy
 * and context-less accounts stay `undefined` and fall through to IP/default
 * exactly as EG-4 left them. No default is ever invented here.
 *
 * `users` and `provider_accounts` are market-scoped collections, so the
 * connection-wide stampOnly plugin (market-scope.ts) would fill these fields
 * on a Mongoose save anyway; creation paths spread this explicitly so the
 * account stamp is a stated contract (and unit-testable without the plugin),
 * and raw `collection().insertOne` writers — which bypass Mongoose hooks —
 * use it to close the bypass. An explicit market already on the document
 * always wins (stampMarketFields only fills absent fields), which is what
 * preserves a guest's stamp through conversion.
 */
export function creationMarketStamp(
  ctx: MarketContext | undefined = currentMarketContext(),
): { market_id?: string; operator_id?: string } {
  return stampMarketFields({}, ctx);
}

/**
 * Fill-if-absent variant for paths that complete an existing row (guest
 * conversion, provider onboarding mirror/resubmit): an existing stamp is
 * preserved verbatim even when the completing request resolved a different
 * market; only a row born before stamping (or via a raw writer) acquires the
 * current resolution. Returns the fields to set (possibly empty).
 */
export function preservedOrCreationStamp(
  existing: { market_id?: unknown; operator_id?: unknown } | null | undefined,
  ctx: MarketContext | undefined = currentMarketContext(),
): { market_id?: string; operator_id?: string } {
  return stampMarketFields(
    {
      market_id: typeof existing?.market_id === 'string' && existing.market_id ? existing.market_id : undefined,
      operator_id: typeof existing?.operator_id === 'string' && existing.operator_id ? existing.operator_id : undefined,
    },
    ctx,
  );
}
