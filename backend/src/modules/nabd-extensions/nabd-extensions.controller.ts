import { PROVIDER_ROLES } from '../../common/enums';
import { Body, Controller, Get, GoneException, Param, Patch, Post, Put, Query, UseGuards, BadRequestException, UseInterceptors } from '@nestjs/common';
import { NabdExtensionsService } from './nabd-extensions.service';
import { PharmacyOfferService } from '../pharmacy/services/pharmacy-offer.service';
import { JwtAuthGuard, CurrentUser, Public, Roles, SelfService } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { RedisCacheInterceptor } from '../../common/redis-cache.interceptor';
import { RespondToBroadcastDto, UpdateFlagDto, EnrollProgramDto, CompleteSessionDto, MatchPharmacyDto, MatchNurseDto, VerifyNurseAttendanceDto, VerifyBarcodeDto, VerifyLabResultsDto, EnrollCorporateDto, CreateAdBidDto} from './nabd-extensions.dto';

import { Permission, RequirePermissions } from '../../common/permissions';
@Controller()
@UseGuards(JwtAuthGuard)
export class NabdExtensionsController {
  constructor(
    private readonly svc: NabdExtensionsService,
    private readonly offers: PharmacyOfferService,
  ) {}

  // ==========================================
  // MODULE 1: EVENT BUS, OPERATIONS & CORE
  // ==========================================

  @SelfService()
  @Patch('notifications/:id/read')
  async markNotificationRead(@Param('id') id: string, @CurrentUser() user: any) {
    // Platform-tail F-5: this route used to ONLY write a UniversalActivity
    // log — the notification was never marked read, so the unread state the
    // caller asked to change never changed. The service now performs the
    // real mark (and keeps the activity log as the audit trail).
    return this.svc.markNotificationRead(user, id);
  }

  // B5-H5-adjacent (BACKEND-2 referral duplicate): POST /referral/code and /referral/claim
  // used to live here — an unguarded duplicate of the canonical referral programme
  // (modules/referral: loyalty points, first-completed-booking trigger, one-person rule)
  // that instantly credited 50 SAR wallet cash to BOTH parties at claim time. The routes
  // and their service methods are removed; clients use /referrals/my + /referrals/apply.

