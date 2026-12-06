import { JwtAuthGuard, Roles, SelfService, CurrentUser } from '../../common/auth.guard';
import { UserRole, PROVIDER_ROLES } from '../../common/enums';
import { Controller, Delete, Get, Post, Patch, Body, Param, Query, UseGuards } from '@nestjs/common';
import { SupportService } from './support.service';
import { CreateDto, CreateTicketDto, ReplyDto, AdminUpdateDto, SupportSettingsDto, FaqUpsertDto, FeedbackDto } from './support.dto';

import { Permission, RequirePermissions } from '../../common/permissions';
@UseGuards(JwtAuthGuard)
@Controller('support')
@SelfService()
export class SupportController {
  constructor(private readonly svc: SupportService) {}
  @Post('requests') create(@CurrentUser() u: any, @Body() b: CreateDto) { return this.svc.create(u, b); }
  // M2 alias: apps submit support tickets at /support/tickets
  @Post('tickets') createTicket(@CurrentUser() u: any, @Body() b: CreateTicketDto) { return this.svc.create(u, b); }
  // PV-15: a provider sees the disputes about their own bookings (limited fields, read-only).
  @Get('provider/disputes') @Roles(...PROVIDER_ROLES, 'provider') providerDisputes(@CurrentUser() u: any) { return this.svc.providerDisputes(u); }
  @Get('requests/mine') mine(@CurrentUser() u: any) { return this.svc.mine(u); }
  @Get('requests/:id') one(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.getOne(u, id); }
  @Post('requests/:id/reply') reply(@CurrentUser() u: any, @Param('id') id: string, @Body() b: ReplyDto) { return this.svc.reply(u, id, b.message, { internal: b.internal === true }); }

  // Admin endpoints — M5: role-restricted (was open to any authenticated user)
  @Get('admin/requests') @Roles(UserRole.ADMIN) adminList(@Query('status') status?: string, @Query('breached') breached?: string) { return this.svc.adminList(status, { breached: breached === '1' || breached === 'true' }); }
  @RequirePermissions(Permission.SUPPORT_MANAGE)
  @Patch('admin/requests/:id') @Roles(UserRole.ADMIN) adminUpdate(@Param('id') id: string, @Body() b: AdminUpdateDto) { return this.svc.adminUpdateStatus(id, b.status, b.assignee ?? b.assigned_to); }

  // SETTINGS
  @Get('tickets')
  listTickets(@CurrentUser('id') id: string) {
    return this.svc.listTickets(id);
  }

  // --- WP 1.6 Settings Endpoints ---
  @Get('faqs')
  getFaqs() {
    return this.svc.getFaqs();
  }

  // P6.x-13: admin-managed FAQs.
  @Get('admin/faqs') @Roles(UserRole.ADMIN) faqsAdmin(): Promise<any[]> { return this.svc.listFaqsAdmin(); }
  @RequirePermissions(Permission.CMS_EDIT)
  @Post('admin/faqs') @Roles(UserRole.ADMIN) upsertFaq(@Body() b: FaqUpsertDto) { return this.svc.upsertFaq(b); }
  @RequirePermissions(Permission.CMS_EDIT)
  @Delete('admin/faqs/:id') @Roles(UserRole.ADMIN) deleteFaq(@Param('id') id: string) { return this.svc.deleteFaq(id); }

  @Post('feedback')
  submitFeedback(@CurrentUser() u: any, @Body() b: FeedbackDto) {
    return this.svc.submitFeedback(u, b);
  }

  @Get('settings') get(@CurrentUser() u: any) { return this.svc.getSettings(u); }
  @Patch('settings') update(@CurrentUser() u: any, @Body() b: SupportSettingsDto) { return this.svc.updateSettings(u, b); }
}
