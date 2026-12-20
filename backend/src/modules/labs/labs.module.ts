import { Module } from '@nestjs/common';
import { SearchModule } from '../search/search.controller';
import { MongooseModule } from '@nestjs/mongoose';
import { LabsController } from './labs.controller';
import { LabResultsController } from './lab-results.controller';
import { LabsService } from './labs.service';
import { LabResultsService } from './lab-results.service';
import { LabPdfService } from './lab-pdf.service';
import { LabServiceSchema, LabBookingSchema, LabSampleSchema } from '../../schemas/lab.schema';
import { LabResultSchema } from '../../schemas/lab-result.schema';
import { WorkflowEngineModule } from '../workflow-engine/workflow-engine.module';
import { BusinessRulesModule } from '../business-rules/business-rules.module';
import { InsuranceEngineModule } from '../insurance-engine/insurance-engine.module';
import { LabBookingRepository } from "./repositories/labbooking.repository";
import { LabResultRepository } from "./repositories/labresult.repository";
import { LabSampleRepository } from "./repositories/labsample.repository";
import { LabServiceRepository } from "./repositories/labservice.repository";
import { StorageModule } from '../storage/storage.module';
import { MarketsModule } from '../markets/markets.module';
import { ProviderProfile, ProviderProfileSchema } from '../../schemas/provider-profile.schema';

@Module({
  imports: [
    WorkflowEngineModule,
    SearchModule,
    BusinessRulesModule,
    InsuranceEngineModule,
    StorageModule,
    MarketsModule,
    MongooseModule.forFeature([
      { name: 'LabService', schema: LabServiceSchema },
      { name: 'LabBooking', schema: LabBookingSchema },
      // CAT F5: the 'LabCenterBooking' and 'LabCatalog' model registrations
      // were dead — no provider in any module injects either model name
      // (verified by an @InjectModel sweep of backend/src). The schema files
      // stay: markets' plugin-collection-coverage spec compiles
      // LabCenterBookingSchema directly as a collection-shape oracle.
      { name: 'LabResult', schema: LabResultSchema },
      { name: 'LabSample', schema: LabSampleSchema },
      { name: ProviderProfile.name, schema: ProviderProfileSchema },
    ]),
  ],
  controllers: [LabsController, LabResultsController],
  providers: [LabsService, LabResultsService, LabPdfService, { provide: 'LabBookingRepository', useClass: LabBookingRepository }, { provide: 'LabResultRepository', useClass: LabResultRepository }, { provide: 'LabSampleRepository', useClass: LabSampleRepository }, { provide: 'LabServiceRepository', useClass: LabServiceRepository }],
  exports: [LabsService, LabResultsService, LabPdfService],
})
export class LabsModule {}
