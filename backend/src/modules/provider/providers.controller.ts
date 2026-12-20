import { Body, Controller, Get, GoneException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ProvidersService } from './providers.service';
import { CurrentUser, JwtAuthGuard, Public, Roles } from '../../common/auth.guard';
import { ProviderType, ProviderStatus, UserRole } from '../../common/enums';
import { AdminCreateDto } from './providers.dto';

import { Permission, RequirePermissions } from '../../common/permissions';
import { StepUp } from '../../common/step-up.guard';
@Controller('providers')
@Roles(UserRole.ADMIN)
@UseGuards(JwtAuthGuard)
export class ProvidersController {
  constructor(private svc: ProvidersService) {}

  /** Public listing for patient app */
  @Public()
  @Get()
  list(
    @Query('type') type: ProviderType,
    @Query('city') city: string,
    @Query('insurance_company') company?: string,
    @Query('insurance_network') network?: string,
    @Query('insurance_class') klass?: string,
  ) {
    return this.svc.listPublic(type, city, company, network, klass);
  }

  /** Public map data — ACTIVE providers with real coordinates + distance from caller. */
  @Public()
  @Get('map')
  map(@Query('type') type?: string, @Query('lat') lat?: string, @Query('lng') lng?: string, @Query('radius_km') radius?: string) {
    return this.svc.mapProviders(type, lat ? parseFloat(lat) : undefined, lng ? parseFloat(lng) : undefined, radius ? parseFloat(radius) : undefined);
  }

  @Public()
  @Get(':id')
  one(@Param('id') id: string, @CurrentUser() user: any) {
    return this.svc.getPublicById(id, user?.id);
  }

  /** My own provider profile */
  @Get('me/profile')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.HOSPITAL, UserRole.LAB, UserRole.RADIOLOGY, UserRole.HOME_CARE)
  mine(@CurrentUser() user: any) {
    return this.svc.myProfile(user);
  }


  // NOTE: provider profile edit-review ("delta") flows through ONE canonical path:
  //   POST /provider/settings/delta  ->  admin GET/POST /providers/provider-deltas[*]
  // The legacy /providers/me/delta + /providers/admin/deltas/* endpoints were removed:
  // their approve path marked deltas APPROVED without ever applying the changes.
  // ============ Admin ============

  @RequirePermissions(Permission.FACILITY_CREATE)
  @Post('admin/create')
  @Roles(UserRole.ADMIN)
  adminCreate(@Body() body: AdminCreateDto, @CurrentUser() admin: any) {
    return this.svc.adminCreate(body, admin);
  }

  @RequirePermissions(Permission.FACILITY_READ)
  @Get('admin/all')
  @Roles(UserRole.ADMIN)
  adminAll(@Query('type') type: ProviderType, @Query('status') status: ProviderStatus, @Query('search') search: string) {
    return this.svc.listAll(type, status, search);
  }

  @RequirePermissions(Permission.FACILITY_READ)
  @Get('admin/pending')
  @Roles(UserRole.ADMIN)
  pending() {
    return this.svc.listPending();
  }

  // Row 1 of PROVIDER_ADMIN_MERGE_MAP (approved by the owner 2026-11-10): the second reject / suspend path is retired. Every client (admin, provider app, patient apps,
  // tools/live, docs) was searched and none calls it; the admin screens use /admin/providers/:id/reject and /admin/providers/:id/suspend. It answers 410 for one release,
  // then the two routes and ProvidersService.reject/suspend are removed.
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/reject')
  @Roles(UserRole.ADMIN)
  reject(@Param('id') _id: string): never {
    throw new GoneException({ error: 'moved', message: 'POST /admin/providers/:id/reject replaces this route' });
  }

  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/suspend')
  @Roles(UserRole.ADMIN)
  suspend(@Param('id') _id: string): never {
    throw new GoneException({ error: 'moved', message: 'POST /admin/providers/:id/suspend replaces this route' });
  }
}

/**
 * F17: demo seeders live ONLY in explicit test mode. Registered solely when
 * NODE_ENV==='test' && ALLOW_TEST_SEED==='true' (404 elsewhere).
 */
@Controller('providers')
@Roles(UserRole.ADMIN)
@UseGuards(JwtAuthGuard)
export class ProvidersSeedController {
  constructor(private svc: ProvidersService) {}

  /** Admin: seed sample lab/radiology/home_care/hospital providers (idempotent — skips existing). */
  @Post('admin/seed-demo')
  @Roles(UserRole.ADMIN)
  // S4-6: this route fabricates ACTIVE, licence-verified providers. A bare ADMIN role
  // check is not enough — require the platform-settings permission AND a fresh step-up,
  // on top of the F17 test-mode-only registration above. Under owner decision 29 the
  // built-in ADMIN role grants [], so in practice this means super_admin/owner or a
  // custom role holding settings.edit.
  @RequirePermissions(Permission.SETTINGS_EDIT)
  @StepUp()
  seedDemo() {
    return this.svc.seedDemoProviders();
  }
}
