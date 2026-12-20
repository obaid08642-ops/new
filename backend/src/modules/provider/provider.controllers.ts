import { SickLeaveService } from '../sick-leave/sick-leave.service';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { UseInterceptors } from '@nestjs/common';
import { StripInternalReviewFieldsInterceptor } from '../../common/strip-internal-fields';
import { ownAppointmentId, ownedVisit } from './appointment-link';
import { protectHealthDoc } from '../../common/health-fields';
import { PROVIDER_ROLES } from '../../common/enums';
import { isProviderRole } from '../../common/enums';
import { Controller, Post, Get, Patch, Put, Delete, Body, Param, Query, Req, Res, Inject } from '@nestjs/common';
import { Response } from 'express';
import { sendReportsCsv } from '../admin/enterprise/report-export.helpers';
import { ServiceUnavailableException, Optional } from '@nestjs/common';
import { DisableDto, EndConsultationDto, IssueSickLeaveDto, IssueMedicalReportDto, SetAvailDto, PreviewAdHocDto, DispatchDto, WithdrawAliasDto, UploadProfileImageDto, ReplaceImageDto, AssignStaffDto } from './provider.controllers.dto';
import { RegisterDto, LoginDto, RefreshDto, LogoutDto, SendOtpDto, VerifyEmailDto, ForgotDto, VerifyResetCodeDto, ResetDto, AddPhoneDto, UploadDocDto, UploadDocDto2, UpsertBankDto, SubmitDeltaDto, SubmitDeltaDto2, InviteDto, AcceptDto, UpdateDto2, RejectDeltaDto, RejectDeltaDto2, RejectBankDto, LicenseExpiryQueryDto, ApproveDto, RejectDto, NeedsChangesDto, SuspendDto, ReactivateDto, ReviewDocumentDto, AcceptDto2, RejectDto2, StartDto, CompleteDto, CancelDto, UpsertPharmaDto, UpsertLabDto, UpsertLabDto2, UpsertRadDto, UpsertRadDto2, UpsertDocDto, UpsertDocDto2, UpsertHcDto, UpsertHcDto2, UpsertDto, UpsertDto2 } from './provider.controllers.generated.dto';
import { LedgerService } from '../finance-engine/finance-engine.module';
import { ChangePasswordDto, UpdateProfileDto, InsuranceCopayDto, SeedUnassignedDto } from './provider.patch.dto';
import { ProviderAuthService } from './services/provider-auth.service';
import { ProviderProfileService } from './services/provider-profile.service';
import { ProviderOperatorsService } from './services/provider-operators.service';
import { ProviderAdminService } from './services/provider-admin.service';
import { ProviderRequestEngineService } from './services/provider-request-engine.service';
import { ProviderNotificationsService } from './services/provider-notifications.service';
import { ProviderScheduleService } from './services/provider-schedule.service';
import { ProviderDashboardService } from './services/provider-dashboard.service';
import { ProviderSeedService } from './services/provider-seed.service';
import { ServiceCapabilityService } from './services/service-capability.service';
import { ProviderServiceOffersService } from './services/provider-service-offers.service';
import { ProviderServiceOfferDto } from './provider-service-offers.dto';
import { SchedulingEngineService } from './services/scheduling-engine.service';
import { ProviderScoringService } from './services/provider-scoring.service';
import { ProviderMatchingService } from './services/provider-matching.service';
import { AssignmentStrategyService } from './services/assignment-strategy.service';
import { ProviderImageProcessorService } from './services/provider-image-processor.service';
import { Public, CurrentUser, Roles, SelfService } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { Permission, RequirePermissions } from '../../common/permissions';
import { StepUp } from '../../common/step-up.guard';
import { recordAudit } from '../../common/audit-record';
import { OtpPurpose } from './schemas';

function meta(req: any) { return { ip: req?.ip || req?.headers?.['x-forwarded-for'], ua: req?.headers?.['user-agent'] }; }