  @Public()
  @Get('config/flags')
  async getFlags() {
    return this.svc.getFlags();
  }

  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.SETTINGS_EDIT)
  @Put('admin/config/flags')
  @Roles(UserRole.ADMIN)
  async updateFlag(@CurrentUser() admin: any, @Body() body: UpdateFlagDto) {
    if (!body.flagName) throw new BadRequestException('flagName is required');
    return this.svc.updateFlag(body.flagName, body.isEnabled, admin.id);
  }

  // ==========================================
  // MODULE 2: MEDICAL, PATHWAYS & DIAGNOSTICS
  // ==========================================

  @Get('patients/timeline')
  async getTimeline(@CurrentUser() user: any) {
    return this.svc.getTimeline(user.id);
  }

  @Get('patients/passport')
  async getPassport(@CurrentUser() user: any) {
    return this.svc.getHealthPassport(user.id);
  }

  @SelfService()
  @Post('medical/programs/enroll')
  async enrollProgram(@CurrentUser() user: any, @Body() body: EnrollProgramDto) {
    if (!body.programType) throw new BadRequestException('programType is required');
    return this.svc.enrollProgram(user.id, body.programType);
  }

  @Get('medical/programs/active')
  async getActivePrograms(@CurrentUser() user: any) {
    return this.svc.getActivePrograms(user.id);
  }

  @SelfService()
  @Post('medical/programs/complete-session')
  async completeSession(@CurrentUser() user: any, @Body() body: CompleteSessionDto) {
    if (!body.programType || !body.sessionId) throw new BadRequestException('programType and sessionId are required');
    return this.svc.completeProgramSession(user.id, body.programType, body.sessionId);
  }

  // ==========================================
  // MODULE 3: PROVIDER PERFORMANCE & MATCHING
  // ==========================================

  @SelfService()
  @Post('provider/match/pharmacy')
  async matchPharmacy(@Body() body: MatchPharmacyDto) {
    return this.svc.matchPharmacy(body.lat, body.lng, body.requiredMedName || '');
  }

  @SelfService()
  @Post('provider/match/nurse')
  async matchNurse(@Body() body: MatchNurseDto) {
    return this.svc.matchNurse(body.lat, body.lng);
  }

  @Get('provider/rankings')
  @UseInterceptors(RedisCacheInterceptor)
  async getProviderRankings(@Query('lat') lat: string, @Query('lng') lng: string, @Query('type') type: string) {
    return this.svc.rankProviders(parseFloat(lat), parseFloat(lng), type || 'pharmacy');
  }

  @RequirePermissions(Permission.SECURITY_MANAGE)
  @Get('provider/fraud-alerts')
  @Roles(UserRole.ADMIN)
  async getFraudAlerts() {
    return this.svc.detectFraud();
  }

  // ==========================================
  // MODULE 4: NURSE, PHARMACY & LAB WORKFLOWS
  // ==========================================

  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('nursing/attendance/verify')
  async verifyNurseAttendance(@CurrentUser() nurse: any, @Body() body: VerifyNurseAttendanceDto) {
    return this.svc.verifyNurseAttendance(nurse.id, body.visitId, body.lat, body.lng);
  }

  @Get('nursing/visit/checklist')
  async getNursingChecklist(@Query('visitId') visitId: string) {
    return this.svc.getNursingChecklist(visitId);
  }

  @Roles(UserRole.PHARMACY, UserRole.ADMIN)
  @Post('pharmacy/broadcast/respond')
  async respondToBroadcast(@CurrentUser() provider: any, @Body() body: RespondToBroadcastDto) {
    // F04: no more fake log-and-success. Delegate to the canonical offer
    // service, which verifies the caller is an approved pharmacy AND a
    // notified target of this broadcast before persisting a real offer draft.
    const orderId = String(body?.order_id || body?.orderId || body?.broadcast_order_id || '');
    if (!orderId) throw new BadRequestException('order_id_required');
    await this.svc.logActivity('pharmacy.broadcast.response', undefined, provider.id, { order_id: orderId });
    return this.offers.upsertDraft(provider, orderId, {
      items: Array.isArray(body?.items) ? body.items : [],
      provider_note: body?.provider_note,
      eta_minutes: body?.eta_minutes,
    });
  }

  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('pharmacy/inventory/expiry')
  async getExpiringInventory(@CurrentUser() provider: any) {
    return this.svc.getExpiringInventory(provider.id);
  }

  @Roles(UserRole.LAB, UserRole.HOSPITAL, UserRole.ADMIN)
  @Post('labs/samples/barcode-verify')
  async verifyBarcode(@CurrentUser() staff: any, @Body() body: VerifyBarcodeDto) {
    // F05: no more fake log-and-success. Real bind with booking ownership:
    // the sample's lab booking must be served by the caller's lab account
    // (admins bypass), and the physical barcode must be unique across samples.
    const sampleId = String(body?.sampleId || '').trim();
    const barcodeId = String(body?.barcodeId || '').trim();
    if (!sampleId || !barcodeId) throw new BadRequestException('sampleId_and_barcodeId_required');
    const bound = await this.svc.bindSampleBarcode(staff, sampleId, barcodeId);
    await this.svc.logActivity('lab.sample.barcode_bound', undefined, staff.id, { sampleId, barcodeId });
    return { success: true, sample_id: bound.id, barcode: bound.barcode, stage: bound.stage };
  }

  @Roles(UserRole.LAB, UserRole.HOSPITAL, UserRole.ADMIN)
  @Post('labs/results/verify')
  async verifyLabResults(@Body() body: VerifyLabResultsDto) {
    return this.svc.verifyLabResultRanges(body.sampleId, body.actualValue);
  }

  // ==========================================
  // MODULE 5: ANALYTICS, ADS & CORPORATES
  // ==========================================

  @RequirePermissions(Permission.ANALYTICS_READ)
  @Get('admin/analytics/heatmaps')
  @Roles(UserRole.ADMIN)
  async getHeatmaps() {
    return this.svc.getHeatmaps();
  }

  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.COUPONS_MANAGE)
  @Post('admin/ads/bid')
  async placeAdBid(@CurrentUser() provider: any, @Body() body: CreateAdBidDto) {
    // B5-H3: this was a fake-success stub — it logged 'ads.bid_placed' and returned success
    // while persisting nothing (the injected AdPlacementRepository is used by no method, and
    // nothing anywhere reads ad_placements: there is no ads flow to bid into). The bid DTO
    // cannot even fill the AdPlacement schema (no dailyBudget; status has no 'pending').
    // Until an ads feature is real, the route answers honestly instead of lying — the same
    // treatment this controller's F04/F05 stubs got, one step further because there is no
    // canonical service to delegate to.
    throw new GoneException('ads_bidding_not_available');
  }

  @SelfService()
  @Post('corporate/enroll')
  async enrollCorporate(@CurrentUser() user: any, @Body() body: EnrollCorporateDto) {
    // B5-H4: the caller is part of the call — credit may only be drawn by the employee themself.
    return this.svc.verifyCorporateCredit(user.id, body.companyName, body.employeeId, body.requestedAmount);
  }
}
