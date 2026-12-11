
import { Module, MiddlewareConsumer, NestModule } from '@nestjs/common';
import { SentryModule } from '@sentry/nestjs/setup';
import { LiveKitModule } from './modules/livekit/livekit.module';
import { CoturnModule } from './modules/coturn/coturn.module';
import { RedisModule } from './modules/redis/redis.module';
import { MailModule } from './modules/mail/mail.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { NewsletterModule } from './modules/newsletter/newsletter.module';
import { ApiSecurityModule } from './modules/api-security/api-security.module';
import { DeviceTrustModule } from './modules/device-trust/device-trust.module';
import { SeoSearchModule } from './modules/seo-search/seo-search.module';
import { DeferredLinksModule } from './modules/deferred-links/deferred-links.module';
import { LocationModule } from './modules/location/location.module';
import { GeoModule } from './modules/geo/geo.module';
import { SearchIntentModule } from './modules/search-intent/search-intent.module';
import { SearchModule } from './modules/search/search.controller';
import { EntityGraphModule } from './modules/entity-graph/entity-graph.module';
import { McpModule } from './modules/mcp/mcp.module';
import { AgentOAuthModule } from './modules/agent-oauth/agent-oauth.module';
import { AiCommerceModule } from './modules/ai-commerce/ai-commerce.module';
import { LegalModule } from './modules/legal/legal.module';
import { RatingsModule } from './modules/ratings/ratings.module';
import { ProviderPayoutsController } from './modules/payouts/provider-payouts.controller';
import { PresenceModule } from './modules/presence/presence.module';
import { OpsModule } from './modules/ops/ops.module';
import { FeatureFlagsModule } from './modules/feature-flags/feature-flags.module';
import { MarketsModule } from './modules/markets/markets.module';
import { MediaModule } from './modules/media/media.module';
import { ModuleSwitchesModule } from './modules/module-switches/module-switches.module';
import { KillSwitchesModule } from './modules/kill-switches/kill-switches.module';
import { MoyasarModule } from './modules/moyasar/moyasar.module';
import { FinanceEngineModule } from './modules/finance-engine/finance-engine.module';
import { ConfigModule } from '@nestjs/config';
import { validateEnvironment } from './config/env.validation';
import { MongooseModule } from '@nestjs/mongoose';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ThrottlerModule } from '@nestjs/throttler';
import { RateLimitAuditGuard } from './modules/admin/ops-security/rate-limit-audit.guard'; // D-34: 429s counted for the ops page
import { RedisThrottlerStorage } from './modules/redis/throttler-redis.storage';
import { backgroundImports, backgroundProviders } from './common/process-role';
import { WorkerHeartbeatService } from './common/worker-heartbeat.service';
import { BullModule } from '@nestjs/bullmq';
import { ProviderAgreementGuard } from './modules/legal/provider-agreement';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { GracefulDrain } from './common/graceful-drain';
import { LoadSheddingGuard } from './common/load-shedding.guard';
import { AdmissionMiddleware } from './common/admission';
import { RouteTimeoutInterceptor } from './common/route-timeout.interceptor';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PrescriptionsModule } from './modules/prescriptions/prescriptions.module';
import { MedicinesModule } from './modules/medicines/medicines.module';
import { EmergencyModule } from './modules/emergency/emergency.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { I18nCoreModule } from './modules/i18n/i18n.module';
import { AiModule } from './modules/ai/ai.module';
import { ScannerModule } from './modules/scanner/scanner.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PriceAlertsModule } from './modules/price-alerts/price-alerts.module';
import { CatalogueInterestModule } from './modules/catalogue-interest/catalogue-interest.module';
import { EventsModule } from './modules/events/events.module';
import { DbIntegrityModule } from './modules/db-integrity/db-integrity.module';
import { DurableEventsModule } from './modules/durable-events/durable-events.module';
import { FinanceIntegrityModule } from './modules/finance-integrity/finance-integrity.module';
import { SeedModule } from './modules/seed/seed.module';
import { CareModule } from './modules/care/care.module';
import { LabsModule } from './modules/labs/labs.module';
import { OrderingModule } from './modules/ordering/ordering.module';
import { HomeCareModule } from './modules/home-care/home-care.module';
import { RefundPolicyModule } from './modules/refund-policy/refund-policy.module';
import { HealthModule } from './modules/health/health.module';
import { MedicalProgramsModule } from './modules/medical-programs/medical-programs.module';
import { SupportModule } from './modules/support/support.module';
import { CustomServicesModule } from './modules/custom-services/custom-services.module';
import { MedicalProfileModule } from './modules/medical-profile/medical-profile.module';
import { TimelineModule } from './modules/timeline/timeline.module';
import { RadiologyModule } from './modules/radiology/radiology.module';
import { MedicalReportsModule } from './modules/medical-reports/medical-reports.module';
import { SickLeaveModule } from './modules/sick-leave/sick-leave.module';
import { ProviderModule } from './modules/provider/provider.module';
import { MedicalOrdersModule } from './modules/medical-orders/medical-orders.module';
import { InstantConsultationModule } from './modules/instant-consultation/instant-consultation.module';
import { PharmacyModule } from './modules/pharmacy/pharmacy.module';
import { StorageModule } from './modules/storage/storage.module';
import { ServiceCatalogModule } from './modules/service-catalog/service-catalog.module';
import { CartModule } from './modules/cart/cart.module';

