import { Controller, Get, Query, BadRequestException, Optional, UseGuards, Param } from '@nestjs/common';
import { UseInterceptors } from '@nestjs/common';
import { StripInternalReviewFieldsInterceptor } from '../../common/strip-internal-fields';
import { SearchService } from '../search/search.service';
import { NURSING_TYPES, byRelevance, matchedIds } from '../search/catalogue-search';
import { catalogueSortSpec } from '../catalogue-ranking/catalogue-ranking';
import { Public } from '../../common/auth.guard';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { JwtAuthGuard, SelfService } from '../../common/auth.guard';
import { CATALOG_COLLECTIONS } from '../catalogs/catalog-collections';
import { HomeCareSvc } from './home-care.service';
import { CatalogueRegistrationService } from '../markets/catalogue/catalogue-registration.service';
import { applyCatalogueMarketScope, applyStampedMarketFilter, catalogueListGate, resolveCatalogueMarketScope, resolveCatalogueSelectorScope } from '../markets/catalogue/catalogue-market-scope';
import { currentMarketContext } from '../markets/market-context';
import { PublicCache } from '../../common/public-cache.decorator';
import { nearestFirst } from '../provider/services/nearest-first';

const uid = (u: any) => u?.id || u?._id || u?.user_id;

@Controller('home-care')
@UseInterceptors(StripInternalReviewFieldsInterceptor)
@SelfService()
@UseGuards(JwtAuthGuard)
export class PatientHomeCareController {
  constructor(
    @InjectConnection() private conn: Connection,
    private readonly homeSvc: HomeCareSvc,
    @Optional() private readonly searchEngine?: SearchService,
    @Optional() private readonly catalogueRegs?: CatalogueRegistrationService,
  ) {}

  // SEC-6 (DS-03) duplicate-route dedupe: GET home-care/services is served by HomeCareCompatController (registered first; public,
  // medical-review-filtered, offer summary). The copy here was shadowed and is removed.

  // Slots answer only for a nurse of the request market (slotsForProvider market gate): vary the shared
  // cache by market, or a cached Saudi nurse's slots answer an Egypt request for the same URL.
  @PublicCache(20, ['provider-slots'], { varyMarket: true, cacheControl: 'public, s-maxage=20' })
  @Public() @Get('providers/:providerAccountId/slots')
  providerSlots(
    @Param('providerAccountId') providerAccountId: string,
    @Query('date') date: string,
    @Query('duration') duration?: string
  ) {
    const dur = duration ? parseInt(duration, 10) : 30;
    if (!Number.isInteger(dur) || dur < 10 || dur > 120) {
      throw new BadRequestException('duration must be an integer between 10 and 120 minutes');
    }
    return this.homeSvc.slotsForProvider(providerAccountId, date, dur);
  }

  // SEC-6 (DS-03) duplicate-route dedupe: GET home-care/packages is served by HomeCareCompatController (registered first). Removed here.

  // #645: search and filters for nursing services. Nursing is always a home visit and ratings belong
  // to nurses, not services, so the filters are the catalog's own fields: text, category, price.
  // With lat/lng the list is ordered nearest-first by the closest approved nurse offering the
  // service (provider_profiles.nursing_services[].key, the same rule HomeCareSvc.book enforces).
  // Live tracking (#647) is GET /nursing/visits/:id/tracking.
  @Get('services/search')
  async searchServices(
    @Query('q') q?: string,
    @Query('category') category?: string,
    @Query('min_price') minPrice?: string,
    @Query('max_price') maxPrice?: string,
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
    @Query('limit') limit?: string,
    @Query('page') page?: string,
    @Query('sort') sort?: string,
    @Query('market') market?: string,
  ) {
    const filter: Record<string, any> = { is_active: { $ne: false }, kind: { $ne: 'package' } };
    const text = (q || '').trim().slice(0, 100);
    // the search box uses the home search's engine (typo tolerance, ar/en synonyms); its own text match is the fallback
    const matched = text ? await matchedIds(this.searchEngine, text, NURSING_TYPES) : null;
    if (text) {
      if (matched) filter.id = { $in: matched };
      else {
        const re = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filter.$or = [{ name_ar: re }, { name_en: re }];
      }
    }
    if (category) filter.category = String(category);
    const min = parseFloat(minPrice || '');
    const max = parseFloat(maxPrice || '');
    if (Number.isFinite(min) || Number.isFinite(max)) {
      filter.price = {};
      if (Number.isFinite(min)) filter.price.$gte = min;
      if (Number.isFinite(max)) filter.price.$lte = max;
    }
    const gate = await catalogueListGate(this.conn.db as never, market);
    if (gate.state === 'closed') return { data: [], page: 1, limit: 50, total: 0 };
    applyCatalogueMarketScope(filter, gate.state === 'market'
      ? await resolveCatalogueSelectorScope(this.catalogueRegs, 'nursing_service', gate.market_id)
      : await resolveCatalogueMarketScope(this.catalogueRegs, 'nursing_service'));
    const pageNum = Math.max(parseInt(page || '1', 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit || '50', 10) || 50, 1), 200);

    const services: any[] = (await this.conn.db
      .collection(CATALOG_COLLECTIONS.nursing_services)
      .find(filter, { projection: { _id: 0 } })
      .sort(catalogueSortSpec(sort))
      .limit(1000)
      .toArray());

    const latNum = parseFloat(lat || '');
    const lngNum = parseFloat(lng || '');
    // a text search shows the best match first (the engine's relevance); `nearest` below still reorders by distance
    let list: any[] = matched ? byRelevance(services, matched) : services;
    if (Number.isFinite(latNum) && Number.isFinite(lngNum)) {
      // Nearest-first joins stamped provider_profiles: only this market's
      // nurses may rank a service (explicit selector, else request market;
      // no context keeps today's global join).
      const nurseFilter: any = {
        type: { $in: ['home_care', 'nursing', 'nurse'] }, status: 'active', public_eligibility: true,
        medical_review_status: 'approved', 'geo.lat': { $ne: null }, 'geo.lng': { $ne: null },
      };
      const nurseMarket = gate.state === 'market' ? gate.market_id : currentMarketContext()?.market_id;
      if (nurseMarket) applyStampedMarketFilter(nurseFilter, nurseMarket);
      const nurses = await this.conn.db.collection('provider_profiles').find(
        nurseFilter, { projection: { _id: 0, account_id: 1, geo: 1, nursing_services: 1 } }).toArray();
      list = nearestFirst(services, nurses as any[], { lat: latNum, lng: lngNum },
        (svc, p: any) => (p.nursing_services || []).some((n: any) => n?.key === svc.id));
    }
    const skip = (pageNum - 1) * limitNum;
    return { data: list.slice(skip, skip + limitNum), page: pageNum, limit: limitNum, total: list.length };
  }

  // SEC-6 (DS-03) duplicate-route dedupe: POST home-care/bookings is served by HomeCareCompatController (registered first; deprecated
  // shape with Deprecation/Sunset headers). The canonical-alias copy here never answered and is removed
  // so the live contract is the only one. Flipping this route to HomeCareSvc.book (POST /nursing/bookings
  // is already canonical) changes the response shape and is a product decision, gated in the slice README.

  // SEC-6 (DS-03) duplicate-route dedupe: GET home-care/bookings/my is served by HomeCareCompatController (registered first; array
  // shape the clients parse). The merged {data} copy here was shadowed and is removed.
}
