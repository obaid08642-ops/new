import { Controller, Get, Post, Body, Param, Query, UseGuards } from '@nestjs/common';
import { LocationService } from './location.service';
import { ResolveLocationDto } from './location.dto';
import { Public } from '../../common/auth.guard';
import { PublicCache } from '../../common/public-cache.decorator';
import { LOCATION_LAYER_PROVENANCE } from './derivation/location-attribution';

@Controller('locations')
export class LocationController {
  constructor(private readonly locationService: LocationService) {}

  @PublicCache(3600, ['locations'], { varyMarket: true })
  @Public()
  @Get('regions')
  async getRegions(@Query('market') market?: string) {
    return this.locationService.getRegions(market);
  }

  @PublicCache(3600, ['locations'], { varyMarket: true })
  @Public()
  @Get('cities')
  async getCities(@Query('market') market?: string) {
    return this.locationService.getCities(market);
  }

  @PublicCache(3600, ['locations'], { varyMarket: true })
  @Public()
  @Get('districts')
  async getDistricts(@Query('city') cityCode?: string, @Query('market') market?: string) {
    return this.locationService.getDistricts(cityCode, market);
  }

  @Public()
  @Post('resolve')
  async resolve(@Body() body: ResolveLocationDto) {
    return this.locationService.resolveFromText(body.text, body.market);
  }

  // EG-6 licence duty: attribution for every derived layer (GeoNames
  // CC BY 4.0, OpenStreetMap ODbL) served from the same constants the
  // backend stamps on the rows, so pickers render identical text.
  @PublicCache(3600, ['locations'])
  @Public()
  @Get('attribution')
  async getAttribution() {
    return { layers: LOCATION_LAYER_PROVENANCE };
  }

  @Public()
  @Get(':code')
  async getByCode(@Param('code') code: string, @Query('market') market?: string) {
    return this.locationService.findByCode(code, market);
  }
}