@Controller('provider/auth')
export class ProviderAuthController {
  constructor(private readonly svc: ProviderAuthService) {}
  @Public() @Post('register')
  register(@Body() body: RegisterDto, @Req() req: any) { return this.svc.register({ ...body, meta: meta(req) }); }
  @Public() @Post('login')
  login(@Body() body: LoginDto, @Req() req: any) {
    // The session is bound to the device that signs in; refresh must present the same id. The app sends it in
    // meta.device_identifier (and the X-Device-ID header): replacing meta with ip/ua dropped it, so every session
    // was bound to 'unknown' and the app's first refresh failed as a device mismatch (forced sign-out).
    const sent = body.meta?.device_identifier ?? req?.headers?.['x-device-id'];
    const device_identifier = typeof sent === 'string' && sent.trim() ? sent.trim().slice(0, 128) : undefined;
    return this.svc.login({ ...body, meta: { ...meta(req), device_identifier } });
  }
  @Public() @Post('refresh')
  refresh(@Body() body: RefreshDto, @Req() req: any) { return this.svc.refresh({ ...body, meta: meta(req) }); }
  @SelfService()
  @Post('logout')
  logout(@CurrentUser() user: any, @Body() body: LogoutDto, @Req() req: any) { return this.svc.logout({ ...body, user_id: user?.id, meta: meta(req) }); }
  @Public() @Post('send-otp')
  sendOtp(@Body() body: SendOtpDto, @Req() req: any) {
    const purpose: OtpPurpose = body.purpose || OtpPurpose.EMAIL_VERIFICATION;
    return this.svc.sendOtp({ email: body.email, purpose, meta: meta(req) });
  }
  @Public() @Post('verify-email')
  verifyEmail(@Body() body: VerifyEmailDto, @Req() req: any) { return this.svc.verifyEmail({ email: body.email, code: body.code, meta: meta(req) }); }
  @Public() @Post('forgot-password')
  forgot(@Body() body: ForgotDto, @Req() req: any) { return this.svc.forgotPassword({ email: body.email, meta: meta(req) }); }
  @Public() @Post('verify-reset-code')
  verifyResetCode(@Body() body: VerifyResetCodeDto, @Req() req: any) { return this.svc.verifyResetCode({ email: body.email, code: body.code, meta: meta(req) }); }
  @Public() @Post('reset-password')
  reset(@Body() body: ResetDto, @Req() req: any) { return this.svc.resetPassword({ email: body.email, code: body.code, new_password: body.new_password, meta: meta(req) }); }
  @SelfService()
  @Post('change-password')
  changePassword(@CurrentUser() user: any, @Body() body: ChangePasswordDto, @Req() req: any) {
    return this.svc.changePassword(user, {
      current_password: body?.current_password,
      new_password: body?.new_password,
      device_identifier: body?.device_identifier || req?.headers?.['x-device-id'],
      meta: meta(req),
    });
  }
  @Get('me')
  me(@CurrentUser() user: any) { return this.svc.me(user); }
  /** 23.6 — the provider's own signed-in devices and sign-in history. */
  @SelfService()
  @Get('sessions')
  sessions(@CurrentUser() user: any, @Query('session_id') sessionId?: string) { return this.svc.listSessions(user, sessionId).then((devices) => ({ devices })); }
  @SelfService()
  @Get('history')
  history(@CurrentUser() user: any, @Query('page') page?: string, @Query('limit') limit?: string) { return this.svc.history(user, Number(page) || 1, Number(limit) || 30); }
}

@Controller('provider')
export class ProviderProfileController {
  constructor(
    private readonly svc: ProviderProfileService,
    private readonly processor: ProviderImageProcessorService
  ) {}
  @Get('profile') get(@CurrentUser() u: any) { return this.svc.getProfile(u); }
  @SelfService()
  @Patch('profile') update(@CurrentUser() u: any, @Body() body: UpdateProfileDto) { return this.svc.updateProfile(u, body); }
  @SelfService()
  @Post('profile/phones') addPhone(@CurrentUser() u: any, @Body() body: AddPhoneDto) { return this.svc.addPhone(u, body); }
  @SelfService()
  @Delete('profile/phones/:phone_id') removePhone(@CurrentUser() u: any, @Param('phone_id') pid: string) { return this.svc.removePhone(u, pid); }

  @SelfService()
  @Post('kyc/documents') uploadDoc(@CurrentUser() u: any, @Body() body: UploadDocDto) { return this.svc.uploadDocument(u, body); }
  @Get('kyc/documents') listDocs(@CurrentUser() u: any) { return this.svc.listDocuments(u); }
  @Get('kyc/replacements') listReplacements(@CurrentUser() u: any) { return this.svc.listReplacementDocuments(u); }

  @Get('directory') directory() { return this.svc.directory(); }

  @SelfService()
  @Post('bank-account') upsertBank(@CurrentUser() u: any, @Body() body: UpsertBankDto) { return this.svc.upsertBank(u, body); }
  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('bank-account') getBank(@CurrentUser() u: any) { return this.svc.getBank(u); }
  @Public() @Get('banks') banks() { return this.svc.banks_list(); }

  // D-32: the provider app's own photo route had no access declaration, so the write guard answered 403 to every doctor.
  @Roles(...PROVIDER_ROLES, 'provider')
  @Post('profile/image/upload')
  async uploadProfileImage(@CurrentUser() user: any, @Body() body: UploadProfileImageDto) {
    return this.processor.enqueueJob({
      owner_id: user.id,
      owner_type: user.role === 'nurse' || user.provider_type === 'nurse' ? 'nurse' : 'doctor',
      data_base64: body.data_base64,
      mime: body.mime,
      original_name: body.original_name,
    });
  }

  @Get('profile/image/status')
  async getProfileImageStatus(@CurrentUser() user: any) {
    return this.processor.getStatus(user.id);
  }

  @SelfService()
  @Post('onboarding/submit') submit(@CurrentUser() u: any) { return this.svc.submitForApproval(u); }

  @SelfService()
  @Post('settings/delta')
  async submitDelta(@CurrentUser() u: any, @Body() body: SubmitDeltaDto) {
    if (!isProviderRole(u?.role)) throw new ForbiddenException('provider scope required');
    return this.svc.submitDelta(u, body);
  }
}

