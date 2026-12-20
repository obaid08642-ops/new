import { StepUp } from '../../common/step-up.guard';
import { JwtAuthGuard, SelfService, Roles, CurrentUser } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { Permission, RequirePermissions } from '../../common/permissions';
import { UseGuards } from '@nestjs/common';
import {
  Controller, Get, Post, Put, Patch, Delete, Body, Query, Param, Req, UnauthorizedException,
} from '@nestjs/common';
import { LoyaltyService } from './loyalty.service';
import { CreateChallengeDto, CreateRewardDto, UpdateChallengeDto, UpdateLoyaltyConfigDto, UpdateRewardDto } from './loyalty-admin.dto';

@UseGuards(JwtAuthGuard)
@Controller('loyalty')
@SelfService()
export class LoyaltyController {
  constructor(private readonly loyaltyService: LoyaltyService) {}

  // Same fail-closed pattern as maternity/mental-health: a token whose user
  // carries no id must NOT fall back to a shared bucket. The old guest
  // fallback pooled every such caller's points, transactions and claims into
  // ONE shared loyalty account.
  private authenticatedUserId(req: any): string {
    const userId = req?.user?.id;
    if (typeof userId !== 'string' || userId.trim().length === 0) {
      throw new UnauthorizedException('authenticated_patient_required');
    }
    return userId;
  }

  @Get('config')
  getConfig() {
    return this.loyaltyService.getConfig();
  }

  /** GET /api/v1/loyalty/account — Current user's points + tier */
  @Get('account')
  getAccount(@Req() req: any) {
    return this.loyaltyService.getAccount(this.authenticatedUserId(req));
  }

  /** GET /api/v1/loyalty/transactions — Points history */
  @Get('transactions')
  getTransactions(@Req() req: any, @Query('page') page: string) {
    return this.loyaltyService.getTransactions(this.authenticatedUserId(req), +page || 1);
  }

  /** GET /api/v1/loyalty/challenges — Active challenges + user progress */
  @Get('challenges')
  getChallenges(@Req() req: any) {
    return this.loyaltyService.getActiveChallenges(this.authenticatedUserId(req));
  }

  /** POST /api/v1/loyalty/challenges/:id/join — Persisted opt-in to a challenge */
  @Post('challenges/:id/join')
  joinChallenge(@Req() req: any, @Param('id') id: string) {
    return this.loyaltyService.joinChallenge(this.authenticatedUserId(req), id);
  }

  /** GET /api/v1/loyalty/rewards — Available rewards catalog */
  @Get('rewards')
  listRewards() {
    return this.loyaltyService.listRewards();
  }

  /** POST /api/v1/loyalty/rewards/:id/claim — Claim a reward */
  @Post('rewards/:id/claim')
  claimReward(@Req() req: any, @Param('id') rewardId: string) {
    return this.loyaltyService.claimReward(this.authenticatedUserId(req), rewardId);
  }

  /** GET /api/v1/loyalty/rewards/claimed — User's claimed rewards */
  @Get('rewards/claimed')
  getClaimedRewards(@Req() req: any) {
    return this.loyaltyService.getClaimedRewards(this.authenticatedUserId(req));
  }
}

/**
 * LJ-08: admin catalogue + config, so rewards and challenges are never empty. coupons.manage is the permission of the
 * admin loyalty page (AdminGuard ROUTE_PERMISSIONS), so the page and every route here name the same permission.
 */
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
@RequirePermissions(Permission.COUPONS_MANAGE)
@Controller('admin/loyalty')
export class AdminLoyaltyController {
  constructor(private readonly loyaltyService: LoyaltyService) {}

  @Get('rewards') rewards() { return this.loyaltyService.adminListRewards(); }
  @StepUp()
  @Post('rewards') createReward(@Body() body: CreateRewardDto) { return this.loyaltyService.adminCreateReward(body); }
  @StepUp()
  @Patch('rewards/:id') updateReward(@Param('id') id: string, @Body() body: UpdateRewardDto) { return this.loyaltyService.adminUpdateReward(id, body); }
  @StepUp()
  @Delete('rewards/:id') deleteReward(@Param('id') id: string) { return this.loyaltyService.adminDeleteReward(id); }

  @Get('challenges') challenges() { return this.loyaltyService.adminListChallenges(); }
  @StepUp()
  @Post('challenges') createChallenge(@Body() body: CreateChallengeDto) { return this.loyaltyService.adminCreateChallenge(body); }
  @StepUp()
  @Patch('challenges/:id') updateChallenge(@Param('id') id: string, @Body() body: UpdateChallengeDto) { return this.loyaltyService.adminUpdateChallenge(id, body); }
  @StepUp()
  @Delete('challenges/:id') deleteChallenge(@Param('id') id: string) { return this.loyaltyService.adminDeleteChallenge(id); }

  /** The admin page reads the config here, not from the patient route /loyalty/config. */
  @Get('config') config() { return this.loyaltyService.getConfig(); }
  @StepUp()
  @Put('config') updateConfig(@CurrentUser() u: any, @Body() body: UpdateLoyaltyConfigDto) { return this.loyaltyService.adminUpdateConfig(body, u); }
}