function bullRedisConnection() {
  const configuredUrl = process.env.REDIS_URL ? new URL(process.env.REDIS_URL) : undefined;
  return {
    host: configuredUrl?.hostname || process.env.REDIS_HOST || 'localhost',
    port: Number(configuredUrl?.port || process.env.REDIS_PORT || '6379'),
    password: configuredUrl?.password ? decodeURIComponent(configuredUrl.password) : (process.env.REDIS_PASSWORD || undefined),
    ...(configuredUrl?.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}
import { ProviderOnboardingModule } from './modules/provider-onboarding/provider-onboarding.module';
import { UnifiedBookingsModule } from './modules/unified-bookings/unified-bookings.module';
import { WorkflowEngineModule } from './modules/workflow-engine/workflow-engine.module';
import { ProviderJobsModule } from './modules/provider-jobs/provider-jobs.module';
import { BusinessRulesModule } from './modules/business-rules/business-rules.module';
import { BansModule } from './modules/bans/bans.module';
import { BansMiddleware } from './modules/bans/bans.middleware';
import { ConsistencyModule } from './modules/consistency/consistency.module';
import { EventReliabilityModule } from './modules/event-reliability/event-reliability.module';
import { OperationsSafetyModule } from './modules/operations-safety/operations-safety.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { SlotLocksModule } from './modules/slot-locks/slot-locks.module';
import { PushModule } from './modules/push/push.module';
import { SecurityModule } from './modules/security/security.module';
import { RiskModule } from './modules/risk/risk.module';
import { RealtimeSseModule } from './modules/realtime/realtime.sse';
import { ProviderOpsModule } from './modules/provider-ops/provider-ops.module';
import { PatientUxModule } from './modules/patient-ux/patient-ux.module';
import { ChatModule } from './modules/chat/chat.module';
import { HospitalStaffModule } from './modules/hospital-staff/hospital-staff.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { ClientConfigModule } from './modules/config/config.module';
import { ExportModule } from './modules/export/export.module';
import { InsuranceModule } from './modules/insurance/insurance.module';
import { ApprovalWorkflowModule } from './modules/approval-workflow/approval-workflow.module';
import { RecruitmentModule } from './modules/recruitment/recruitment.module';
import { FamilyModule } from './modules/family/family.module';
import { LoyaltyModule } from './modules/loyalty/loyalty.module';
import { ReferralModule } from './modules/referral/referral.module';
import { FacilityOpsModule } from './modules/facility-ops/facility-ops.module';
import { ProviderProductionModule } from './modules/provider-production/provider-production.module';
import { ImpersonationSessionService } from './common/impersonation-session.service';
import { CommonModule } from './common/common.module';
import { GuestChatListInterceptor, GuestPolicyGuard } from './modules/auth/guest-policy';
import { PdplComplianceModule } from './common/pdpl-compliance.module';
import { HealthController } from './health.controller';
import { HealthDashboardController } from './modules/health/health-dashboard.controller';
import { JwtAuthGuard } from './common/auth.guard';
import { AccountMarketGuard } from './modules/markets/account-market.guard';
import { AuditLogInterceptor } from './common/audit-log.interceptor';
import { IdempotencyInterceptor } from './common/idempotency.interceptor';
import { AdaptiveConcurrencyInterceptor } from './common/adaptive-concurrency.interceptor';
import { CacheControlInterceptor } from './common/cache-control.interceptor';

import { MaternityModule } from './modules/maternity/maternity.module';
import { NabdExtensionsModule } from './modules/nabd-extensions/nabd-extensions.module';
import { NutritionModule } from './modules/nutrition/nutrition.module';
import { MentalHealthModule } from './modules/mental-health/mental-health.module';
import { ReturnsModule } from './modules/returns/returns.module';
import { AdminModule } from './modules/admin/admin.module';
import { HospitalModule } from './modules/hospital/hospital.module';
import { HomeModule } from './modules/home/home.module';
import { SystemHealthModule } from './modules/system-health/system-health.module';
import { CompatModule } from './modules/compat/compat.module';
import { AdminSpaModule } from './modules/compat/admin-spa.module';
import { CatalogsModule } from './modules/catalogs/catalogs.module';
import { InsuranceEngineModule } from './modules/insurance-engine/insurance-engine.module';
import { QuotesModule } from './modules/quotes/quotes.module';
import { BillingModule } from './modules/billing/billing.module';
import { ArticlesModule } from './modules/articles/articles.module';

import { CorrelationMiddleware } from './common/correlation.middleware';
import { AppVersionMiddleware } from './common/app-version.middleware';
import { RequestMetaMiddleware } from './common/request-meta';
import { ObservabilityModule } from './modules/observability/observability.module';
import { LogsModule } from './modules/logs/logs.module';
import { RumModule } from './modules/rum/rum.module';
import { DoctorsModule } from './modules/doctors/doctors.module';
import { WriteGuard } from './common/write-guard';
import { AdminGateGuard } from './common/admin-gate.guard';
import { StepUpGuard, StepUpService } from './common/step-up.guard';
import { ProductRankingModule } from './modules/product-ranking/product-ranking.module';
import { CatalogueRankingModule } from './modules/catalogue-ranking/catalogue-ranking.module';
import { CatalogCqrsModule } from './modules/catalog-cqrs/catalog-cqrs.module';
import { mongoDirectConnection } from './common/database/mongo-uri';
import { mongoConnectionOptions } from './common/database/mongo-options';
import { MongoSelfHealService } from './common/database/mongo-selfheal.service';

@Module({
  imports: [
    // M8: registered before DoctorsModule so /doctors/instant-requests is not read as /doctors/:id
    InstantConsultationModule,
    CommonModule,
    // 16.9: field-level encryption for health data + the medical access log.
    PdplComplianceModule,
    SentryModule.forRoot(),
    HomeModule,
    HospitalModule,
    LiveKitModule,
    CoturnModule,
    RedisModule,
    MailModule,
    AnalyticsModule,
    NewsletterModule,
    ApiSecurityModule,
    DeviceTrustModule,
    SeoSearchModule,
    DeferredLinksModule,
    LocationModule,
    GeoModule,
    SearchIntentModule,
    SearchModule,
    EntityGraphModule,
    McpModule,
    AgentOAuthModule,
    AiCommerceModule,
    LegalModule,
    RatingsModule,
    PresenceModule,
    OpsModule,
    FeatureFlagsModule,
    MarketsModule,
    MediaModule,
    ModuleSwitchesModule,
    KillSwitchesModule,
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    MongooseModule.forRootAsync({
      useFactory: () => ({
        ...mongoConnectionOptions(),
        connectionFactory: (connection) => {
          connection.plugin(require('./common/database/audit.plugin').AuditPlugin);
          // M-01 (finding D-3): runtime market_id stamping on the market-scoped collections. stampOnly = the
          // plugin's read guard stays OFF here; each family turns it on in its own market-chain slice (M-02..M-05).
          connection.plugin(require('./modules/markets/market-scope').marketScopePlugin, { stampOnly: true });
          return connection;
        },
      }),
    }),
    BullModule.forRoot({
      connection: bullRedisConnection(),
    }),
    EventEmitterModule.forRoot({ wildcard: true, maxListeners: 50 }),
    // P14.26: cron jobs run only in the worker role (or `all`), never once per API cluster worker
    ...backgroundImports(),
    ThrottlerModule.forRootAsync({
      inject: [RedisThrottlerStorage],
      useFactory: (storage: RedisThrottlerStorage) => ({
        storage,
        throttlers: [
          {
            ttl: 60_000,
            limit: process.env.THROTTLER_LIMIT ? parseInt(process.env.THROTTLER_LIMIT, 10) : 200,
          },
        ],
      }),
    }),
    ObservabilityModule,
    LogsModule,
    RumModule,
    I18nCoreModule,
    AuthModule,
    UsersModule,
    MedicinesModule,
    PrescriptionsModule,
    OrdersModule,
    EmergencyModule,
    AiModule,
    ScannerModule,
    NotificationsModule,
    PriceAlertsModule,
    CatalogueInterestModule,
    EventsModule,
    DbIntegrityModule,
    DurableEventsModule,
    FinanceIntegrityModule,
    RealtimeModule,
    SeedModule,
    CareModule,
    DoctorsModule,
    LabsModule,
    OrderingModule,
    HealthModule,
    MedicalProgramsModule,
    SystemHealthModule,
    SupportModule,
    CustomServicesModule,
    MedicalProfileModule,
    TimelineModule,
    RadiologyModule,
    MedicalReportsModule,
    SickLeaveModule,
    StorageModule,
    ProviderModule,
    MedicalOrdersModule,
    PharmacyModule,
    ServiceCatalogModule,
    CartModule,
    ProductRankingModule,
    CatalogueRankingModule,
    ProviderOnboardingModule,
    UnifiedBookingsModule,
    WorkflowEngineModule,
    ProviderJobsModule,
    BusinessRulesModule,
    ConsistencyModule,
    EventReliabilityModule,
    OperationsSafetyModule,
    PaymentsModule,
    MoyasarModule,
    FinanceEngineModule,
    SlotLocksModule,
    PushModule,
    RiskModule,
    SecurityModule,
    RealtimeSseModule,
    ProviderOpsModule,
    PatientUxModule,
    ChatModule,
    HospitalStaffModule,
    WebhooksModule,
    ClientConfigModule,
    ExportModule,
    InsuranceModule,
    ApprovalWorkflowModule,
    RecruitmentModule,
    FamilyModule,
    LoyaltyModule,
    ReferralModule,
    FacilityOpsModule,
    ProviderProductionModule,
    MaternityModule,
    NabdExtensionsModule,
    NutritionModule,
    MentalHealthModule,
    ReturnsModule,
    BansModule,
    HomeCareModule,
    RefundPolicyModule,
    BillingModule,
    ArticlesModule,
    InsuranceEngineModule,
    QuotesModule,
    AdminModule,
    CompatModule, // gap-fill endpoints from the screen↔API wiring audit — registered last
    AdminSpaModule, // admin console SPA REST surface (top-level paths, admin-role guarded)
    CatalogsModule, // unified central catalogs (insurance/labs/radiology/nursing) — single source
    CatalogCqrsModule,
  ],
  controllers: [HealthController, HealthDashboardController, ProviderPayoutsController],
  providers: [
    GracefulDrain,
    MongoSelfHealService,   // 2026-11-01: exits when the Mongo connection stays unusable while mongod answers (restart policy brings the process back)
    ImpersonationSessionService,
    ...backgroundProviders([WorkerHeartbeatService]),
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AccountMarketGuard }, // EG-4: after JwtAuthGuard - supplies the account market to the resolver (choice > account > IP > default); never authenticates, never throws
    { provide: APP_GUARD, useClass: GuestPolicyGuard },          // 21.3: the guest permission matrix, after the caller is known
    { provide: APP_GUARD, useClass: WriteGuard },
    { provide: APP_GUARD, useClass: ProviderAgreementGuard },    // a provider whose accepted contract has an older major version is refused until they accept the new one
    { provide: APP_GUARD, useClass: RateLimitAuditGuard },
    { provide: APP_GUARD, useClass: AdminGateGuard },
    { provide: APP_GUARD, useClass: LoadSheddingGuard },
    { provide: APP_INTERCEPTOR, useClass: RouteTimeoutInterceptor },
    { provide: APP_GUARD, useClass: StepUpGuard },
    StepUpService,
    { provide: APP_INTERCEPTOR, useClass: GuestChatListInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AuditLogInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AdaptiveConcurrencyInterceptor },
    { provide: APP_INTERCEPTOR, useClass: CacheControlInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(BansMiddleware, CorrelationMiddleware, RequestMetaMiddleware, AppVersionMiddleware, AdmissionMiddleware).forRoutes('*');
  }
}
