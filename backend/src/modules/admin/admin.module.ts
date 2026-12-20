import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BullModule } from '@nestjs/bullmq';
import { AdminController } from './admin.controller';
import { ProviderErasureService } from './provider-erasure.service';
import { SearchModule } from '../search/search.controller';
import { User, UserSchema } from '../../schemas/user.schema';
import { PasskeyCredential, PasskeyCredentialSchema } from '../auth/schemas/passkey-credential.schema';
import { StepUpService } from '../../common/step-up.guard';
import { ReportsExportGuard } from './enterprise/reports-export.guard';
import { ProviderDelta, ProviderDeltaSchema } from '../provider/schemas/provider-delta.schema';
import { AppointmentSchema } from '../../schemas/appointment.schema';
// P5.3: merged from AdminAuthorityModule (authority/ → admin/)
import { AdminAuthorityController } from './authority/admin-authority.module';
import { AdminAuthorityService } from './authority/admin-authority.module';
import { AdminActionLogSchema } from './authority/admin-authority.module';
import { OrderSchema } from '../../schemas/order.schema';
import { LabBookingSchema } from '../../schemas/lab.schema';
import { RadiologyBookingSchema } from '../../schemas/radiology.schema';
// P5.3: merged from AdminCommandCenterModule (command-center/ → admin/)
import { AdminCommandCenterController, AdminCommandCenterService } from './command-center/admin-command-center.module';
import { HomeCareBookingSchema } from '../../schemas/home-care.schema';
import { ProviderProfileSchema } from '../../schemas/provider-profile.schema';
import { SystemEventSchema } from '../events/system-event.schema';
// P5.3: merged from AdminEnterpriseModule (enterprise/ → admin/)
import { MailModule } from '../mail/mail.module';
import { SeoSearchModule } from '../seo-search/seo-search.module';
import { PresenceModule } from '../presence/presence.module';
import { ImpersonationSecurityModule } from '../../common/impersonation-security.module';
import { AdminSecurityController } from './enterprise/admin-security.controller';
import { AdminDisputesController } from './enterprise/admin-disputes.controller';
import { AdminOrdersConsoleController } from './enterprise/admin-orders.controller';
import { OrdersConsoleService } from './enterprise/orders-console.service';
import { AdminFinanceSuiteController } from './enterprise/admin-finance.controller';
import { FinanceSuiteService } from './enterprise/finance-suite.service';
import { AnalyticsSuiteService } from './enterprise/analytics-suite.service';
import { AdminAnalyticsSuiteController, AdminScheduledReportsController } from './enterprise/admin-analytics.controller';
import { AdminReportsController } from './enterprise/admin-reports.controller';
import { AdminSearchController } from './enterprise/admin-search.controller';
import { AdminCrmController, AdminGdprController } from './enterprise/admin-crm.controller';
import { PatientGdprController } from './enterprise/patient-gdpr.controller';
import { AdminSegmentsController } from './enterprise/admin-segments.controller';
import { AdminCouponsController } from './enterprise/admin-coupons.controller';
import { AdminCmsController } from './enterprise/admin-cms.controller';
import { AdminOpsController } from './enterprise/admin-ops.controller';
import { AdminLogsController } from '../logs/admin-logs.controller';
import { AdminMedicalAccessController } from './enterprise/admin-medical-access.controller';
import { ScheduledReportsRunner } from './enterprise/scheduled-reports.runner';
import { AdminCommandCenterV2Controller } from './enterprise/command-center-v2.controller';
import { AdminGovernanceControlsController, PublicContentController } from './enterprise/admin-governance-controls.controller';
import { AdminImpersonationController } from './enterprise/admin-impersonation.controller';
import { AdminAuditService } from './enterprise/audit.service';
import { AdminAuditChainVerifier } from './enterprise/audit-chain.verifier';
// P5.3: merged from AdminGovernanceModule (governance/ → admin/)
import { WorkflowEngineModule } from '../workflow-engine/workflow-engine.module';
import { SystemConfig, SystemConfigSchema } from '../../schemas/system-config.schema';
import { B2BRequest, B2BRequestSchema } from '../../schemas/b2b-request.schema';
import { ProviderCommissionService, ProviderCommissionsController } from './governance/provider-commission.service';
import {
  AdminGovernanceService,
  AdminGovernanceController as GovernanceAdminController,
  CommissionsController,
} from './governance/admin-governance.module';
import { B2BController } from './governance/b2b.controller';
import { SystemConfigController, PublicSystemConfigController } from './governance/system-config.controller';
// P5.3: merged from AdminNotificationCenterModule (notification-center/ → admin/)
import { PushModule } from '../push/push.module';
import {
  AdminNotificationCenterController,
  AdminNotificationCenterService,
} from './notification-center/admin-notification-center.module';
// P5.3: merged from AdminWebCoreModule (web-core/ → admin/)
import { FinanceEngineModule } from '../finance-engine/finance-engine.module';
import { ProviderWithdrawalSchema } from '../provider-ops/provider-ops.module';
import { AnalyticsController } from './web-core/controllers/analytics.controller';
import { FinanceController } from './web-core/controllers/finance.controller';
import { AdminConfigController } from './web-core/controllers/admin-config.controller';
import { AdminGovernanceController as WebCoreGovernanceController } from './web-core/controllers/admin-governance.controller';
import { AdminExtendedOperationsController } from './web-core/controllers/admin-extended-operations.controller';
import { HeatmapData, HeatmapDataSchema } from './web-core/schemas/heatmap-data.schema';
import { CommissionLedger, CommissionLedgerSchema } from './web-core/schemas/commission-ledger.schema';
import { FraudAlert, FraudAlertSchema } from './web-core/schemas/fraud-alert.schema';
import { AuditLog, AuditLogSchema } from './web-core/schemas/audit-log.schema';
import { ProcurementRequest, ProcurementRequestSchema } from './web-core/schemas/procurement-request.schema';
import { Provider, ProviderSchema } from './web-core/schemas/provider.schema';
import { SystemConfigExtended, SystemConfigExtendedSchema } from './web-core/schemas/system-config-extended.schema';
import { AuditIngestController } from './admin-audit-ingest.controller';
import { OpsSecurityModule } from './ops-security/ops-security.module';
import { AdminUrgentAlertsController } from './alerts/admin-urgent-alerts.controller';
import { AdminUrgentAlertsService } from './alerts/admin-urgent-alerts.service';

