import { Controller, Get, Post, Body, UseGuards, Delete, Param } from '@nestjs/common';
import { BansService } from './bans.service';
import { JwtAuthGuard, Roles, CurrentUser } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { IsString, IsEnum, IsOptional, IsDateString } from 'class-validator';

import { Permission, RequirePermissions } from '../../common/permissions';
class CreateBanDto {
  @IsEnum(['ip', 'device']) type: 'ip' | 'device';
  @IsString() value: string;
  @IsOptional() @IsString() reason?: string;
  @IsOptional() @IsDateString() expires_at?: Date;
}

@Controller('bans')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
export class BansController {
  constructor(private bansService: BansService) {}

  @RequirePermissions(Permission.USER_EDIT)
  @Post()
  ban(@CurrentUser('id') adminId: string, @Body() dto: CreateBanDto) {
    return this.bansService.ban(adminId, dto.type, dto.value, dto.reason, dto.expires_at);
  }

  @RequirePermissions(Permission.USER_EDIT)
  @Delete(':type/:value')
  unban(@Param('type') type: 'ip' | 'device', @Param('value') value: string) {
    // ADMIN F-6: the type is required — a value-only unban lifted every ban
    // type sharing the value string. No in-repo client called the old shape.
    return this.bansService.unban(type, value);
  }

  @RequirePermissions(Permission.USER_READ)
  @Get()
  getBans() {
    return this.bansService.getBans();
  }
}
