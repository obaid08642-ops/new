import { Controller, Get, Param, NotFoundException, UseGuards } from '@nestjs/common';
import { UseInterceptors } from '@nestjs/common';
import { StripInternalReviewFieldsInterceptor } from '../../common/strip-internal-fields';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { JwtAuthGuard, Public } from '../../common/auth.guard';
import { applyStampedMarketFilter } from '../markets/catalogue/catalogue-market-scope';
import { currentMarketContext } from '../markets/market-context';

/** Q-22 (decision 17): the public nurse page is anonymous and carries only the
 * explicit allow-list — never national ID, phone, email or address (N7 rule).
 * Name/licence variants are all included because the `nurses` collection has no
 * writer in this repo (external seed): dropping an alias must never drop the name. */
const PUBLIC_NURSE_FIELDS = [
  'id', 'name', 'name_ar', 'name_en', 'full_name', 'display_name',
  'photo', 'photo_url', 'avatar', 'avatar_url',
  'specialties', 'specialty', 'languages', 'rating', 'rating_avg', 'reviews_count',
  'verified', 'scfhs_licence', 'scfhs_license', 'scfhs_license_number', 'license_number',
] as const;

@Controller('nursing')
@UseInterceptors(StripInternalReviewFieldsInterceptor)
@UseGuards(JwtAuthGuard)
export class PatientNurseProfileController {
  constructor(@InjectConnection() private conn: Connection) {}
  @Public()
  @Get('nurses/:id')
  async one(@Param('id') id: string) {
    // Classification: `nurses` is a writer-less external seed, absent from
    // MARKET_BACKFILL_COLLECTIONS, and its licence aliases are SCFHS (Saudi)
    // fields — unstamped rows are launch-market legacy, never another
    // market's nurses (Egypt registration writes provider_profiles, scoped
    // with the home-care provider reads). Stamped rules therefore apply:
    // non-launch matches its stamp exactly, launch SA keeps unstamped
    // legacy so correct-market nurses never vanish, another market's
    // stamped nurse is not-found. No context keeps today's global read.
    const filter: any = { $or: [{ id }, { _id: id as any }] };
    const marketId = currentMarketContext()?.market_id;
    if (marketId) applyStampedMarketFilter(filter, marketId);
    const doc = await this.conn.db.collection('nurses').findOne(filter as any);
    if (!doc) throw new NotFoundException('nurse_not_found');
    const out: any = {};
    for (const k of PUBLIC_NURSE_FIELDS) {
      if ((doc as any)[k] !== undefined) out[k] = (doc as any)[k];
    }
    return { data: out };
  }
}