@Controller('provider/operators')
@Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
export class ProviderOperatorsController {
  constructor(private readonly svc: ProviderOperatorsService) {}
  @Get() list(@CurrentUser() u: any) { return this.svc.list(u); }
  @Post('invite') invite(@CurrentUser() u: any, @Body() body: InviteDto) { return this.svc.invite(u, body); }
  @Public() @Post('accept-invite') accept(@Body() body: AcceptDto) { return this.svc.acceptInvite(body); }
  @Patch(':id') update(@CurrentUser() u: any, @Param('id') id: string, @Body() body: UpdateDto2) { return this.svc.update(u, id, body); }
  @Post(':id/disable') disable(@CurrentUser() u: any, @Param('id') id: string, @Body() body: DisableDto) { return this.svc.disable(u, id, body?.reason); }
  @Post(':id/enable') enable(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.enable(u, id); }
  @Delete(':id') revoke(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.revoke(u, id); }
}

@Controller('admin/providers')
@Roles(UserRole.ADMIN)
export class ProviderAdminController {
  constructor(
    private readonly svc: ProviderAdminService,
    private readonly processor: ProviderImageProcessorService,
    @Optional() @InjectConnection() private readonly conn?: Connection,
  ) {}
  @RequirePermissions(Permission.FACILITY_READ)
  @Get() list(@CurrentUser() u: any, @Query() q: any): Promise<any> { return this.svc.list(u, q); }
  // FP-A-39 (E-14): providers CSV export — declared before ':id' so 'export' is
  // not captured as an account id. Same filters as the list, paged through
  // svc.list (100/page, the service cap) up to 5,000 rows. CSV shape = the
  // reports shape. Reviewer hardening (PR #2907): unlike the list, this bulk
  // dump requires the dedicated data.export permission + a fresh @StepUp()
  // token, and writes one audit entry per execution (filter KEYS only —
  // filter values can carry search text, which is never recorded).
  @StepUp()
  @RequirePermissions(Permission.DATA_EXPORT)
  @Get('export')
  async exportProviders(@CurrentUser() u: any, @Query() q: any, @Res() res: Response) {
    const rows: any[] = [];
    let page = 1;
    let total = Number.POSITIVE_INFINITY;
    while (rows.length < Math.min(total, 5000)) {
      const r: any = await this.svc.list(u, { ...q, page, limit: 100 });
      total = Number(r?.total || 0);
      const items: any[] = Array.isArray(r?.items) ? r.items : [];
      if (!items.length) break;
      rows.push(...items);
      page += 1;
    }
    const mapped = rows.slice(0, 5000).map((i) => ({
      id: i.id || '',
      display_name_ar: i.display_name_ar || '',
      display_name_en: i.display_name_en || '',
      email: i.email || '',
      provider_type: i.provider_type || '',
      status: i.status || '',
      createdAt: i.createdAt ? new Date(i.createdAt).toISOString() : '',
    }));
    await recordAudit(this.conn, {
      action: 'admin_providers_exported', user_id: u?.id, role: u?.role, resource_kind: 'bulk_export', resource_id: 'providers', severity: 'warn',
      details: { format: 'csv', rows: mapped.length, filter_keys: Object.keys(q || {}).filter((k) => k !== 'page' && k !== 'limit').sort() },
    });
    sendReportsCsv(res, 'providers', mapped);
  }
  // Full provider file by USER id (users-management "عرض الملف" — the admin clicks
  // any provider user and must see every registration detail, same as moderation).
  @RequirePermissions(Permission.FACILITY_READ)
  @Get('by-user/:userId') byUser(@CurrentUser() u: any, @Param('userId') userId: string) { return this.svc.detailByUser(u, userId); }
  @RequirePermissions(Permission.FACILITY_READ)
  @Get('license-expiry') licenseExpiry(@CurrentUser() u: any, @Query() q: LicenseExpiryQueryDto) { return this.svc.licenseExpiryList(u, q); }
  @RequirePermissions(Permission.FACILITY_READ)
  @Get('provider-deltas') getDeltas(@CurrentUser() u: any) { return this.svc.listDeltas(u); }
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post('provider-deltas/:id/approve') approveDelta(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.approveDelta(u, id); }
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post('provider-deltas/:id/reject') rejectDelta(@CurrentUser() u: any, @Param('id') id: string, @Body() body: RejectDeltaDto) { return this.svc.rejectDelta(u, id, body); }
  @RequirePermissions(Permission.FACILITY_READ)
  @Get(':id') detail(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.detail(u, id); }
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/approve') approve(@CurrentUser() u: any, @Param('id') id: string, @Body() body: ApproveDto) { return this.svc.approve(u, id, body); }
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/reject') reject(@CurrentUser() u: any, @Param('id') id: string, @Body() body: RejectDto) { return this.svc.reject(u, id, body); }
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/approve-bank') approveBank(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.approveBank(u, id); }
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/reject-bank') rejectBank(@CurrentUser() u: any, @Param('id') id: string, @Body() body: RejectBankDto) { return this.svc.rejectBank(u, id, body); }
  // B-4 (#940): licence review per document — each licence file is decided
  // on its own instead of bulk-approving everything with the account.
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/documents/:docId/approve') approveDocument(@CurrentUser() u: any, @Param('id') id: string, @Param('docId') docId: string, @Body() body: ReviewDocumentDto) { return this.svc.reviewDocument(u, id, docId, 'approve', body?.note || body?.reason); }
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/documents/:docId/reject') rejectDocument(@CurrentUser() u: any, @Param('id') id: string, @Param('docId') docId: string, @Body() body: ReviewDocumentDto) { return this.svc.reviewDocument(u, id, docId, 'reject', body?.reason || body?.note); }

  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/reprocess-image')
  async reprocessImage(@Param('id') id: string) {
    return this.processor.reprocessImage(id);
  }

  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/replace-image')
  async replaceImage(@Param('id') id: string, @Body() body: ReplaceImageDto) {
    return this.processor.replaceImage(id, body.data_base64, body.mime);
  }

  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/retry-image-jobs')
  async retryFailedJobs(@Param('id') id: string) {
    return this.processor.retryFailedJobs(id);
  }

