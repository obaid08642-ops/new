import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { Permission, RequirePermissions } from '../../common/permissions';
import { MarketConfig, MarketInfo } from './market-config.types';
import { MarketsService } from './markets.service';

/** One market as the admin console shows it: the market row plus the config version in force (null until a first version exists). */
export interface AdminMarketView extends MarketInfo {
  config_version: number | null;
  config: MarketConfig | null;
}

/**
 * M-06a — the admin READ surface for markets (audit E-2/F-9). Until now the only HTTP surface for
 * market config was the public GET /config/market, which answers the CALLER's resolved market; an
 * admin could not even see the other markets — including drafts the client-hint path refuses to
 * serve. These two reads close that: every market in the store, each with the config in force.
 * Read-only by design: publishing stays on MarketsService.publishConfig (seed/ops-driven) until
 * the lead's config-editing decision lands, so there is deliberately no write route here, and no
 * status transition either (activation is the launch act, gated on the M-01 backfill + chain order).
 */
@Controller('admin/markets')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
export class AdminMarketsController {
  constructor(private readonly markets: MarketsService) {}

  @Get()
  @RequirePermissions(Permission.MARKETS_READ)
  async list(): Promise<{ data: AdminMarketView[] }> {
    const infos = await this.markets.listMarkets();
    return { data: await Promise.all(infos.map((info) => this.view(info))) };
  }

  @Get(':id')
  @RequirePermissions(Permission.MARKETS_READ)
  async detail(@Param('id') id: string): Promise<AdminMarketView> {
    // getMarket throws NotFoundException('market_not_found') for an unknown id — that IS the 404.
    const info = await this.markets.getMarket(id.trim().toUpperCase());
    return this.view(info);
  }

  private async view(info: MarketInfo): Promise<AdminMarketView> {
    try {
      const resolved = await this.markets.getConfig(info.id);
      return { ...info, config_version: resolved.version, config: resolved.config };
    } catch (err) {
      // A market row can exist before its first config version (a draft being prepared):
      // the market is still shown, with no config in force yet. Anything else is a real failure.
      if (err instanceof NotFoundException) return { ...info, config_version: null, config: null };
      throw err;
    }
  }
}
