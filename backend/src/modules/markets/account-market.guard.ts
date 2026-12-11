import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { MarketsService } from './markets.service';
import { currentMarketContext, applyMarketContext } from './market-context';
import { MARKET_HEADER } from './market-context.middleware';
import { resolveMarket, trustedIpCountry } from './market-resolution';
import { SA_MARKET_ID } from './sa-market.seed';

/**
 * EG-4: supplies the ACCOUNT market to the EG-1 resolver.
 *
 * Why a guard and not the middleware: Nest middleware runs BEFORE guards, so
 * MarketContextMiddleware cannot know who is calling without re-implementing JWT
 * verification (a second auth surface - refused). This guard is registered in
 * app.module immediately AFTER JwtAuthGuard, so by the time it runs the token has
 * been fully validated by the SEC lane's guard (signature, token_version, revoked
 * session, admin device, step-up untouched) and `req.user` is trustworthy. It never
 * authenticates, never throws and never weakens any guard: every failure leaves the
 * middleware-resolved context exactly as it was.
 *
 * Precedence (owner 2026-12-10): explicit choice (X-Market, already resolved by the
 * middleware - this guard is then a no-op) > account market (`users.market_id`,
 * stamped by PUT /config/market/choice) > trusted-edge IP country > Egypt default
 * (Saudi fallback until Egypt is served). An account with no market falls through to
 * IP/default exactly as EG-1; a Saudi account keeps Saudi behaviour byte-for-byte
 * (same context values, source relabelled 'account' only when it actually decided).
 *
 * Skipped: anonymous/public-without-token requests (no req.user), impersonation /
 * support sessions (the operator must not re-market the target's request), and
 * admin/super_admin/finance/support staff (console market is chosen explicitly or
 * defaults, never silently the staffer's account market - same exemption shape as
 * the SEC-3b write binding).
 */
const STAFF_ROLES = new Set(['admin', 'super_admin', 'finance', 'support_agent']);

interface Req {
  headers: Record<string, string | string[] | undefined>;
  user?: { id?: string; sub?: string; role?: string; impersonator?: unknown } | null;
  impersonator?: unknown;
}

@Injectable()
export class AccountMarketGuard implements CanActivate {
  constructor(
    private readonly markets: MarketsService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    try {
      const req = ctx.switchToHttp().getRequest<Req>();
      await this.applyAccountMarket(req);
    } catch {
      // Fail open to the middleware context: a market lookup must never break auth
      // or change Saudi behaviour on a database hiccup.
    }
    return true;
  }

  private async applyAccountMarket(req: Req): Promise<void> {
    const user = req?.user;
    const subjectId = user?.id || user?.sub;
    if (!subjectId) return; // anonymous: middleware choice/IP/default stands
    if (req.impersonator || user?.impersonator) return;
    if (user?.role && STAFF_ROLES.has(String(user.role))) return;

    const choiceRaw = req.headers?.[MARKET_HEADER];
    const choice = (Array.isArray(choiceRaw) ? choiceRaw[0] : choiceRaw)?.trim();
    if (choice) return; // explicit choice beats account - middleware already resolved it (or 400ed)

    const current = currentMarketContext();
    if (!current) return; // no-market path (health/discovery): nothing to re-resolve

    const row = (await this.connection
      .collection('users')
      .findOne({ id: subjectId }, { projection: { market_id: 1 } })) as { market_id?: unknown } | null;
    const account = typeof row?.market_id === 'string' ? row.market_id : null;
    if (!account) return; // no account market: IP/Egypt default exactly as EG-1

    const served = await this.markets.servedMarketIds();
    const resolution = resolveMarket({
      choice: null,
      account,
      ipCountry: trustedIpCountry(req.headers),
      served,
      defaultMarket: 'EG',
      fallbackMarket: SA_MARKET_ID,
    });
    if (!resolution) return;
    if (resolution.market_id === current.market_id) {
      // Same market the middleware picked (e.g. Saudi account, Saudi default):
      // keep the existing context object untouched - SA behaviour byte-identical.
      return;
    }
    const market = await this.markets.getMarket(resolution.market_id);
    const resolved = await this.markets.getConfig(resolution.market_id);
    applyMarketContext({
      market_id: market.id,
      country: market.country,
      operator_id: market.operator_id,
      currency: resolved.config.currency.code,
      timezone: resolved.config.timezone,
      config_version: resolved.version,
      source: resolution.source,
      config: resolved.config,
    });
  }
}
