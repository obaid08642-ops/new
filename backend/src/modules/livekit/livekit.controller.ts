import { PROVIDER_ROLES } from '../../common/enums';
import { Controller, Post, Get, Param, Body, Query, Req, UseGuards } from '@nestjs/common';
import { Roles, SelfService, Public, JwtAuthGuard, CurrentUser } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { LiveKitService } from './livekit.service';
import { PingPatientDto, MarkNoShowDto, InitiateCallDto, SaveMetricsDto, MuteParticipantDto, FallbackDto, MediaPathDto, JoinCallDto } from './livekit.dto';

import { Permission, RequirePermissions } from '../../common/permissions';
@Controller('calls')
@UseGuards(JwtAuthGuard)
export class LiveKitController {

  // ===== NABD PROVIDER BLUEPRINT: PHASE 2 (TELEHEALTH & VIRTUAL ROOM) =====

  @Roles(...PROVIDER_ROLES, 'provider', UserRole.ADMIN) // provider screens only: a patient gets 403 (provider-app audit)
  @Get('provider/waiting-room')
  getWaitingRoom(@CurrentUser() u: any, @Query('service_type') serviceType?: string) {
    return this.svc.getProviderWaitingRoom(u.id, serviceType);
  }

  @Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
  @Post('provider/ping-patient')
  pingPatient(@CurrentUser() u: any, @Body() body: PingPatientDto) {
    return this.svc.pingPatient(u.id, body.patient_id);
  }

  @Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
  @Post('provider/no-show')
  markNoShow(@CurrentUser() u: any, @Body() body: MarkNoShowDto) {
    return this.svc.markNoShow(u.id, body.appointment_id);
  }

  constructor(private readonly svc: LiveKitService) {}
  
  
  @Public()
  @Post('webhook')
  async webhook(@Body() body: Record<string, unknown>, @Req() req: any) {
    return this.svc.handleWebhook(body, req?.headers?.authorization, req?.rawBody);
  }

  @SelfService()
  @Post('initiate')
  initiateCall(
    @CurrentUser() u: any,
    @Body() body: InitiateCallDto,
  ) {
    const bookingId = body.booking_id || body.appointmentId;
    return this.svc.initiateCall(u.id, u.name || u.id, body.callee_id || '', body.call_type || 'video', bookingId, body.supports_p2p === true);
  }

  @SelfService()
  @Post(':sessionId/join')
  joinCall(@CurrentUser() u: any, @Param('sessionId') sessionId: string, @Body() body: JoinCallDto) {
    return this.svc.joinCall(sessionId, u.id, u.name || u.id, body?.supports_p2p === true);
  }

  @SelfService()
  @Post(':sessionId/end')
  endCall(@CurrentUser() u: any, @Param('sessionId') sessionId: string) {
    return this.svc.endCall(sessionId, u.id);
  }

  @SelfService()
  @Post(':sessionId/reject')
  rejectCall(@CurrentUser() u: any, @Param('sessionId') sessionId: string) {
    return this.svc.rejectCall(sessionId, u.id);
  }

  @SelfService()
  @Post(':sessionId/fallback')
  fallback(@CurrentUser() u: any, @Param('sessionId') sessionId: string, @Body() body: FallbackDto) {
    return this.svc.fallbackToLiveKit(sessionId, u.id, body.reason);
  }

  @SelfService()
  @Post(':sessionId/path')
  path(@CurrentUser() u: any, @Param('sessionId') sessionId: string, @Body() body: MediaPathDto) {
    return this.svc.reportPath(sessionId, u.id, body.path, body.relayed_bytes);
  }

  @SelfService()
  @Post(':sessionId/metrics')
  saveMetrics(
    @CurrentUser() u: any,
    @Param('sessionId') sessionId: string,
    @Body() body: SaveMetricsDto
  ) {
    return this.svc.saveMetrics(sessionId, u.id, body.metrics);
  }

  @Get('history')
  history(@CurrentUser() u: any, @Query('page') page = 1, @Query('limit') limit = 20) {
    return this.svc.getCallHistory(u.id, +page, +limit);
  }

  @Get('sessions/:sessionId')
  getSession(@CurrentUser() u: any, @Param('sessionId') sessionId: string) {
    return this.svc.getSessionById(sessionId, u.id);
  }

  @RequirePermissions(Permission.SUPPORT_MANAGE)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/rooms')
  getRooms() {
    return this.svc.getActiveRooms();
  }

  @RequirePermissions(Permission.ANALYTICS_READ)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/analytics')
  getAnalytics() {
    return this.svc.getCallAnalytics();
  }

  @RequirePermissions(Permission.SUPPORT_MANAGE)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/rooms/:roomName/participants')
  getParticipants(@Param('roomName') roomName: string) {
    return this.svc.getRoomParticipants(roomName);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequirePermissions(Permission.SUPPORT_MANAGE)
  @Post('admin/rooms/:roomName/mute/:participantId')
  muteParticipant(
    @Param('roomName') roomName: string,
    @Param('participantId') pid: string,
    @Body() body: MuteParticipantDto,
  ) {
    return this.svc.muteParticipant(roomName, pid, body.muted);
  }

  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequirePermissions(Permission.SUPPORT_MANAGE)
  @Post('admin/rooms/:roomName/remove/:participantId')
  removeParticipant(@Param('roomName') roomName: string, @Param('participantId') pid: string) {
    return this.svc.removeParticipant(roomName, pid);
  }
}
