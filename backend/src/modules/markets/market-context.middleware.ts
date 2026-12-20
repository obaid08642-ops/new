import { BadRequestException, Injectable, NestMiddleware } from '@nestjs/common';
import { MarketsService } from './markets.service';
import { runWithMarketContext, MarketContext } from './market-context';
import { SA_CONFIG_V1, SA_MARKET, SA_MARKET_ID } from './sa-market.seed';
import { resolveMarket, trustedIpCountry } from './market-resolution';

export const MARKET_HEADER = 'x-market';
const SERVED: ReadonlySet<string> = new Set(['pilot', 'live', 'internal_test']);

interface Req { headers: Record<string, string | string[] | undefined>; path?: string; originalUrl?: string }

/** Probes and discovery documents need no market (and must not touch the database): /health/*, the API root probe, /.well-known/*. The backend serves no static files. */
const NO_MARKET_PATH = /^\/(?:api\/?(?:v\d+\/?)?$|(?:api\/)?(?:v\d+\/)?health(?:\/|$)|\.well-known(?:\/|$))/;
export function skipsMarketContext(path: string | undefined): boolean {
  return typeof path === 'string' && NO_MARKET_PATH.test(path.split('?')[0]);
}

/**
 * Puts a MarketContext on every request. Precedence (owner 2026-12-10, market-resolution.ts):
 * explicit choice (`X-Market`, must exist and be served, otherwise 400 — never silently the default)
 * > account market (EG-4: AccountMarketGuard supplies it after JwtAuthGuard validates the token;
 *   middleware runs before auth, so it resolves choice/IP/default and the guard re-resolves with the account)
 * > trusted-edge IP country (Cloudflare cf-ipcountry, only under TRUST_CF_IP_COUNTRY=yes)
 * > Egypt default once Egypt is served (Saudi fallback until then, protecting existing Saudi users).
 * If the market tables cannot be read, the SA built-in config is used so a database hiccup never
 * changes Saudi behaviour.
 */
@Injectable()
export class MarketContextMiddleware implements NestMiddleware {
  constructor(private readonly markets: MarketsService) {}

  async use(req: Req, _res: unknown, next: (err?: unknown) => void): Promise<void> {
    if (skipsMarketContext(req.originalUrl ?? req.path)) return next();
    let ctx: MarketContext;
    try {
      ctx = await this.resolve(req);
    } catch (err) {
      if (err instanceof BadRequestException) return next(err);
      ctx = this.fallback();
    }
    runWithMarketContext(ctx, () => next());
  }

  private async resolve(req: Req): Promise<MarketContext> {
    const raw = req.headers[MARKET_HEADER];
    const hint = (Array.isArray(raw) ? raw[0] : raw)?.trim().toUpperCase();
    if (hint !== undefined && hint !== '' && !/^[A-Z]{2}$/.test(hint)) throw new BadRequestException('market_not_available');
    let served: ReadonlySet<string>;
    try { served = await this.markets.servedMarketIds(); } catch (e) {
      if (hint) throw new BadRequestException('market_not_available');
      throw e;
    }
    const resolution = resolveMarket({
      choice: hint || null,
      ipCountry: trustedIpCountry(req.headers),
      served,
      defaultMarket: 'EG',
      fallbackMarket: SA_MARKET_ID,
    });
    if (!resolution) throw new BadRequestException('market_not_available');
    const id = resolution.market_id;
    let market;
    try { market = await this.markets.getMarket(id); } catch (e) {
      if (hint) throw new BadRequestException('market_not_available');
      throw e;
    }
    if (!SERVED.has(market.status)) throw new BadRequestException('market_not_available');
    const resolved = await this.markets.getConfig(id);
    return {
      market_id: market.id, country: market.country, operator_id: market.operator_id,
      currency: resolved.config.currency.code, timezone: resolved.config.timezone,
      config_version: resolved.version,
      source: resolution.source === 'choice' ? 'header' : resolution.source,
      config: resolved.config,
    };
  }

  private fallback(): MarketContext {
    return {
      market_id: SA_MARKET.id, country: SA_MARKET.country, operator_id: SA_MARKET.operator_id,
      currency: SA_CONFIG_V1.currency.code, timezone: SA_CONFIG_V1.timezone, config_version: 1, source: 'default', config: SA_CONFIG_V1,
    };
  }
}