  @RequirePermissions(Permission.FACILITY_READ)
  @Get(':id/image-logs')
  async getImageLogs(@Param('id') id: string) {
    return this.processor.getImageLogs(id);
  }
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/request-changes') needsChanges(@CurrentUser() u: any, @Param('id') id: string, @Body() body: NeedsChangesDto) { return this.svc.requestChanges(u, id, body); }
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/suspend') suspend(@CurrentUser() u: any, @Param('id') id: string, @Body() body: SuspendDto) { return this.svc.suspend(u, id, body); }
  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/reactivate') reactivate(@CurrentUser() u: any, @Param('id') id: string, @Body() body: ReactivateDto) { return this.svc.reactivate(u, id, body); }
}

// ============================================================================
//  PHASE 1B — OPERATIONAL LAYER (Requests / Notifications / Schedule / Dashboard)
// ============================================================================

import { EventEmitter2 } from '@nestjs/event-emitter';
import { v4 as uuid } from 'uuid';
import { trackingId, TRACK_PREFIX } from '../../common/tracking';
import { NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';

@Controller('provider/requests')
@Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
export class ProviderRequestsController {
  constructor(
    private readonly svc: ProviderRequestEngineService,
    @Inject('ProviderRequestRepository') private readonly reqRepo: any,
    private readonly events: EventEmitter2,
    @InjectConnection() private readonly conn: Connection,
    @Optional() private readonly sickLeave?: SickLeaveService,
  ) {}
  @Get() list(@CurrentUser() u: any, @Query() q: any) { return this.svc.list(u, q); }
  @Get(':id') detail(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.detail(u, id); }
  @Post(':id/accept') accept(@CurrentUser() u: any, @Param('id') id: string, @Body() body: AcceptDto2) { return this.svc.accept(u, id, body || {}); }
  @Post(':id/reject') reject(@CurrentUser() u: any, @Param('id') id: string, @Body() body: RejectDto2) { return this.svc.reject(u, id, body || {}); }
  @Post(':id/start') start(@CurrentUser() u: any, @Param('id') id: string, @Body() body: StartDto) { return this.svc.start(u, id, body || {}); }
  @Post(':id/complete') complete(@CurrentUser() u: any, @Param('id') id: string, @Body() body: CompleteDto) { return this.svc.complete(u, id, body || {}); }
  @Post(':id/cancel') cancel(@CurrentUser() u: any, @Param('id') id: string, @Body() body: CancelDto) { return this.svc.cancel(u, id, body || {}); }
  @Post(':id/assign-staff') assignStaff(@CurrentUser() u: any, @Param('id') id: string, @Body() body: AssignStaffDto) { return this.svc.assignStaff(u, id, body); }

  @Get(':id/orders')
  async getOrders(@CurrentUser() u: any, @Param('id') id: string) {
    const request = await this.svc.detail(u, id);
    return {
      prescriptions: request?.payload?.prescriptions || [],
      labs: request?.payload?.labs || []
    };
  }

  // --- V3.0 DOCTOR PLATFORM ENDPOINTS ---
  // Owner rule 2026-12-11: ending a consultation (SOAP + prescriptions + lab orders), issuing a
  // sick leave and issuing a medical report are doctor functions. The class admits every provider
  // role for its own requests, so these three carry their own doctor/facility gate — a lab,
  // radiology, pharmacy or nursing account must not write prescriptions or medical reports.
  @Roles(UserRole.DOCTOR, UserRole.HOSPITAL, UserRole.ADMIN)
  @Post(':id/end')
  async endConsultation(@CurrentUser() u: any, @Param('id') id: string, @Body() body: EndConsultationDto) {
    const request = await this.svc.detail(u, id);
    if (!['in_progress', 'IN_PROGRESS'].includes(String(request.status))) {
      throw new BadRequestException('consultation must be in progress before it can end');
    }

    // Persist clinical content only for the authenticated provider's in-progress request.
    const soapData = {
      subjective: body.soap_subjective,
      objective: body.soap_objective,
      assessment: body.soap_assessment,
      plan: body.soap_plan
    };
    const prescriptions = Array.isArray(body?.prescriptions) ? body.prescriptions : [];
    const labs = Array.isArray(body?.labs) ? body.labs : [];
    await this.reqRepo.updateOne(
      { id, provider_account_id: u.id },
      { $set: { payload: { ...(request.payload || {}), soap: soapData, prescriptions, labs } } },
    );
    const completed = await this.svc.complete(u, id, { note: 'clinical consultation ended' });

    // Emit event
    this.events.emit('medical_orders.emitted', {
      threadId: id,
      prescriptions,
      labs
    });
    
    return { 
      ok: true, 
      message: 'consultation_ended_atomically',
      prescriptions,
      labs,
      state: completed.status
    };
  }

  /**
   * Provider records the insurance company's response after the consultation
   * (approved in full / approved with patient copay / rejected) and the patient
   * is asked to pay ONLY their copay share. This writes a REAL
   * InsuranceServiceRequest so the patient flow (/insurance/requests/my →
   * /patient/pay-copay) works end-to-end — no console.log stubs.
   */
  @Post(':id/insurance-copay')
  async requestInsuranceCopay(@CurrentUser() u: any, @Param('id') id: string, @Body() body: InsuranceCopayDto) {
    const { approvalStatus, patientCopay, approvalCode, reason } = body || {};
    // 1) Load the provider request and verify ownership
    const preq: any = await this.svc.detail(u, id);
    const patientId = preq.patient?.id || preq.patient_id || preq.patient_user_id || preq.user_id;
    if (!patientId) throw new BadRequestException('لا يمكن تحديد المريض لهذا الطلب');

    // 2) Compute the decision
    const price = Math.max(0, Number(preq.amount_total ?? preq.payload?.amount_total ?? 0));
    const patientShare = Math.min(price, Math.max(0, Number(patientCopay) || 0));
    const companyShare = Math.max(0, price - patientShare);
    const status = String(approvalStatus || '').toLowerCase();
    const rejected = ['rejected', 'denied', 'مرفوض'].includes(status);
    const state = rejected ? 'REJECTED' : patientShare > 0 ? 'COPAY_PENDING' : 'APPROVED_FULL';
    if (rejected && !String(reason || '').trim()) throw new BadRequestException('سبب الرفض مطلوب');
    if (!rejected && price <= 0) throw new BadRequestException('مبلغ الخدمة الموثق مطلوب');

    // 3) Patient's saved insurance policy (required by the insurance flow)
    const profile: any = await this.conn.collection('patient_profiles').findOne({ user_id: String(patientId) } as any);
    if (!profile?.insurance?.company_id || !profile?.insurance?.policy_number) {
      throw new BadRequestException('سياسة تأمين المريض الموثقة مطلوبة');
    }
    const policy = profile.insurance;

    // 4) Upsert the insurance request linked to this provider request
    const col = this.conn.collection('insuranceservicerequests');
    const existing: any = await col.findOne({ booking_id: id, booking_kind: 'provider_request' } as any);
    const patch: any = {
      patient_id: String(patientId), patient_name: preq.patient?.name || preq.patient_name || null,
      provider_id: String(u?.id), booking_id: id, booking_kind: 'provider_request',
      service_type: preq.type || 'consultation', price, policy,
      copay_amount: patientShare, copay_percent: price > 0 ? Math.round((patientShare / price) * 10000) / 100 : 0,
      // #830/#846: one approval number, under the names the insurance engine uses (never `approval_code`)
      insurer_approval_code: approvalCode || null, approval_ref: approvalCode || null, state,
      decided_by: String(u?.id), decided_at: new Date(),
      ...(rejected ? { rejection_reason: String(reason).trim() } : {}),
      updatedAt: new Date(),
    };
    let requestId: string;
    if (existing) {
      requestId = existing.id || String(existing._id);
      await col.updateOne({ _id: existing._id }, {
        $set: patch,
        $push: { history: { state, at: new Date(), by: String(u?.id), note: approvalCode || null } } as any,
      });
    } else {
      requestId = uuid();
      await col.insertOne({
        ...patch, id: requestId,
        history: [
          { state: 'PENDING_PROVIDER_REVIEW', at: preq.createdAt || new Date(), by: String(patientId) },
          { state, at: new Date(), by: String(u?.id), note: approvalCode || null },
        ],
        createdAt: new Date(),
      } as any);
    }

    // 5) Notify the patient through the standard insurance event pipeline
    this.events.emit('insurance.decided', {
      request_id: requestId, patient_id: String(patientId), state, copay_amount: patientShare,
    });
    return { ok: true, request_id: requestId, state, copay_amount: patientShare };
  }

  /** Issue a sick-leave certificate on a consultation of this doctor (owner decision PT-08): the rules, the serial and the verify code are in SickLeaveService. */
  @Roles(UserRole.DOCTOR, UserRole.HOSPITAL, UserRole.ADMIN)
  @Post(':id/sick-leave')
  async issueSickLeave(@CurrentUser() u: any, @Param('id') id: string, @Body() body: IssueSickLeaveDto) {
    if (!this.sickLeave) throw new ServiceUnavailableException('sick_leave_unavailable');
    return this.sickLeave.issue(u, id, body);
  }

  @Roles(UserRole.DOCTOR, UserRole.HOSPITAL, UserRole.ADMIN)
  @Post(':id/medical-report')
  async issueMedicalReport(@CurrentUser() u: any, @Param('id') id: string, @Body() body: IssueMedicalReportDto) {
    if (!body?.findings?.trim() && !body?.summary?.trim()) throw new BadRequestException('findings required');
    // The id is a provider request, or a normal appointment of this doctor (appointments never create a request).
    let request: any = null;
    try { request = await this.svc.detail(u, id); } catch (e) { if (!(e instanceof NotFoundException)) throw e; }
    const visit = request ? null : await ownedVisit(this.conn, String(u?.id), id);
    if (!request && !visit) throw new NotFoundException('request not found');
    if (visit) request = { patient: { id: visit.patient_id, name: visit.patient_name } };
    const patientId = request.patient?.id || request.patient_id || request.patient_user_id || request.user_id;
    if (!patientId) throw new BadRequestException('linked patient required');
    if (body?.patient_id && String(body.patient_id) !== String(patientId)) {
      throw new ForbiddenException('patient does not match the owned request');
    }
    const provider: any = await this.conn.collection('provider_accounts').findOne({ $or: [{ user_id: String(u?.id) }, { _id: u?.id as any }] } as any);
    const doc = {
      id: uuid(),
      tracking_id: trackingId(TRACK_PREFIX.medical_report),
      patient_id: String(patientId),
      patient_name: request.patient?.name || request.patient_name || null,
      report_type: ['discharge_summary', 'surgery_report', 'consultation_note', 'second_opinion', 'clinic_note', 'work_study_report', 'travel_report', 'follow_up_report', 'other'].includes(body?.type) ? body.type : 'clinic_note',
      title_ar: body.title_ar || 'تقرير طبي',
      title_en: body.title_en || 'Medical Report',
      summary: body.findings?.trim() || body.summary?.trim(),
      body: body.conclusion || null,
      diagnosis: body.diagnosis || null,
      recommendations: body.recommendations || null,
      critical: !!body.critical,
      doctor_id: String(u?.id),
      doctor_name: u?.full_name || provider?.display_name || null,
      facility_id: provider?._id ? String(provider._id) : null,
      facility_name: provider?.display_name || null,
      appointment_id: await ownAppointmentId(this.conn, String(u?.id), String(patientId), [body.appointment_id, id]),
      attachments: Array.isArray(body.attachments) ? body.attachments : [],
      issued_at: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await this.conn.collection('medicalreports').insertOne(protectHealthDoc('medicalreports', { ...doc }) as any);   // 16.9
    this.events.emit('medical_report.created', { id: doc.id, patient_id: doc.patient_id, critical: doc.critical, tracking_id: doc.tracking_id });
    return { ok: true, message: 'medical_report_issued', tracking_id: doc.tracking_id, verify_url: `/api/v1/medical-reports/track/${doc.tracking_id}` };
  }
}

@Controller('provider/wallet')
@Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
export class ProviderWalletController {
  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly ledger: LedgerService,
  ) {}

  private get withdrawals() { return this.conn.collection('withdrawals'); }

  /**
   * Legacy alias of POST /provider/payouts/request — same real creation flow:
   * canonical ledger balance (never clamped), finance_config minimum,
   * negative-balance and pending-duplicate guards, Saudi IBAN validation.
   */
  @Post('withdraw')
  async requestWithdrawal(@CurrentUser() u: any, @Body() body: WithdrawAliasDto) {
    throw new BadRequestException('withdrawal_alias_retired_use_provider_payouts_request');
  }
}

@Controller('provider/notifications')
@Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
export class ProviderNotificationsController {
  constructor(private readonly svc: ProviderNotificationsService) {}
  @Get() list(@CurrentUser() u: any, @Query() q: any) { return this.svc.list(u, q); }
  @Post(':id/read') markRead(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.markRead(u, id); }
  @Post('read-all') markAllRead(@CurrentUser() u: any) { return this.svc.markAllRead(u); }
}

@Controller('provider/schedule')
export class ProviderScheduleController {
  constructor(private readonly svc: ProviderScheduleService) {}
  @Get() view(@CurrentUser() u: any, @Query() q: any) { return this.svc.view(u, q); }
}

@Controller('provider')
export class ProviderDashboardController {
  constructor(
    private readonly dash: ProviderDashboardService,
    private readonly seedSvc: ProviderSeedService,
  ) {}
  @Get('me') me(@CurrentUser() u: any) { return this.dash.me(u); }
  @Get('dashboard/stats') stats(@CurrentUser() u: any) { return this.dash.stats(u); }
  @Get('dashboard/recent') recent(@CurrentUser() u: any, @Query('limit') limit?: string) {
    return this.dash.recentRequests(u, parseInt(limit || '3', 10) || 3);
  }
  @Get('availability') getAvail(@CurrentUser() u: any) { return this.dash.getAvailability(u); }
  @SelfService()
  @Post('availability') setAvail(@CurrentUser() u: any, @Body() body: SetAvailDto) { return this.dash.setAvailability(u, body); }
  // R71 / F17: demo data only in explicit test mode. Open in every environment, any provider
  // could plant schedules that skip admin approval and pharmacy/lab/radiology/doctor capabilities.
  private assertTestSeedAllowed() {
    if (process.env.NODE_ENV !== 'test' || process.env.ALLOW_TEST_SEED !== 'true') {
      throw new ServiceUnavailableException('test_seed_disabled');
    }
  }
  @SelfService()
  @Post('seed') seed(@CurrentUser() u: any) { this.assertTestSeedAllowed(); return this.seedSvc.seed(u); }
  @SelfService()
  @Post('seed/reset') seedReset(@CurrentUser() u: any) { this.assertTestSeedAllowed(); return this.seedSvc.resetSeed(u); }
}


// ============================================================================
//  PHASE 1C — Matching / Capabilities / Geo / Scheduling / Assignment / Scoring
// ============================================================================

@Controller('provider/capabilities')
@Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
export class ProviderCapabilitiesController {
  constructor(private readonly svc: ServiceCapabilityService) {}
  // Owner rule 2026-12-11: each provider role manages ONLY its own catalogue. The class gate admits
  // every provider role, so each vertical carries its own gate (a hospital/clinic runs these
  // departments itself); ServiceCapabilityService re-checks the same rule.
  // Pharmacy inventory
  @Roles(UserRole.PHARMACY, UserRole.HOSPITAL, UserRole.ADMIN)
  @Get('pharmacy') listPharma(@CurrentUser() u: any) { return this.svc.listPharmacy(u); }
  @Roles(UserRole.PHARMACY, UserRole.HOSPITAL, UserRole.ADMIN)
  @Post('pharmacy') upsertPharma(@CurrentUser() u: any, @Body() body: UpsertPharmaDto) { return this.svc.upsertPharmacy(u, body); }
  @Roles(UserRole.PHARMACY, UserRole.HOSPITAL, UserRole.ADMIN)
  @Delete('pharmacy/:id') delPharma(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.deletePharmacy(u, id); }
  // Lab tests
  @Roles(UserRole.LAB, UserRole.HOSPITAL, UserRole.ADMIN)
  @Get('lab') listLab(@CurrentUser() u: any) { return this.svc.listLab(u); }
  @Roles(UserRole.LAB, UserRole.HOSPITAL, UserRole.ADMIN)
  @Post('lab') upsertLab(@CurrentUser() u: any, @Body() body: UpsertLabDto) { return this.svc.upsertLab(u, body); }
  @Roles(UserRole.LAB, UserRole.HOSPITAL, UserRole.ADMIN)
  @Delete('lab/:id') delLab(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.deleteLab(u, id); }
  // Radiology
  @Roles(UserRole.RADIOLOGY, UserRole.HOSPITAL, UserRole.ADMIN)
  @Get('radiology') listRad(@CurrentUser() u: any) { return this.svc.listRadiology(u); }
  @Roles(UserRole.RADIOLOGY, UserRole.HOSPITAL, UserRole.ADMIN)
  @Post('radiology') upsertRad(@CurrentUser() u: any, @Body() body: UpsertRadDto) { return this.svc.upsertRadiology(u, body); }
  @Roles(UserRole.RADIOLOGY, UserRole.HOSPITAL, UserRole.ADMIN)
  @Delete('radiology/:id') delRad(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.deleteRadiology(u, id); }
  // Doctor session types
  @Roles(UserRole.DOCTOR, UserRole.HOSPITAL, UserRole.ADMIN)
  @Get('doctor-sessions') listDoc(@CurrentUser() u: any) { return this.svc.listDoctorSessions(u); }
  @Roles(UserRole.DOCTOR, UserRole.HOSPITAL, UserRole.ADMIN)
  @Post('doctor-sessions') upsertDoc(@CurrentUser() u: any, @Body() body: UpsertDocDto) { return this.svc.upsertDoctorSession(u, body); }
  @Roles(UserRole.DOCTOR, UserRole.HOSPITAL, UserRole.ADMIN)
  @Delete('doctor-sessions/:id') delDoc(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.deleteDoctorSession(u, id); }
  // Home care
  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.ADMIN)
  @Get('home-care') listHc(@CurrentUser() u: any) { return this.svc.listHomeCare(u); }
  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.ADMIN)
  @Post('home-care') upsertHc(@CurrentUser() u: any, @Body() body: UpsertHcDto) { return this.svc.upsertHomeCare(u, body); }
  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.ADMIN)
  @Delete('home-care/:id') delHc(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.deleteHomeCare(u, id); }
}

