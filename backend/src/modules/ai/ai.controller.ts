import { Body, Controller, Post, Get, Param, Query, Req, UseGuards, UseInterceptors, UploadedFile, BadRequestException, ServiceUnavailableException, Optional } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { FileInterceptor } from '@nestjs/platform-express';
import { AiService } from './ai.service';
import { AiGatewayService } from './ai-gateway.service';
import { JwtAuthGuard, Roles, SelfService } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { TriageDto, SetModeDto, SetPurposeDto, VoiceDto, OcrDto, CopilotSuggestDto, OcrTranslateDto, MedicineImageSearchDto, BarcodeLookupDto, AnalyzeMealDto, GenerateExercisePlanDto, GenerateDietPlanDto, UpdateAiConfigDto, UpdateAiProviderDto, TestAiProviderKeyDto } from './ai.dto';
import { AssistantDto } from './assistant.service';
import { AssistantService } from './assistant.service';
import { AiProviderName } from './ai-gateway.service';

import { Permission, RequirePermissions } from '../../common/permissions';
import { sniffMediaType, sniffMimeType } from '../storage/upload-security.service';

/**
 * A-05: a CSV has no magic bytes, so the only honest test for the buffers the
 * sniffer does not recognise is that the head is text — no NUL bytes (a UTF-16
 * BOM is the one legitimate exception, as its text is NUL-padded by design).
 */
function looksLikeCsvText(buf: Buffer): boolean {
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) return true;
  return !buf.subarray(0, 1024).includes(0);
}
@Controller('ai')
@SelfService()
@UseGuards(JwtAuthGuard)
export class AiController {
  constructor(private svc: AiService, private gateway: AiGatewayService, @Optional() private assistantSvc?: AssistantService) {}

  @RequirePermissions(Permission.ADMIN_CONSOLE_READ)
  @Get('config')
  @Roles(UserRole.ADMIN)
  getConfig() {
    return this.svc.getAiConfig();
  }

  @RequirePermissions(Permission.SETTINGS_EDIT)
  @Post('config')
  @Roles(UserRole.ADMIN)
  updateConfig(@Body() body: UpdateAiConfigDto) {
    return this.svc.updateAiConfig(body);
  }

  /** AI Gateway admin: full provider registry + mode. */
  @RequirePermissions(Permission.SYSTEM_LOGS_VIEW)
  @Get('admin/gateway')
  @Roles(UserRole.ADMIN)
  gatewayStatus() {
    return this.gateway.listProviders();
  }

  /** Admin: enable/disable/rekey/re-model/re-priority a provider. */
  @RequirePermissions(Permission.SETTINGS_EDIT)
  @Post('admin/gateway/provider/:key')
  @Roles(UserRole.ADMIN)
  updateProvider(@Param('key') key: AiProviderName, @Body() body: UpdateAiProviderDto) {
    return this.gateway.updateProvider(key, body || {});
  }

  /** Admin: probe a candidate key live without storing it. */
  @RequirePermissions(Permission.SETTINGS_EDIT)
  @Post('admin/gateway/provider/:key/test')
  @Roles(UserRole.ADMIN)
  testProviderKey(@Param('key') key: AiProviderName, @Body() body: TestAiProviderKeyDto) {
    return this.gateway.testKey(key, body?.api_key || '');
  }

  /** Admin: auto fallback & round-robin OR manual pinned provider. */
  @RequirePermissions(Permission.SETTINGS_EDIT)
  @Post('admin/gateway/mode')
  @Roles(UserRole.ADMIN)
  setMode(@Body() body: SetModeDto) {
    return this.gateway.setMode(body?.mode === 'manual' ? 'manual' : 'auto', body?.pinned || null);
  }

  /** Admin: pin one provider for a single feature (null clears; fallback preserved). */
  @RequirePermissions(Permission.SETTINGS_EDIT)
  @Post('admin/gateway/purpose')
  @Roles(UserRole.ADMIN)
  setPurpose(@Body() body: SetPurposeDto) {
    return this.gateway.setPurposeOverride(body?.feature || '', (body?.provider || null) as any);
  }