@Module({
  imports: [
    ImpersonationSecurityModule,
    MailModule,
    OpsSecurityModule,
    SeoSearchModule,
    SearchModule,
    PresenceModule,
    BullModule.registerQueue({ name: 'notifications-delivery' }),
    WorkflowEngineModule,
    FinanceEngineModule,
    PushModule,
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: ProviderDelta.name, schema: ProviderDeltaSchema },
      { name: 'Appointment', schema: AppointmentSchema },
      // P5.3: merged from AdminAuthorityModule
      { name: 'Order', schema: OrderSchema },
      { name: 'LabBooking', schema: LabBookingSchema },
      { name: 'RadiologyBooking', schema: RadiologyBookingSchema },
      { name: 'AdminActionLog', schema: AdminActionLogSchema },
      // P5.3: merged from AdminCommandCenterModule
      { name: 'HomeCareBooking', schema: HomeCareBookingSchema },
      { name: 'ProviderProfile', schema: ProviderProfileSchema },
      { name: 'SystemEvent', schema: SystemEventSchema },
      // P5.3: merged from AdminGovernanceModule
      { name: SystemConfig.name, schema: SystemConfigSchema },
      { name: B2BRequest.name, schema: B2BRequestSchema },
      // P5.3: merged from AdminWebCoreModule
      { name: HeatmapData.name, schema: HeatmapDataSchema },
      { name: CommissionLedger.name, schema: CommissionLedgerSchema },
      { name: FraudAlert.name, schema: FraudAlertSchema },
      { name: AuditLog.name, schema: AuditLogSchema },
      { name: ProcurementRequest.name, schema: ProcurementRequestSchema },
      { name: Provider.name, schema: ProviderSchema },
      { name: SystemConfigExtended.name, schema: SystemConfigExtendedSchema },
      { name: 'ProviderWithdrawal', schema: ProviderWithdrawalSchema },
      // S4-3: ReportsExportGuard needs the passkey model (step-up factor check).
      { name: PasskeyCredential.name, schema: PasskeyCredentialSchema },
    ]),
  ],
  controllers: [
    AdminController,
    // P5.3: merged from AdminAuthorityModule
    AdminAuthorityController,
    // P5.3: merged from AdminCommandCenterModule
    AdminCommandCenterController,
    // P5.3: merged from AdminEnterpriseModule
    AdminSecurityController,
    AdminImpersonationController,
    AdminDisputesController,
    AdminOrdersConsoleController,
    AdminFinanceSuiteController,
    AdminAnalyticsSuiteController,
    AdminScheduledReportsController,
    AdminReportsController,
    AdminSearchController,    AdminCrmController,
    AdminGdprController,
    PatientGdprController,
    AdminSegmentsController,
    AdminCmsController,
    AdminCouponsController,
    AdminOpsController,
    AdminLogsController, // GET admin/logs (20.3); dropped by the P5.3 merge, so the admin system-logs page got 404
    AdminMedicalAccessController, // GET admin/medical-access (PDPL access log); dropped by the same merge
    AdminGovernanceControlsController,
    PublicContentController,
    AdminCommandCenterV2Controller,
    // P5.3: merged from AdminGovernanceModule
    GovernanceAdminController,
    CommissionsController,
    ProviderCommissionsController,
    B2BController,
    SystemConfigController,
    PublicSystemConfigController,
    // P5.3: merged from AdminNotificationCenterModule
    AdminNotificationCenterController,
    // P5.3: merged from AdminWebCoreModule
    AnalyticsController,
    FinanceController,
    AdminConfigController,
    WebCoreGovernanceController,
    AdminExtendedOperationsController,
    AuditIngestController,
    // #1235: urgent admin alerts (bell + inbox + rules)
    AdminUrgentAlertsController,
],
  providers: [
    ProviderCommissionService,
    // issue 1541: the one list of a provider's own rows, used by the user delete and the orphan-profile delete
    ProviderErasureService,
    // P5.3: merged from AdminAuthorityModule
    AdminAuthorityService,
    // P5.3: merged from AdminCommandCenterModule
    AdminCommandCenterService,
    // P5.3: merged from AdminEnterpriseModule
    AdminAuditService,
    // The nightly audit-chain verifier was left behind in the orphaned
    // AdminEnterpriseModule (imported nowhere) when P5.3 merged the rest —
    // its @Cron never fired. Registered here it runs in the worker role.
    AdminAuditChainVerifier,
    OrdersConsoleService,
    FinanceSuiteService,
    AnalyticsSuiteService,
    ScheduledReportsRunner,
    // P5.3: merged from AdminGovernanceModule
    AdminGovernanceService,
    // P5.3: merged from AdminNotificationCenterModule
    AdminNotificationCenterService,
    AdminUrgentAlertsService,
    // S4-3: export gate for AdminReportsController (?format=csv|xlsx).
    StepUpService,
    ReportsExportGuard,
  ],
  exports: [
    AdminAuthorityService,
    AdminNotificationCenterService,
    AdminAuditService,
    OrdersConsoleService,
    FinanceSuiteService,
    AnalyticsSuiteService,
    AdminGovernanceService,
  ],
})
export class AdminModule {}
