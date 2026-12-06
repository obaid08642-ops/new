import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, Roles, CurrentUser } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { Permission, RequirePermissions } from '../../common/permissions';
import { PharmacyPriceReviewService } from './price-review.service';
import { OfferReviewListQuery, PriceReviewListQuery, PriceReviewNoteDto, PriceReviewPenaltyDto, PriceReviewResolveDto, PriceReviewSuspendDto } from './price-review.dto';

/**
 * Admin price reviews — the ONE queue since FP-A-43 merged the two: one row per offer line above the catalogue price
 * (owner decision 2026-10-25) plus, under `offer-reviews`, the offer-level rows for lines with no catalogue match.
 * The retired singular routes (GET /admin/pharmacy/price-review, POST /admin/pharmacy/price-review/:id/resolve on
 * AdminPharmacyController) live on as aliases in AdminPriceReviewLegacyController below; their semantics are unchanged.
 */
@Controller('admin/pharmacy/price-reviews')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
export class AdminPriceReviewController {
  constructor(private readonly svc: PharmacyPriceReviewService) {}

  @RequirePermissions(Permission.CATALOG_READ)
  @Get() list(@Query() q: PriceReviewListQuery) { return this.svc.list(q); }

  @RequirePermissions(Permission.CATALOG_READ)
  @Get('offer-reviews') listOfferReviews(@Query() q: OfferReviewListQuery) { return this.svc.listOfferReviews(q); }

  @RequirePermissions(Permission.CATALOG_PRICE_WRITE)
  @Post('offer-reviews/:id/resolve') resolveOfferReview(@CurrentUser() u: any, @Param('id') id: string, @Body() b: PriceReviewResolveDto) { return this.svc.resolveOfferReview(u, id, b); }

  @RequirePermissions(Permission.CATALOG_READ)
  @Get(':id') one(@Param('id') id: string) { return this.svc.get(id); }

  @RequirePermissions(Permission.CATALOG_PRICE_WRITE)
  @Post(':id/update-catalogue') updateCatalogue(@CurrentUser() u: any, @Param('id') id: string, @Body() b: PriceReviewNoteDto) { return this.svc.updateCatalogue(u, id, b.note); }

  @RequirePermissions(Permission.CATALOG_PRICE_WRITE)
  @Post(':id/dismiss') dismiss(@CurrentUser() u: any, @Param('id') id: string, @Body() b: PriceReviewNoteDto) { return this.svc.dismiss(u, id, b.note); }

  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/warn') warn(@CurrentUser() u: any, @Param('id') id: string, @Body() b: PriceReviewNoteDto) { return this.svc.warn(u, id, b.note); }

  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/suspend') suspend(@CurrentUser() u: any, @Param('id') id: string, @Body() b: PriceReviewSuspendDto) { return this.svc.suspend(u, id, b.note, b.until); }

  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/block') block(@CurrentUser() u: any, @Param('id') id: string, @Body() b: PriceReviewNoteDto) { return this.svc.block(u, id, b.note); }

  @RequirePermissions(Permission.FINANCE_CONFIG_EDIT)
  @Post(':id/penalty') penalty(@CurrentUser() u: any, @Param('id') id: string, @Body() b: PriceReviewPenaltyDto) { return this.svc.penalty(u, id, b.note, b.amount_sar); }
}

/**
 * FP-A-43 compat: the live gate journey (tools/live/j_admin_catalogue_fields.py::price_review_queue) calls the
 * retired singular offer-queue routes, and the admin BFF forwards paths 1:1 (no rewrites), so the journey 404s
 * without them. These aliases serve the retired paths with the ported semantics (listOfferReviews /
 * resolveOfferReview) — same filters, same row shape, same close semantics (second resolve -> 400).
 * One deliberate delta vs the retired GET: it now requires CATALOG_READ, like the merged list route (the retired
 * handler was admin-role-only); the journey admin holds every permission, so the gate is unaffected.
 */
@Controller('admin/pharmacy/price-review')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
export class AdminPriceReviewLegacyController {
  constructor(private readonly svc: PharmacyPriceReviewService) {}

  @RequirePermissions(Permission.CATALOG_READ)
  @Get() list(@Query() q: OfferReviewListQuery) { return this.svc.listOfferReviews(q); }

  @RequirePermissions(Permission.CATALOG_PRICE_WRITE)
  @Post(':id/resolve') resolve(@CurrentUser() u: any, @Param('id') id: string, @Body() b: PriceReviewResolveDto) { return this.svc.resolveOfferReview(u, id, b); }
}