  /** Admin: usage/token report per provider+model+feature (with fallback counts). */
  @RequirePermissions(Permission.SYSTEM_LOGS_VIEW)
  @Get('admin/usage')
  @Roles(UserRole.ADMIN)
  usage(@Query('days') days?: string) {
    return this.gateway.usageReport(Math.min(Math.max(Number(days) || 7, 1), 90));
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('triage')
  triage(@Req() req: any, @Body() body: TriageDto) {
    return this.svc.triage(body, req.user?.id);
  }

  /** D-15: limited assistant — red flags, specialty routing, catalogue leaflets. Never a diagnosis. */
  // Paid model behind it: 10 a minute by default (AI_ASSISTANT_RATE_PER_MIN overrides, e.g. the d-15 acceptance run).
  @Throttle({ default: { limit: Number(process.env.AI_ASSISTANT_RATE_PER_MIN) || 10, ttl: 60000 } })
  @Post('assistant')
  assistant(@Req() req: any, @Body() body: AssistantDto) {
    if (!this.assistantSvc) throw new ServiceUnavailableException('ai_assistant_unavailable');
    return this.assistantSvc.assist(req.user?.id, body);
  }

  @Get('triage/history')
  triageHistory(@Req() req: any, @Query('limit') limit?: string) {
    return this.svc.triageHistory(req.user?.id, limit === undefined ? 50 : Number(limit));
  }

  @Post('voice-to-order')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @UseInterceptors(FileInterceptor('audio', {
    limits: { fileSize: 10 * 1024 * 1024 }, // E5-F5: 10MB cap
    fileFilter: (req, file, cb) => {
      if (!/\.(mp3|m4a|wav|ogg|webm|aac|flac)$/i.test(file.originalname || '')) {
        return cb(new BadRequestException('audio_files_only'), false);
      }
      cb(null, true);
    },
  }))
  voice(@UploadedFile() file: any, @Body() body: VoiceDto) {
    if (file) {
      // A-05: the filter above judges the file NAME; the bytes are judged here. A
      // recognised non-audio type (image, PDF, an executable signature) is refused;
      // a type the sniffer does not know (ogg/webm/aac/flac) rides on the filter's
      // extension verdict, exactly as before.
      const sniffed = sniffMediaType(file.buffer);
      if ((sniffed && sniffed.kind !== 'audio') || (!sniffed && sniffMimeType(file.buffer))) {
        throw new BadRequestException('audio_files_only');
      }
      return this.svc.voiceToOrderFile(file.buffer);
    }
    return this.svc.voiceToOrder(body.transcript || '');
  }

  @Throttle({ default: { limit: 15, ttl: 60000 } }) // E5-F4 paid AI quota
  @Post('prescription-ocr')
  ocr(@Body() body: OcrDto) {
    const base64 = body.image_base64 || body.imageBase64 || '';
    return this.svc.prescriptionOcr(base64);
  }

  @Throttle({ default: { limit: 15, ttl: 60000 } }) // F-10: was the one paid-AI route with no throttle; matches the OCR routes
  @Post('parse-excel')
  @UseInterceptors(FileInterceptor('document', {
    limits: { fileSize: 10 * 1024 * 1024 }, // E5-F5: 10MB cap
    fileFilter: (req, file, cb) => {
      if (!/\.(xls|xlsx|csv)$/i.test(file.originalname || '')) {
        return cb(new BadRequestException('spreadsheet_files_only'), false);
      }
      cb(null, true);
    },
  }))
  parseExcel(@UploadedFile() file: any) {
    if (!file) throw new BadRequestException('No file uploaded');
    // A-05: bytes over names, as in voice above. The sniffer knows the two
    // spreadsheet containers (OLE2 .xls, OOXML .xlsx); a CSV is plain text, which
    // no signature can prove, so an unrecognised buffer must still look like text.
    const sniffed = sniffMediaType(file.buffer);
    if ((sniffed && sniffed.kind !== 'office') || (!sniffed && sniffMimeType(file.buffer)) || (!sniffed && !looksLikeCsvText(file.buffer))) {
      throw new BadRequestException('spreadsheet_files_only');
    }
    return this.svc.parseExcel(file.buffer);
  }

  @Throttle({ default: { limit: 15, ttl: 60000 } }) // E5-F4 paid AI quota
  @Post('copilot/suggest')
  copilotSuggest(@Body() body: CopilotSuggestDto) {
    return this.svc.copilotSuggest(body.notes || '');
  }

  /** OCR + bilingual translation of a prescription image — uses GEMINI_KEY_OCR */
  @Throttle({ default: { limit: 15, ttl: 60000 } }) // E5-F4 paid AI quota
  @Post('ocr-translate')
  ocrTranslate(@Body() body: OcrTranslateDto) {
    return this.svc.ocrTranslate(body.image_base64 || '', body.target_lang || 'ar');
  }

  @Throttle({ default: { limit: 20, ttl: 60000 } }) // S-6 paid-service ceiling
  @Post('medicine-image-search')
  medicineImageSearch(@Body() body: MedicineImageSearchDto) {
    return this.svc.medicineImageSearch(body.image_base64);
  }

  @Throttle({ default: { limit: 20, ttl: 60000 } }) // S-6 paid-service ceiling
  @Post('barcode-lookup')
  barcodeLookup(@Body() body: BarcodeLookupDto) {
    return this.svc.barcodeLookup(body.code);
  }

  @Throttle({ default: { limit: 20, ttl: 60000 } }) // S-6 paid-service ceiling
  @Post('analyze-meal')
  analyzeMeal(@Body() body: AnalyzeMealDto) {
    return this.svc.analyzeMeal(body.query || '', body.image_base64);
  }

  /**
   * Automated clinical report interpretation is intentionally unavailable until
   * a clinician-governed review workflow is introduced.
   */
  @Throttle({ default: { limit: 20, ttl: 60000 } }) // S-6 paid-service ceiling
  @Post('analyze-report')
  analyzeReport() {
    return this.svc.analyzeReportForPatient();
  }

  /** EPIC4/S21: AI weekly exercise plan (goal/level/days/location). */
  @Throttle({ default: { limit: 20, ttl: 60000 } }) // S-6 paid-service ceiling
  @Post('generate-exercise-plan')
  generateExercisePlan(@Body() body: GenerateExercisePlanDto) {
    return this.svc.generateExercisePlan(body || {});
  }

  @Throttle({ default: { limit: 20, ttl: 60000 } }) // S-6 paid-service ceiling
  @Post('generate-diet-plan')
  generateDietPlan(@Body() body: GenerateDietPlanDto) {
    return this.svc.generateDietPlan(body);
  }
}
