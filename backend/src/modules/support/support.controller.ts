import { JwtAuthGuard, Roles, SelfService, CurrentUser } from '../../common/auth.guard';
import { UserRole, PROVIDER_ROLES } from '../../common/enums';
import { Controller, Delete, Get, Post, Patch, Body, Param, Query, Res, UseGuards, Optional } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { Response } from 'express';
import { sendReportsCsv } from '../admin/enterprise/report-export.helpers';
import { StepUp } from '../../common/step-up.guard';
import { recordAudit } from '../../common/audit-record';
import { SupportService } from './support.service';
import { CreateDto, CreateTicketDto, ReplyDto, AdminUpdateDto, SupportSettingsDto, FaqUpsertDto, FeedbackDto } from './support.dto';

import { Permission, RequirePermissions } from '../../common/permissions';
@UseGuards(JwtAuthGuard)
@Controller('support')
@SelfService()
export class SupportController {
  constructor(
    private readonly svc: SupportService,
    @Optional() @InjectConnection() private readonly conn?: Connection,
  ) {}
  @Post('requests') create(@CurrentUser() u: any, @Body() b: CreateDto) { return this.svc.create(u, b); }
  // M2 alias: apps submit support tickets at /support/tickets
  @Post('tickets') createTicket(@CurrentUser() u: any, @Body() b: CreateTicketDto) { return this.svc.create(u, b); }
  // PV-15: a provider sees the disputes about their own bookings (limited fields, read-only).
  @Get('provider/disputes') @Roles(...PROVIDER_ROLES, 'provider') providerDisputes(@CurrentUser() u: any) { return this.svc.providerDisputes(u); }
  @Get('requests/mine') mine(@CurrentUser() u: any) { return this.svc.mine(u); }
  @Get('requests/:id') one(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.getOne(u, id); }
  @Post('requests/:id/reply') reply(@CurrentUser() u: any, @Param('id') id: string, @Body() b: ReplyDto) { return this.svc.reply(u, id, b.message, { internal: b.internal === true }); }

  // Admin endpoints — M5: role-restricted (was open to any authenticated user)
  @RequirePermissions(Permission.SUPPORT_MANAGE)
  @Get('admin/requests') @Roles(UserRole.ADMIN) adminList(@Query('status') status?: string, @Query('breached') breached?: string) { return this.svc.adminList(status, { breached: breached === '1' || breached === 'true' }); }
  // FP-A-39 (E-14): tickets CSV export — same status filter as the list above,
  // served through svc.adminList (its 200-row cap applies, as on the page).
  // CSV shape = the reports shape. Ticket thread/message bodies are excluded:
  // the export is the queue summary, not the conversation content.
  // Reviewer hardening (PR #2907): unlike the list, this bulk dump requires
  // the dedicated data.export permission + a fresh @StepUp() token, and
  // writes one audit entry per execution (status filter + row count only).
  @StepUp()
  @RequirePermissions(Permission.DATA_EXPORT)
  @Get('admin/requests/export') @Roles(UserRole.ADMIN) async adminExport(@Query('status') status: string | undefined, @Res() res: Response, @CurrentUser() u: any) {
    const list: any[] = (await this.svc.adminList(status)) as any[];
    const rows = list.map((t) => ({
      id: t.id || '',
      subject: t.subject || '',
      category: t.category || '',
      status: t.status || '',
      priority: t.priority || '',
      source_role: t.source_role || '',
      user_id: t.user_id || '',
      user_name: t.user_name || '',
      user_phone: t.user_phone || '',
      createdAt: t.createdAt ? new Date(t.createdAt).toISOString() : '',
      resolved_at: t.resolved_at ? new Date(t.resolved_at).toISOString() : '',
    }));
    await recordAudit(this.conn, {
      action: 'admin_tickets_exported', user_id: u?.id, role: u?.role, resource_kind: 'bulk_export', resource_id: 'support_tickets', severity: 'warn',
      details: { format: 'csv', rows: rows.length, status_filter: status ?? null },
    });
    sendReportsCsv(res, 'tickets', rows);
  }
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
  @RequirePermissions(Permission.SUPPORT_MANAGE)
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
