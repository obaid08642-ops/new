import { Module, Global } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import type { StringValue } from 'ms';
import { UsersModule } from '../users/users.module';
import { PushModule } from '../push/push.module';
import { PresenceModule } from '../presence/presence.module';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { PasskeyService } from './passkey.service';
import { PasskeyController } from './passkey.controller';
import { PasskeyCredential, PasskeyCredentialSchema } from './schemas/passkey-credential.schema';
import { TrustedDevice, TrustedDeviceSchema } from './schemas/trusted-device.schema';
import { DeviceTrustService } from './device-trust.service';
import { AdminDeviceService } from './admin-device.service';
import { AdminDeviceApprovalService } from './admin-device-approval.service';
import { MailModule } from '../mail/mail.module';
import { AdminSessionService } from './admin-session.service';
import { AdminRecoveryService } from './admin-recovery.service';
import { AdminRecoveryController } from './admin-recovery.controller';
import { AdminDevicesController } from './admin-devices.controller';
import { StepUpController } from './step-up.controller';
import { StepUpService, StepUpGuard } from '../../common/step-up.guard';
import { User, UserSchema } from '../../schemas/user.schema';
import { PatientProfile, PatientProfileSchema } from '../../schemas/patient-profile.schema';
import { ProviderProfile, ProviderProfileSchema } from '../../schemas/provider-profile.schema';
import { JwtAuthGuard } from '../../common/auth.guard';
import { PatientProfileRepository } from "./repositories/patientprofile.repository";
import { UserRepository } from "./repositories/user.repository";
import { GuestService } from './guest.service';
import { GuestLifecycleService } from './guest-lifecycle.service';
import { AccountLinkingService } from './account-linking.service';
import { CheckoutContactService } from './checkout-contact.service';
import { GuestCapabilityGuard, GuestPermissionMatrixService } from './permission-matrix.service';
import { OTP_CHANNEL_ADAPTERS } from './otp-channel';
import { GuestChatListInterceptor, GuestPolicyGuard } from './guest-policy';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      useFactory: () => {
        const secret = process.env.JWT_SECRET;
        if (!secret) throw new Error('FATAL: JWT_SECRET must be configured');
        if (process.env.NODE_ENV === 'production' && secret.length < 32) throw new Error('FATAL: JWT_SECRET must be at least 32 characters in production');
        return {
          secret,
          signOptions: { expiresIn: (process.env.JWT_EXPIRES_IN || '1h') as StringValue },
        };
      },
    }),
    PushModule,
    UsersModule,
    PresenceModule,
    MailModule,
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: PatientProfile.name, schema: PatientProfileSchema },
      { name: ProviderProfile.name, schema: ProviderProfileSchema },
      { name: PasskeyCredential.name, schema: PasskeyCredentialSchema },
      { name: TrustedDevice.name, schema: TrustedDeviceSchema },
    ]),
  ],
  controllers: [AuthController, PasskeyController, AdminDevicesController, AdminRecoveryController, StepUpController],
  providers: [AuthService, PasskeyService, DeviceTrustService, AdminDeviceService, AdminDeviceApprovalService, AdminSessionService, AdminRecoveryService, StepUpService, StepUpGuard, JwtAuthGuard, GuestService, GuestLifecycleService, AccountLinkingService, CheckoutContactService, GuestPermissionMatrixService, GuestCapabilityGuard, GuestPolicyGuard, GuestChatListInterceptor, { provide: OTP_CHANNEL_ADAPTERS, useValue: [] }, { provide: 'PatientProfileRepository', useClass: PatientProfileRepository }, { provide: 'UserRepository', useClass: UserRepository }],
  exports: [AuthService, JwtModule, JwtAuthGuard, MongooseModule, DeviceTrustService, AdminSessionService, GuestService, GuestLifecycleService, AccountLinkingService, CheckoutContactService, GuestPermissionMatrixService, GuestCapabilityGuard, GuestPolicyGuard, GuestChatListInterceptor],
})
export class AuthModule {}
