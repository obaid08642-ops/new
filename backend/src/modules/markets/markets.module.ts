import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Market, MarketConfigRow, MarketConfigRowSchema, MarketSchema, Operator, OperatorSchema } from './markets.schema';
import { MarketsService } from './markets.service';
import { MarketConfigController } from './market-config.controller';
import { AdminMarketsController } from './admin-markets.controller';
import { MarketContextMiddleware } from './market-context.middleware';
import { CatalogueRegistration, CatalogueRegistrationSchema } from './catalogue/catalogue-registration.schema';
import { CatalogueRegistrationService } from './catalogue/catalogue-registration.service';

@Module({
  imports: [MongooseModule.forFeature([
    { name: Market.name, schema: MarketSchema },
    { name: Operator.name, schema: OperatorSchema },
    { name: MarketConfigRow.name, schema: MarketConfigRowSchema },
    { name: CatalogueRegistration.name, schema: CatalogueRegistrationSchema },
  ])],
  controllers: [MarketConfigController, AdminMarketsController],
  providers: [MarketsService, MarketContextMiddleware, CatalogueRegistrationService],
  exports: [MarketsService, CatalogueRegistrationService],
})
export class MarketsModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(MarketContextMiddleware).forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}
