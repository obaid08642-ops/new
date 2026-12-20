import { clientIp } from '../../common/client-ip';
import { Body, Controller, Delete, ForbiddenException, Get, Param, Post, Req, Res, UseGuards, BadRequestException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { PasskeyService } from './passkey.service';
import { PasskeyEnrollVerifyDto, PasskeyLoginVerifyDto } from './auth.dto';
import { JwtAuthGuard, Public, CurrentUser, SelfService } from '../../common/auth.guard';
import { StepUpService } from '../../common/step-up.guard';

/**
 * Passkey management (enrollment) + passkey login verification.
 * NOTE: there is intentionally NO public "start login challenge" route here —
 * login challenges are issued exclusively by POST /auth/login after the
 * password has been verified (strict two-step ordering, no bypass).
 */
@Controller('auth/passkey')
@SelfService()
@UseGuards(JwtAuthGuard)
export class PasskeyController {
  constructor(private auth: AuthService, private passkeys: PasskeyService, private stepUp: StepUpService) {}

  /**
   * SEC-1: passkey enrol/remove never run on the session alone.
   * - A credential already exists: a FRESH step-up assertion is required —
   *   the same single-use, action-bound token @StepUp() routes demand
   *   (StepUpGuard itself is untouched; it cannot gate these routes
   *   unconditionally because it refuses unenrolled accounts, which would
   *   deadlock first enrolment). A stolen session therefore cannot enrol an
   *   attacker key or delete the owner's keys.
   * - No credential yet (bootstrap): the session must carry the bootstrap
   *   proof left by the password+OTP (or password+trusted-device) login.
   */
  private async assertManageAllowed(user: any, req: Request, existing: number) {
    if (existing === 0) {
      await this.auth.assertPasskeyBootstrapProof(user.id);
      return;
    }
    const token = req?.headers?.['x-step-up-token'];
    if (!token) throw new ForbiddenException('step_up_required');
    const action = `${String(req.method || '').toUpperCase()}:${String((req as any).path || '')}`;
    if (!(await this.stepUp.verify(user.id, action, String(token)))) {
      throw new ForbiddenException('step_up_invalid');
    }
  }

  @Get('eligibility')
  eligibility(@CurrentUser() user: any) {
    return this.passkeys.isEligible(user);
  }

  @Post('enroll/options')
  async enrollOptions(@CurrentUser() user: any, @Req() req: Request) {
    const existing = await this.passkeys.countCredentials(user.id);
    await this.assertManageAllowed(user, req, existing);
    return this.passkeys.startEnrollment(user, existing > 0);
  }

  @Post('enroll/verify')
  async enrollVerify(@CurrentUser() user: any, @Body() body: PasskeyEnrollVerifyDto, @Req() req: Request) {
    if (!body?.response) throw new BadRequestException('response_required');
    const existing = await this.passkeys.countCredentials(user.id);
    await this.assertManageAllowed(user, req, existing);
    const result = await this.passkeys.finishEnrollment(user, body.response, body.device_name, existing > 0);
    if (existing === 0) await this.auth.consumePasskeyBootstrapProof(user.id);
    return result;
  }

  @Get('devices')
  async devices(@CurrentUser() user: any) {
    await this.passkeys.assertEnrollmentAllowed(user);
    return this.passkeys.listCredentials(user.id);
  }

  @Delete('devices/:credentialId')
  async remove(@CurrentUser() user: any, @Param('credentialId') credentialId: string, @Req() req: Request) {
    await this.passkeys.assertEnrollmentAllowed(user, true);
    const existing = await this.passkeys.countCredentials(user.id);
    await this.assertManageAllowed(user, req, existing);
    return this.passkeys.removeCredential(user.id, credentialId);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } }) // same anti brute-force budget as /auth/login
  @Post('login/verify')
  async loginVerify(@Body() body: PasskeyLoginVerifyDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!body?.identifier || !body?.response) throw new BadRequestException('identifier_and_response_required');
    const result = await this.auth.completePasskeyLogin(body.identifier, body.response, {
      ua: req.headers['user-agent'],
      ip: clientIp(req),
      deviceId: body.device_id,
      deviceName: body.device_name,
    });
    if (result && result.device_token) {
      res.cookie('nabd_admin_device', result.device_token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/',
        maxAge: 90 * 24 * 60 * 60 * 1000, // 90 days
      });
    }
    if (result && result.token) {
      res.cookie('nabd_admin_token', result.token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/',
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      });
    }
    return result;
  }
}
