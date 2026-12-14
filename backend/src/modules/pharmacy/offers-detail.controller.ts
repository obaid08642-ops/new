import { Controller, Get, Param, NotFoundException, UseGuards } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { CurrentUser } from '../../common/auth.guard';
import { applyStampedMarketFilter } from '../markets/catalogue/catalogue-market-scope';
import { currentMarketContext } from '../markets/market-context';

const byStringOrObjectId = (id: string) => {
  const or: any[] = [{ id }, { _id: id }];
  if (/^[0-9a-fA-F]{24}$/.test(String(id))) or.push({ _id: new (require('mongoose').Types.ObjectId)(id) });
  return { $or: or };
};

@Controller('offers')
export class OffersDetailController {
  constructor(@InjectConnection() private conn: Connection) {}

  @Get(':id')
  async getOffer(@Param('id') id: string, @CurrentUser() user: any) {
    // promotioncampaigns + provider_profiles are market-stamped: a stamped
    // offer/provider from another market must not answer on this surface
    // (launch SA keeps unstamped legacy; no context keeps the global read).
    const marketId = currentMarketContext()?.market_id;
    const offerFilter: any = byStringOrObjectId(id);
    if (marketId) applyStampedMarketFilter(offerFilter, marketId);
    const offer: any = await this.conn.collection('promotioncampaigns').findOne(offerFilter);
    if (!offer) throw new NotFoundException('العرض غير موجود');
    const provider = offer.provider_id
      ? await this.conn.collection('provider_profiles').findOne((() => {
          const providerFilter: any = {
            $or: [{ id: offer.provider_id }, { user_id: offer.provider_id }, { account_id: offer.provider_id }],
          };
          if (marketId) applyStampedMarketFilter(providerFilter, marketId);
          return providerFilter;
        })())
      : null;
    return {
      id: offer.id || String(offer._id),
      title_ar: offer.title_ar, title_en: offer.title_en,
      original_price: offer.original_price, discounted_price: offer.discounted_price,
      image: offer.image_url, start_date: offer.start_date, end_date: offer.end_date,
      status: offer.status, target: offer.target_parameters || {},
      provider: provider ? { id: provider.id || String(provider._id), name: provider.name, specialty: provider.specialty, city: provider.city } : null,
    };
  }
}