/**
 * The full approved catalogue of a vertical (lab | radiology | nursing) with this provider's own options per service, and the one write that changes them:
 * offered or not, where (premises / home / both), insurance accepted, price. What the patient lists, filters and detail pages read.
 */
@Controller('provider/services')
@UseInterceptors(StripInternalReviewFieldsInterceptor)
@Roles(UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL)
export class ProviderServiceOffersController {
  constructor(private readonly svc: ProviderServiceOffersService) {}
  @Get(':vertical') list(@CurrentUser() u: any, @Param('vertical') vertical: string, @Query('offered') offered?: string, @Query('search') search?: string) {
    return this.svc.list(u, vertical, { offered: offered === undefined ? undefined : offered === 'true' || offered === '1', search });
  }
  @Put(':vertical/:serviceId') set(@CurrentUser() u: any, @Param('vertical') vertical: string, @Param('serviceId') serviceId: string, @Body() body: ProviderServiceOfferDto) {
    return this.svc.set(u, vertical, serviceId, body);
  }
}

/** Admin view: who offers a service and how (ids and options only), or one provider's choices. */
@Controller('admin/service-offers')
@Roles(UserRole.ADMIN)
export class AdminServiceOffersController {
  constructor(private readonly svc: ProviderServiceOffersService) {}
  @RequirePermissions(Permission.CATALOG_READ)
  @Get(':vertical') view(@Param('vertical') vertical: string, @Query('service_id') serviceId?: string, @Query('provider_account_id') providerAccountId?: string) {
    return this.svc.adminView(vertical, { service_id: serviceId, provider_account_id: providerAccountId });
  }
}

