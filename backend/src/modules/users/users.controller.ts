import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { UsersService } from './users.service';
import { CurrentUser, JwtAuthGuard, Roles, SelfService } from '../../common/auth.guard';
import { RequireIdempotency } from '../../common/idempotency.interceptor';
import { UserRole } from '../../common/enums';
import { UpdateDisplayDto, ChangePasswordDto } from './users.dto';
import { UpdateProfileDto, UpdateNotificationSettingsDto, UpdatePrivacySettingsDto, UpdateSecuritySettingsDto } from './users.settings.dto';
import { ConsentChoicesDto, EraseAccountDto, RecordConsentDto } from './pdpl.dto';
import { PdplService } from './pdpl.service';

import { Permission, RequirePermissions } from '../../common/permissions';
@Controller('users')
@SelfService()
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private users: UsersService, private pdpl: PdplService) {}

  /** Contract-pack patient display DTO: no PII or internal identifiers. */
  @Get('me/display')
  display(@CurrentUser('id') id: string) {
    return this.users.getPatientDisplay(id);
  }

  /** Contract-pack allowlisted patient profile mutation. */
  @Patch('me')
  updateDisplay(@CurrentUser('id') id: string, @Body() body: UpdateDisplayDto) {
    return this.users.updatePatientWebProfile(id, body);
  }

  @Get('me/health-id')
  healthId(@CurrentUser('id') id: string) {
    return this.users.getHealthId(id);
  }

  @Get('me/profile')
  myProfile(@CurrentUser('id') id: string) {
    return this.users.getPatientProfile(id);
  }

  @Patch('me/profile')
  updateMyProfile(@CurrentUser('id') id: string, @Body() body: UpdateProfileDto) {
    return this.users.updatePatientProfile(id, body as any);
  }

  @Get('me/wishlist')
  getWishlist(@CurrentUser('id') id: string) {
    return this.users.getWishlist(id);
  }

  @Post('me/wishlist/:itemId')
  toggleWishlist(@CurrentUser('id') id: string, @Param('itemId') itemId: string) {
    return this.users.toggleWishlist(id, itemId);
  }

  // --- WP 1.6 Settings Endpoints ---
  @Get('me/notification-settings')
  getNotificationSettings(@CurrentUser('id') id: string) {
    return this.users.getNotificationSettings(id);
  }

  @Patch('me/notification-settings')
  @RequireIdempotency()
  updateNotificationSettings(@CurrentUser('id') id: string, @Body() body: UpdateNotificationSettingsDto) {
    return this.users.updateNotificationSettings(id, body);
  }

  @Get('me/storage')
  getStorageDetails(@CurrentUser('id') id: string) {
    return this.users.getStorageDetails(id);
  }

  @Get('me/privacy-settings')
  getPrivacySettings(@CurrentUser('id') id: string) {
    return this.users.getPrivacySettings(id);
  }

  @Patch('me/privacy-settings')
  updatePrivacySettings(@CurrentUser('id') id: string, @Body() body: UpdatePrivacySettingsDto) {
    return this.users.updatePrivacySettings(id, body);
  }

  @Get('me/security-settings')
  getSecuritySettings(@CurrentUser('id') id: string) {
    return this.users.getSecuritySettings(id);
  }

  @Patch('me/security-settings')
  updateSecuritySettings(@CurrentUser('id') id: string, @Body() body: UpdateSecuritySettingsDto) {
    return this.users.updateSecuritySettings(id, body);
  }

  @Post('me/change-password')
  changePassword(@CurrentUser('id') id: string, @Body() body: ChangePasswordDto, @Headers('x-device-id') deviceId?: string) {
    return this.users.changePassword(id, body, deviceId);
  }

  @Get('me/sessions')
  getSessions(@CurrentUser() user: any) {
    return this.users.getSessions(user?.id, user?.dev);
  }

  // --- PDPL (Phase 10): data-subject rights ---

  /** PDPL portability: a machine-readable copy of everything held about the patient. */
  @Get('me/data-export')
  exportMyData(@CurrentUser('id') id: string) {
    return this.pdpl.exportPatientData(id);
  }

  /** PDPL erasure. Requires the password so the request cannot be forged from a stolen token. */
  @Delete('me')
  @RequireIdempotency()
  eraseMyAccount(@CurrentUser() user: any, @Body() body: EraseAccountDto) {
    // 21.8: a guest session proves a guest's request (the service re-checks that the stored account really is a guest)
    return this.pdpl.erasePatientData(user.id, { password: body.password, reason: body.reason, guestSession: user.is_guest === true });
  }

  @Get('me/consents')
  getMyConsents(@CurrentUser('id') id: string) {
    return this.pdpl.getConsents(id);
  }

  @Post('me/consents')
  recordConsent(@CurrentUser('id') id: string, @Body() body: RecordConsentDto) {
    return this.pdpl.recordConsent(id, body.policy_id, body.version, body.accepted);
  }

  // P17-17.6: banner-grade purpose choices (analytics/marketing).
  @Get('me/consent-choices')
  getMyConsentChoices(@CurrentUser('id') id: string) {
    return this.pdpl.getConsentChoices(id);
  }

  @Post('me/consent-choices')
  setMyConsentChoices(@CurrentUser('id') id: string, @Body() body: ConsentChoicesDto) {
    return this.pdpl.setConsentChoices(id, { analytics: body.analytics, marketing: body.marketing, health_processing: body.health_processing, cross_border_transfer: body.cross_border_transfer });
  }
  @Delete('me/sessions/:jti')
  @RequireIdempotency()
  revokeSession(@CurrentUser('id') id: string, @Param('jti') jti: string) {
    return this.users.revokeSession(id, jti);
  }
  @RequirePermissions(Permission.USER_READ)
  @Get()
  @Roles(UserRole.ADMIN)
  list(@Query('role') role: UserRole, @Query('search') search: string) {
    return this.users.listAll(role, search);
  }

  @RequirePermissions(Permission.USER_EDIT)
  @Post(':id/toggle')
  @Roles(UserRole.ADMIN)
  toggle(@Param('id') id: string, @CurrentUser() by: any) {
    return this.users.toggle(id, by);
  }

  @RequirePermissions(Permission.USER_EDIT)
  @Delete(':id')
  @Roles(UserRole.ADMIN)
  remove(@Param('id') id: string, @CurrentUser() by: any) {
    return this.users.deleteUser(id, by);
  }
}
