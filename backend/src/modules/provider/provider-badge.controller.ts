import { Controller, Get, Param, NotFoundException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { Public } from '../../common/auth.guard';
import { applyStampedMarketFilter, CATALOGUE_LAUNCH_MARKET } from '../markets/catalogue/catalogue-market-scope';
import { currentMarketContext } from '../markets/market-context';
import { seoMarketSurface } from '../seo-search/seo-market-surface';

/**
 * Provider embed badge (organic backlink engine).
 * Public endpoint returning a copy-paste dofollow anchor snippet pointing
 * at the provider's canonical page. Only a provider that is active, approved
 * by medical review AND published (public_eligibility) gets a badge; any other
 * provider returns 404 (never advertise unverified or unpublished providers).
 *
 * Market scope: `provider_profiles` is market-stamped, so the read follows
 * the stamped rules of the other public provider reads — a non-launch
 * request market matches its stamp exactly (a Saudi provider's badge is
 * not-found on the Egypt surface), the launch market keeps stamped +
 * unstamped legacy rows so correct-market badges never vanish, and another
 * market's stamped provider is excluded there. No request context keeps
 * today's global read. The snippet's origin is the PROVIDER's market
 * surface (Egypt: eg.nabd.plus), never the launch origin for another
 * market's provider; a stamp with no described surface fails closed
 * (no badge) rather than advertising on the Saudi origin. The launch
 * snippet stays byte-identical to today (www host included).
 */
@Controller('providers')
export class ProviderBadgeController {
  constructor(@InjectConnection() private readonly conn: Connection) {}

  @Public()
  @Get(':id/badge')
  async badge(@Param('id') id: string) {
    const filter: Record<string, any> = {
      $or: [{ id }, { account_id: id }, { slug: id }],
    };
    const marketId = currentMarketContext()?.market_id;
    if (marketId) applyStampedMarketFilter(filter, marketId);
    const p: any = await this.conn.collection('provider_profiles').findOne(filter as any);
    const verified = p?.status === 'active' && p?.medical_review_status === 'approved' && p?.public_eligibility === true;
    if (!verified) throw new NotFoundException('badge_not_available');
    const providerMarket = typeof p.market_id === 'string' && p.market_id ? p.market_id : CATALOGUE_LAUNCH_MARKET;
    const surface = seoMarketSurface(providerMarket);
    if (!surface) throw new NotFoundException('badge_not_available');
    // Launch snippet unchanged byte-for-byte (www host); other markets use
    // their described surface origin.
    const origin = providerMarket === CATALOGUE_LAUNCH_MARKET ? 'https://www.nabd.plus' : surface.origin;
    const slug = p.slug || p.id;
    const url = `${origin}/ar/doctor/${encodeURIComponent(slug)}`;
    const name = p.display_name_ar || p.name_ar || p.name_en || 'مقدم خدمة معتمد';
    const html =
      `<a href="${url}" rel="dofollow" title="${name} — نبض بلس">` +
      `<img src="${origin}/badge-verified.svg" alt="مزود معتمد على نبض بلس" width="180" height="60" />` +
      `</a>`;
    return {
      provider_id: p.id,
      canonical_url: url,
      badge_text_ar: `مزود معتمد على نبض بلس — ${name}`,
      badge_text_en: `Verified provider on Nabd Plus — ${p.display_name_en || p.name_en || name}`,
      embed_html: html,
    };
  }
}
