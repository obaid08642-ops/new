import { AsyncLocalStorage } from 'node:async_hooks';
import { MarketConfig } from './market-config.types';

/** Resolved by the SERVER for every request (blueprint section 2). Never built from client input without validation. */
export interface MarketContext {
  market_id: string;
  country: string;
  operator_id: string;
  currency: string;
  timezone: string;
  config_version: number;
  /** How it was resolved (market-resolution.ts precedence: choice > account > ip > default; 'header' is the legacy explicit-hint label). */
  source: 'default' | 'header' | 'choice' | 'account' | 'ip' | 'event';
  config: MarketConfig;
}

const storage = new AsyncLocalStorage<MarketContext>();

export function runWithMarketContext<T>(ctx: MarketContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

/**
 * EG-4: replace the context for the REST of this request. Middleware resolves before
 * auth runs, so it cannot see the account market; AccountMarketGuard (registered
 * immediately after JwtAuthGuard, i.e. after the token is fully validated) re-resolves
 * with the account candidate and applies the result here so every downstream guard,
 * interceptor and handler sees one consistent market. Guard-only: handlers must never
 * re-market a request mid-flight.
 *
 * In-place on purpose: AsyncLocalStorage.enterWith inside an async guard does NOT
 * survive the await back into Nest's dispatch chain (the continuation was created
 * before the guard ran), so a swapped store would silently revert for the handler.
 * The middleware creates a fresh context object per request, so assigning onto it
 * is request-local and every holder of the store sees the account market.
 */
export function applyMarketContext(ctx: MarketContext): void {
  const current = storage.getStore();
  if (current) Object.assign(current, ctx);
  else storage.enterWith(ctx);
}

export function currentMarketContext(): MarketContext | undefined {
  return storage.getStore();
}

/** Run `fn` with NO market context (the legacy path), even inside a request that resolved one — for decisions that belong to a Saudi booking paid from another market's request (EG-10). */
export function runWithoutMarketContext<T>(fn: () => T): T {
  return storage.exit(fn);
}

/** For code that must not run without a market (money, orders, catalogue): throws instead of guessing. */
export function requireMarketContext(): MarketContext {
  const ctx = storage.getStore();
  if (!ctx) throw new Error('market_context_missing');
  return ctx;
}
