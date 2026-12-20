import { BadRequestException, Body, Controller, Get, Optional, Patch, Put, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { IsOptional, IsString } from 'class-validator';
import { Connection } from 'mongoose';
import { CurrentUser, Public, SelfService } from '../../common/auth.guard';
import { currentMarketContext } from './market-context';
import { marketClientConfig, MarketClientConfig } from './market-client-config';
import { MarketsService } from './markets.service';
import { SA_MARKET_ID } from './sa-market.seed';

export class MarketChoiceDto {
  /** Served market id to stamp on the account, or null to clear it (back to IP/default). */
  @IsOptional()
  @IsString()
  market_id?: string | null;
}

/**
 * GET /config/market: the market the SERVER resolved for this request (X-Market is only a validated hint), as clients need it: currency, time zone, phone rules,
 * emergency number, address template, "operated by" text, the served markets a country picker may offer, and how the market was resolved.
 * Clients read this instead of holding Saudi constants. Public, like /config - but when a valid token rides along, AccountMarketGuard has already
 * re-resolved with the account market, so a signed-in client sees ITS market here.
 *
 * PUT/PATCH /config/market/choice (EG-4, authenticated self-service): stamps the signed-in
 * account's market (`users.market_id`) when the user picks a country, or clears it
 * with null ("automatic"). Only a SERVED market may be stamped - the same set the
 * picker is offered - so an account can never be pinned to a draft/unserved market.
 * The device-level explicit choice still beats the account on every request
 * (X-Market); this stamp is what follows the user to a new device.
 */
@Controller('config/market')
export class MarketConfigController {
  constructor(
    private readonly markets: MarketsService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  @Get()
  @Public()
  async get(): Promise<MarketClientConfig> {
    const available = await this.availableMarkets();
    const ctx = currentMarketContext();
    if (ctx) return marketClientConfig(ctx, available);
    // No context (the middleware skipped this path): resolve the launch market directly.
    try {
      const market = await this.markets.getMarket(SA_MARKET_ID);
      const resolved = await this.markets.getConfig(SA_MARKET_ID);
      return marketClientConfig({ market_id: market.id, country: market.country, operator_id: market.operator_id, currency: resolved.config.currency.code, timezone: resolved.config.timezone, config_version: resolved.version, source: 'default', config: resolved.config }, available);
    } catch {
      throw new ServiceUnavailableException('market_config_unavailable');
    }
  }

  @Put('choice')
  @Patch('choice') // patient-web BFF forwards PATCH mutations (with idempotency key), not PUT bodies
  @SelfService()
  async choice(@CurrentUser('id') id: string, @Body() body: MarketChoiceDto): Promise<{ market_id: string | null }> {
    if (!id) throw new UnauthorizedException('Missing token');
    const raw = typeof body?.market_id === 'string' ? body.market_id.trim().toUpperCase() : null;
    if (raw !== null && !/^[A-Z]{2}$/.test(raw)) throw new BadRequestException('market_not_available');
    if (raw !== null) {
      const served = await this.markets.servedMarketIds();
      if (!served.has(raw)) throw new BadRequestException('market_not_available');
    }
    if (!this.connection) throw new ServiceUnavailableException('market_config_unavailable');
    // Raw write like the SEC-3b binding read: `users` is the account collection, not a
    // market-scoped collection, so no market stamp hook applies to the row itself.
    const update = raw === null ? { $unset: { market_id: '' } } : { $set: { market_id: raw } };
    await this.connection.collection('users').updateOne({ id }, update);
    return { market_id: raw };
  }

  /** Served markets for the picker, launch first; any read failure offers only the resolved/launch market rather than failing the config read. */
  private async availableMarkets(): Promise<{ market_id: string; country: string }[] | undefined> {
    try {
      const served = await this.markets.servedMarketIds();
      const rows = await this.markets.listMarkets();
      const out = rows.filter((m) => served.has(m.id)).map((m) => ({ market_id: m.id, country: m.country }));
      return out.length ? out : undefined;
    } catch {
      return undefined;
    }
  }
}