@Controller('provider/zones')
@Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
export class ProviderZonesController {
  constructor(private readonly svc: ServiceCapabilityService) {}
  @Get() list(@CurrentUser() u: any) { return this.svc.listZones(u); }
  @Post() upsert(@CurrentUser() u: any, @Body() body: UpsertDto) { return this.svc.upsertZone(u, body); }
  @Delete(':id') del(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.deleteZone(u, id); }
}

@Controller('provider/schedule-slots')
@Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
export class ProviderScheduleSlotsController {
  constructor(private readonly svc: SchedulingEngineService) {}
  @Get() list(@CurrentUser() u: any) { return this.svc.listSlots(u); }
  @Post() upsert(@CurrentUser() u: any, @Body() body: UpsertDto2) { return this.svc.upsertSlot(u, body); }
  @Delete(':id') del(@CurrentUser() u: any, @Param('id') id: string) { return this.svc.deleteSlot(u, id); }
}

@Controller('provider/score')
@SelfService()
export class ProviderScoreController {
  constructor(private readonly svc: ProviderScoringService) {}
  @Get() me(@CurrentUser() u: any) { return this.svc.getMy(u); }
  @Post('recompute') recompute(@CurrentUser() u: any) {
    if (!isProviderRole(u?.role)) throw new ForbiddenException('provider scope required');
    return this.svc.recompute(u.id);
  }
}

