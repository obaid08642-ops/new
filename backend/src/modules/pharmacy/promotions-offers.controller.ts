import { Controller, Get, Param, NotFoundException, UseGuards } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import {  } from '../../common/auth.guard';
import { applyStampedMarketFilter } from '../markets/catalogue/catalogue-market-scope';
import { currentMarketContext } from '../markets/market-context';

const byStringOrObjectId = (id: string) => {
  const or: any[] = [{ id }, { _id: id }];
  if (/^[0-9a-fA-F]{24}$/.test(String(id))) or.push({ _id: new (require('mongoose').Types.ObjectId)(id) });
  return { $or: or };
};

@Controller('promotions/offers')
export class PromotionsOffersController {
  constructor(@InjectConnection() private conn: Connection) {}

  @Get(':id/providers')
  async offerProviders(@Param('id') id: string) {
    // Same stamped scope as GET /offers/:id: another market's offer is
    // not-found here, and its provider join never lists cross-market rows.
    const marketId = currentMarketContext()?.market_id;
    const offerFilter: any = byStringOrObjectId(id);
    if (marketId) applyStampedMarketFilter(offerFilter, marketId);
    const offer: any = await this.conn.collection('promotioncampaigns').findOne(offerFilter);
    if (!offer) throw new NotFoundException('العرض غير موجود');
    const ids: string[] = [offer.provider_id, ...(offer.provider_ids || [])].filter(Boolean).map(String);
    if (!ids.length) return [];
    const providerFilter: any = { $or: [{ id: { $in: ids } }, { user_id: { $in: ids } }, { account_id: { $in: ids } }] };
    if (marketId) applyStampedMarketFilter(providerFilter, marketId);
    const rows = await this.conn.collection('provider_profiles')
      .find(providerFilter)
      .limit(50).toArray();
    return rows.map((r: any) => ({
      id: r.id || String(r._id), name: r.name || r.facility_name || '',
      specialty: r.specialty, city: r.city,
      rating_avg: r.rating_avg ?? 0, rating_count: r.rating_count ?? 0,
    }));
  }
}
