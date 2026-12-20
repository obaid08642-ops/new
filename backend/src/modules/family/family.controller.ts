import { JwtAuthGuard, NoGuestsGuard, SelfService } from '../../common/auth.guard';
import { AddEventDto, CreateDependantDto, CreateDto, InviteDto, JoinDto, SetRelationDto, SetContractPermissionsDto, SetPermissionsDto, RequestPermissionsDto, RespondPermissionDto} from './family.dto';
import {
  Body, Controller, Delete, Get, Param, Patch, Post, Put, Req, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { FamilyService } from './family.service';
import { Throttle } from '@nestjs/throttler';

@UseGuards(JwtAuthGuard, NoGuestsGuard)
@Controller('family')
@SelfService()
export class FamilyController {
  constructor(private readonly familyService: FamilyService) {}

  private authenticatedUserId(req: any): string {
    const userId = req?.user?.id;
    if (typeof userId !== 'string' || userId.trim().length === 0) {
      throw new UnauthorizedException('authenticated_user_required');
    }
    return userId;
  }

  // ── Dependants (PT-03): a minor with no account, managed by the guardian who adds them ─────────────
  @Post('dependants')
  addDependant(@Req() req: any, @Body() body: CreateDependantDto) {
    return this.familyService.addDependant(this.authenticatedUserId(req), body);
  }

  @Get('dependants')
  listDependants(@Req() req: any) {
    return this.familyService.listDependants(this.authenticatedUserId(req));
  }

  @Delete('dependants/:id')
  removeDependant(@Req() req: any, @Param('id') id: string) {
    return this.familyService.removeDependant(this.authenticatedUserId(req), id);
  }

  // ── Group Management ───────────────────────────────────────────────────────
  @Post('create')
  create(@Req() req: any, @Body() body: CreateDto) {
    return this.familyService.createGroup(this.authenticatedUserId(req), body.name);
  }

  @Get('my-group')
  myGroup(@Req() req: any) {
    return this.familyService.getMyGroup(this.authenticatedUserId(req));
  }

  /**
   * With a channel (email) the invite is sent there and the code is not in the answer. Without one (issue 694: the apps'
   * "invite code" tab and its QR), the group owner gets the group's own code, valid 24 hours (generateInvite: owner only).
   */
  @Post('invite')
  invite(@Req() req: any, @Body() body: InviteDto) {
    const userId = this.authenticatedUserId(req);
    if (!body?.channel) return this.familyService.generateInvite(userId);
    return this.familyService.sendInvite(userId, body.channel, body.target as string);
  }

  // F-09: invite-code guessing must be expensive — 5 attempts/minute per caller,
  // on top of the service-side per-user lockout after repeated failures.
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('join')
  join(@Req() req: any, @Body() body: JoinDto) {
    return this.familyService.joinGroup(this.authenticatedUserId(req), body.invite_code, body.display_name, body.relation, body.relation_code);
  }

  @Post('leave')
  leave(@Req() req: any) {
    return this.familyService.leaveGroup(this.authenticatedUserId(req));
  }

  @Patch('member/:userId/relation')
  setRelation(@Req() req: any, @Param('userId') targetUserId: string, @Body() body: SetRelationDto) {
    return this.familyService.updateMemberRelation(this.authenticatedUserId(req), targetUserId, body.relation, body.relation_code);
  }

  @Patch('members/:memberId/permissions')
  setContractPermissions(@Req() req: any, @Param('memberId') targetUserId: string, @Body() body: SetContractPermissionsDto) {
    return this.familyService.setMemberPermissions(this.authenticatedUserId(req), targetUserId, body?.scopes || []);
  }

  @Patch('member/:userId/permissions')
  setPermissions(@Req() req: any, @Param('userId') targetUserId: string, @Body() body: SetPermissionsDto) {
    return this.familyService.setMemberPermissions(this.authenticatedUserId(req), targetUserId, body.permissions);
  }

  @Get('member-records/:userId')
  getMemberRecords(@Req() req: any, @Param('userId') targetUserId: string) {
    return this.familyService.getMemberRecords(this.authenticatedUserId(req), targetUserId);
  }

  @Delete('members/:memberId')
  removeContractMember(@Req() req: any, @Param('memberId') targetUserId: string) {
    return this.familyService.removeMember(this.authenticatedUserId(req), targetUserId);
  }

  @Delete('remove-member/:userId')
  removeMember(@Req() req: any, @Param('userId') targetUserId: string) {
    return this.familyService.removeMember(this.authenticatedUserId(req), targetUserId);
  }

  @Get('my-group/members')
  contractMembers(@Req() req: any) {
    return this.familyService.listMembersContract(this.authenticatedUserId(req));
  }

  @Get('members')
  listMembers(@Req() req: any) {
    return this.familyService.listMembers(this.authenticatedUserId(req));
  }

  @Get('member-health/:userId')
  getMemberHealth(@Req() req: any, @Param('userId') targetUserId: string) {
    return this.familyService.getMemberHealth(this.authenticatedUserId(req), targetUserId);
  }

  @Get('emergency-contacts')
  emergencyContacts(@Req() req: any) {
    return this.familyService.getEmergencyContacts(this.authenticatedUserId(req));
  }

  // ── Shared Calendar ────────────────────────────────────────────────────────
  @Post('calendar/event')
  addEvent(@Req() req: any, @Body() body: AddEventDto) {
    return this.familyService.addCalendarEvent(this.authenticatedUserId(req), body);
  }

  @Get('calendar')
  getCalendar(@Req() req: any) {
    return this.familyService.getCalendarEvents(this.authenticatedUserId(req));
  }

  @Delete('calendar/event/:eventId')
  deleteEvent(@Req() req: any, @Param('eventId') eventId: string) {
    return this.familyService.deleteCalendarEvent(this.authenticatedUserId(req), eventId);
  }

  // ── Permissions ────────────────────────────────────────────────────────────
  @Post('permissions/request')
  requestPermissions(@Req() req: any, @Body() body: RequestPermissionsDto) {
    return this.familyService.requestPermissions(this.authenticatedUserId(req), body.target_member_id, body.permissions);
  }

  @Get('permissions/pending')
  pendingRequests(@Req() req: any) {
    return this.familyService.getPendingPermissionRequests(this.authenticatedUserId(req));
  }

  @Put('permissions/respond/:requestId')
  respondPermission(
    @Req() req: any,
    @Param('requestId') requestId: string,
    @Body() body: RespondPermissionDto,
  ) {
    return this.familyService.respondPermission(
      this.authenticatedUserId(req), requestId, body.decision, body.note, body.permissions,
    );
  }
}