@Controller('admin/matching')
@Roles(UserRole.ADMIN)
export class AdminMatchingController {
  constructor(
    private readonly matching: ProviderMatchingService,
    private readonly assignment: AssignmentStrategyService,
  ) {}
  // Run matching for a request without modifying state
  @RequirePermissions(Permission.FACILITY_READ)
  @Get('preview/:requestId') preview(@CurrentUser() u: any, @Param('requestId') id: string, @Query('limit') limit?: string) {
    return this.matching.matchForRequest(id, parseInt(limit || '10', 10) || 10);
  }
  // Run matching ad-hoc with a custom payload (no DB record created)
  @RequirePermissions(Permission.ORDER_READ)
  @Post('preview') previewAdHoc(@CurrentUser() u: any, @Body() body: PreviewAdHocDto) {
    return this.matching.match({ ...body });
  }
  // Dispatch (run strategy) for an existing unassigned request
  @RequirePermissions(Permission.ORDER_REASSIGN)
  @Post('dispatch/:requestId') dispatch(@CurrentUser() u: any, @Param('requestId') id: string, @Body() body: DispatchDto) {
    return this.assignment.dispatch(id, body?.timeout_seconds || 120);
  }
  // Manual assign
  @RequirePermissions(Permission.ORDER_REASSIGN)
  @Post('assign/:requestId/:providerId') assign(@CurrentUser() u: any, @Param('requestId') rid: string, @Param('providerId') pid: string) {
    return this.assignment.manualAssign(u, rid, pid);
  }
  // List attempts for a request
  @RequirePermissions(Permission.FACILITY_READ)
  @Get('attempts/:requestId') attempts(@CurrentUser() u: any, @Param('requestId') id: string) {
    return this.assignment.listAttempts(u, id);
  }
  // Cron-style expiration sweep
  @RequirePermissions(Permission.OPS_CRONS_RUN)
  @Post('expire-stale') expireStale(@CurrentUser() u: any) {
    return this.assignment.expireStale();
  }
  // ADMIN seed: create a new UNASSIGNED request that triggers matching (real DB record).
  // Intended for testing flow end-to-end while patient-side ordering is not yet built.
  @RequirePermissions(Permission.ORDER_REASSIGN)
  @Post('seed-unassigned') seedUnassigned(@CurrentUser() u: any, @Body() body: SeedUnassignedDto) {
    const b = body as any || {};
    return this.assignment.createAndDispatch({
      type: b.type,
      patient: b.patient || { name: 'Test Patient' },
      payload: b.payload || {},
      summary_ar: b.summary_ar,
      summary_en: b.summary_en,
      amount_total: b.amount_total || 0,
      priority: b.priority,
      scheduled_at: b.scheduled_at ? new Date(b.scheduled_at) : undefined,
      patient_location: b.patient_location,
      strategy: b.strategy,
      timeout_seconds: b.timeout_seconds,
      seeded: true,
    });
  }
}
