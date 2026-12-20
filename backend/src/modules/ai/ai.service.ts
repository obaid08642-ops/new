import { BadGatewayException, BadRequestException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Connection } from 'mongoose';
import * as ExcelJS from 'exceljs';
import { AiGatewayService } from './ai-gateway.service';
import { AiContentReviewService } from './ai-content-review.service';
import { AssistantService } from './assistant.service';
import { escapeRegex } from '../../common/slug.util';
import { codedError } from '../../common/error-catalog';

/**
 * AI features service — ALL generation goes through the AI Gateway,
 * so the active provider (gemini/openai/openrouter/groq) is switched via
 * the AI_PROVIDER env var with zero code changes. Method signatures and
 * JSON-response contracts are unchanged for callers.
 */
@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly gateway: AiGatewayService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
    @Optional() private readonly reviewQueue?: AiContentReviewService,
  ) {}

  private get triageSessions() { return this.conn.collection('ai_triage_sessions'); }

  private cleanJson(text: string): string {
    return text.replace(/```json/g, '').replace(/```/g, '').trim();
  }

  private requirePatientId(patientId?: string): string {
    if (typeof patientId !== 'string' || !patientId.trim() || patientId === 'guest') {
      throw new BadRequestException('patient_identity_required');
    }
    return patientId;
  }

  private requiredText(value: unknown, field: string, maxLength: number): string {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
      throw new BadRequestException(`${field}_invalid`);
    }
    return value.trim();
  }

  private optionalText(value: unknown, field: string, maxLength: number): string | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string' || value.trim().length > maxLength) {
      throw new BadRequestException(`${field}_invalid`);
    }
    return value.trim();
  }

  private selectedValues(value: unknown, allowed: readonly string[], field: string, maxCount: number): string[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value) || value.length > maxCount || value.some((item) => typeof item !== 'string' || !allowed.includes(item))) {
      throw new BadRequestException(`${field}_invalid`);
    }
    return [...new Set(value)];
  }

  private async gen(feature: string, prompt: string): Promise<string> {
    const r = await this.gateway.generate({ prompt, feature });
    return r.text;
  }

  private async genVision(feature: string, prompt: string, base64: string, mimeType = 'image/jpeg'): Promise<string> {
    const r = await this.gateway.generate({ prompt, feature, imageBase64: base64, mimeType });
    return r.text;
  }

  async getAiConfig() {
    return this.gateway.listProviders();
  }

  async updateAiConfig(body: any) {
    // Runtime switching happens via AI_PROVIDER env; nothing is applied by
    // this endpoint. F-5b: it used to answer success:true for that no-op —
    // the response now says plainly that nothing was applied, while still
    // reporting what WOULD apply so the admin portal stays honest about it.
    return {
      success: false,
      applied: false,
      note: 'المزود النشط يُغيَّر عبر متغير البيئة AI_PROVIDER (gemini|openai|openrouter|groq) — بدون تعديل كود',
      requested: body,
      current: await this.gateway.listProviders(),
    };
  }

  /**
   * Guided triage, not diagnosis. The care level is derived only from explicit
   * red flags selected by the patient; no model predicts a disease or treatment.
   */
  async triage(body: any, patientId?: string) {
    const ownerId = this.requirePatientId(patientId);
    const symptoms = this.requiredText(body?.symptoms, 'symptoms', 1000);
    const bodyRegion = this.optionalText(body?.body_region ?? body?.region, 'body_region', 80);
    const redFlags = this.selectedValues(body?.red_flags, [
      'chest_pain', 'breathing_difficulty', 'fainting_or_unresponsive', 'heavy_bleeding',
      'new_confusion', 'severe_allergic_reaction', 'severe_injury', 'none',
    ], 'red_flags', 8);
    if (redFlags.includes('none') && redFlags.length > 1) throw new BadRequestException('red_flags_invalid');

    const emergencyFlags = new Set(['chest_pain', 'breathing_difficulty', 'fainting_or_unresponsive', 'heavy_bleeding', 'new_confusion', 'severe_allergic_reaction', 'severe_injury']);
    const careLevel = redFlags.some((flag) => emergencyFlags.has(flag)) ? 'emergency' : 'consultation';
    // The doctor specialty the words point to (keyword rules, the assistant's own), so the client opens the doctor list
    // filtered by it; null when nothing matches. Not a diagnosis.
    const specialty = AssistantService.mapSpecialty(symptoms);
    const result = {
      care_level: careLevel,
      specialty,
      selected_red_flags: redFlags,
      notice: careLevel === 'emergency'
        ? 'selected_emergency_signs_require_local_emergency_services'
        : 'this_is_guidance_not_a_diagnosis_consult_a_clinician_if_symptoms_persist_or_worsen',
      diagnosis: null,
      treatment: null,
    };

    await this.triageSessions.insertOne({
      patient_id: ownerId,
      symptoms,
      body_region: bodyRegion ?? null,
      red_flags: redFlags,
      care_level: careLevel,
      specialty,
      createdAt: new Date(),
    });
    try { this.eventEmitter?.emit('ai.triage_completed', { patient_id: ownerId, care_level: careLevel }); } catch { /* notification is non-blocking */ }
    // Phase 10 medical safety: queue the generated guidance for review. Emergency
    // triage is published to the patient now and still recorded (flagged
    // auto_published); the service never throws, so a Mongo blip cannot withhold
    // a possible emergency.
    await this.reviewQueue?.record({
      kind: 'triage',
      content: JSON.stringify(result),
      patientId: ownerId,
      careLevel,
      requestSummary: `symptoms: ${String(symptoms || '').slice(0, 200)}`,
    });
    return result;
  }

  /** Patient's own guided-triage history; no AI interpretation is persisted. */
  async triageHistory(patientId: string, limit = 50): Promise<any[]> {
    const ownerId = this.requirePatientId(patientId);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new BadRequestException('limit_invalid');
    return this.triageSessions
      .find({ patient_id: ownerId }, { projection: { _id: 0, patient_id: 0 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
  }

  async voiceToOrder(transcript: string) {
    const prompt = `Convert this voice transcript to a pharmacy order JSON: ${transcript}`;
    return { response: await this.gen('voiceToOrder', prompt) };
  }

  async voiceToOrderFile(audioBuffer: Buffer) {
    try {
      const prompt = `Listen to this audio file and extract the requested medicines.
Return ONLY valid JSON with this exact structure:
{ "items": [ { "medicine_id": null, "raw_name_string": "medicine name", "requested_quantity": 1, "notes": "from voice" } ] }`;
      const text = await this.genVision('voiceToOrderFile', prompt, audioBuffer.toString('base64'), 'audio/mp4');
      return JSON.parse(this.cleanJson(text));
    } catch (e) {
      this.logger.error(e);
      throw new BadGatewayException('ai_upstream_error');
    }
  }

  /** Map parsed spreadsheet rows (either branch) to the checklist item shape. */
  private spreadsheetRowsToItems(data: Record<string, unknown>[]) {
    return data.map((row) => {
      const name = row['Name'] || row['اسم الدواء'] || row['Item'] || row['name'] || Object.values(row)[0] || 'Unknown';
      const qty = row['Quantity'] || row['الكمية'] || row['Qty'] || row['quantity'] || 1;
      const notes = row['Notes'] || row['ملاحظات'] || '';
      return {
        medicine_id: null,
        raw_name_string: String(name),
        requested_quantity: parseInt(String(qty), 10) || 1,
        notes: String(notes)
      };
    });
  }

  /** Minimal CSV reader (quoted fields, escaped quotes, CRLF, BOM) → header-keyed rows, same shape as the xlsx branch. */
  private parseCsvToRows(text: string): Record<string, unknown>[] {
    // The upload gate caps spreadsheet files at 10 MB (ai.controller's
    // FileInterceptor limits), but bound the text here too so the character
    // loop below is provably finite for any caller, not just the HTTP route.
    if (text.length > 10 * 1024 * 1024) throw codedError('BAD_REQUEST', 'excel_unreadable');
    const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"') {
          if (clean[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
        } else field += ch;
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field); field = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && clean[i + 1] === '\n') i++;
        row.push(field); field = '';
        rows.push(row); row = [];
      } else field += ch;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    const headers = (rows[0] || []).map((h) => h.trim());
    const data: Record<string, unknown>[] = [];
    for (const r of rows.slice(1)) {
      if (data.length >= 1_000) break;
      const record: Record<string, unknown> = {};
      headers.forEach((header, index) => { if (header) record[header] = r[index] ?? ''; });
      if (Object.values(record).some((value) => value !== '')) data.push(record);
    }
    return data;
  }

  async parseExcel(fileBuffer: Buffer) {
    try {
      // F-5: the upload gate accepts .xls/.csv as well as .xlsx, but only the
      // OOXML branch was ever implemented, so .xls/.csv uploads always failed
      // 'excel_unreadable'. CSV now gets a real parser; a true .xls (OLE2
      // compound file) is refused with an explicit convert instruction
      // instead of a fake parse failure — no .xls reader exists among the
      // backend's dependencies (exceljs reads OOXML only).
      if (fileBuffer.length >= 4 && fileBuffer[0] === 0xd0 && fileBuffer[1] === 0xcf && fileBuffer[2] === 0x11 && fileBuffer[3] === 0xe0) {
        throw codedError('BAD_REQUEST', 'xls_not_supported_convert_to_xlsx');
      }
      const isOoxml = fileBuffer.length >= 2 && fileBuffer[0] === 0x50 && fileBuffer[1] === 0x4b; // 'PK' zip container
      if (!isOoxml) {
        const csvData = this.parseCsvToRows(fileBuffer.toString('utf8'));
        // A text buffer with no data rows is not a spreadsheet at all — keep
        // the long-standing 'excel_unreadable' verdict for it (spec-pinned).
        if (!csvData.length) throw codedError('BAD_REQUEST', 'excel_unreadable');
        return { success: true, items: this.spreadsheetRowsToItems(csvData) };
      }
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(fileBuffer as any);
      const sheet = workbook.worksheets[0];
      if (!sheet) throw codedError('BAD_REQUEST', 'excel_no_sheet');

      const headerRow = sheet.getRow(1);
      const headers = Array.from({ length: headerRow.cellCount }, (_, index) => headerRow.getCell(index + 1).text.trim());
      const data: Record<string, unknown>[] = [];
      sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber === 1 || data.length >= 1_000) return;
        const record: Record<string, unknown> = {};
        headers.forEach((header, index) => {
          if (!header) return;
          const cell = row.getCell(index + 1);
          record[header] = cell.value ?? cell.text;
        });
        if (Object.values(record).some((value) => value !== null && value !== undefined && value !== '')) data.push(record);
      });

      return { success: true, items: this.spreadsheetRowsToItems(data) };
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.logger.error('Failed to parse Excel file', e);
      throw codedError('BAD_REQUEST', 'excel_unreadable');
    }
  }

  async prescriptionOcr(base64: string) {
    const res = await this.ocrTranslate(base64, 'ar');
    return { ...res, items: await this.matchCatalogMedicines(res.items) };
  }

  /**
   * #881: each name read from the photo is matched (exact name, any case) to a public, reviewed catalogue medicine, so the
   * client links its product page, whose leaflet is the catalogue's own text. No leaflet is generated here.
   */
  private async matchCatalogMedicines(items: unknown): Promise<any[]> {
    const list = Array.isArray(items) ? items.slice(0, 50) : [];
    const out: any[] = [];
    for (const item of list) {
      const name = typeof (item as any)?.raw_name_string === 'string' ? (item as any).raw_name_string.trim().slice(0, 100) : '';
      let med: any = null;
      if (name.length >= 2) {
        const re = new RegExp(`^${escapeRegex(name)}$`, 'i');
        med = await this.conn.collection('medicines').findOne(
          { is_deleted: { $ne: true }, public_eligibility: true, indexing_eligibility: true, medical_review_status: 'approved', $or: [{ name_en: re }, { name_ar: re }] },
          { projection: { _id: 0, id: 1, slug: 1 } },
        );
      }
      out.push({ ...(item as object), medicine_id: med?.id ?? null, slug: typeof med?.slug === 'string' ? med.slug : null });
    }
    return out;
  }

  async copilotSuggest(notes: string) {
    const prompt = `Suggest clinical follow-ups for these notes: ${notes}`;
    return { response: await this.gen('copilotSuggest', prompt) };
  }

  /** Free-form diagnostic chat is intentionally unavailable; use the structured guided-triage contract. */
  async triageChat(): Promise<never> {
    throw new BadRequestException('guided_triage_required');
  }

  async ocrTranslate(base64: string, lang: string) {
    try {
      const prompt = `Extract text from this image and translate to ${lang}. Return ONLY valid JSON with this exact structure: { "items": [ { "medicine_id": null, "raw_name_string": "medicine name extracted", "requested_quantity": 1, "notes": "from OCR" } ] }`;
      const text = await this.genVision('ocrTranslate', prompt, base64);
      const res = JSON.parse(this.cleanJson(text));
      if (!res.items) throw new BadGatewayException('ai_upstream_error');
      return res;
    } catch (e) {
      this.logger.error(e);
      if (e instanceof BadGatewayException || e instanceof ServiceUnavailableException) throw e;
      throw new BadGatewayException('ai_upstream_error');
    }
  }

  async medicineImageSearch(base64: string) {
    try {
      const prompt = `Identify this medicine packaging. Return JSON: { "name": "medicine name", "active_ingredient": "ingredient" }`;
      const text = await this.genVision('medicineImageSearch', prompt, base64);
      return JSON.parse(this.cleanJson(text));
    } catch (e) {
      // F21: never return a fabricated "Unknown" medicine on provider failure.
      if (e instanceof BadGatewayException || e instanceof ServiceUnavailableException) throw e;
      throw new BadGatewayException('ai_upstream_error');
    }
  }

  async barcodeLookup(code: string) {
    const prompt = `Identify the medicine with barcode ${code}. Return JSON: { "name": "medicine name", "active_ingredient": "ingredient" }`;
    try {
      const text = await this.gen('barcodeLookup', prompt);
      return JSON.parse(this.cleanJson(text));
    } catch (e) {
      // F21: never return a fabricated "Unknown" medicine on provider failure.
      if (e instanceof BadGatewayException || e instanceof ServiceUnavailableException) throw e;
      throw new BadGatewayException('ai_upstream_error');
    }
  }

  async analyzeMeal(query: string, base64?: string) {
    try {
      const prompt = `Analyze this meal: ${query}. Return JSON with { "calories": number, "protein": number, "carbs": number, "fat": number }`;
      const text = base64
        ? await this.genVision('analyzeMeal', prompt, base64)
        : await this.gen('analyzeMeal', prompt);
      return JSON.parse(this.cleanJson(text));
    } catch (e) {
      // F21: never fabricate nutrition values — 502 on provider failure.
      if (e instanceof BadGatewayException || e instanceof ServiceUnavailableException) throw e;
      throw new BadGatewayException('ai_upstream_error');
    }
  }

  async generateDietPlan(body: any) {
    try {
      const prompt = `Generate a 7-day diet plan for: ${JSON.stringify(body)}. Return valid JSON: { "plan": [{ "day": 1, "meals": [...] }] }`;
      const text = await this.gen('generateDietPlan', prompt);
      return JSON.parse(this.cleanJson(text));
    } catch (e) {
      // F21: never return an empty plan masking a provider failure.
      if (e instanceof BadGatewayException || e instanceof ServiceUnavailableException) throw e;
      throw new BadGatewayException('ai_upstream_error');
    }
  }

  /**
   * EPIC4/S21: AI-generated weekly exercise plan (replaces a hardcoded
   * gym plan in the patient app). Real gateway call; empty plan on failure.
   */
  async generateExercisePlan(body: { goal?: string; level?: string; days_per_week?: number; location?: string; notes?: string }) {
    try {
      const days = Math.min(Math.max(Number(body?.days_per_week) || 3, 1), 6);
      const prompt = `You are a certified fitness coach. Generate a weekly workout plan in ARABIC for:
- goal: ${body?.goal || 'لياقة عامة'}
- level: ${body?.level || 'مبتدئ'}
- training days per week: ${days}
- location: ${body?.location || 'gym'} (gym=equipment available, home=no equipment, outdoor=walking/running)
${body?.notes ? `- notes/conditions: ${body.notes}` : ''}
Return ONLY valid JSON in this exact shape:
{ "plan": [ { "day": "السبت", "muscle": "صدر + ترايسبس", "exercises": ["تمرين × مجموعات"], "duration": 45 } ], "tips": ["نصيحة"] }
Use Arabic day names starting from السبت, include rest days marked as "راحة", and keep exercises realistic for the location and level.`;
      const text = await this.gen('generateExercisePlan', prompt);
      const parsed = JSON.parse(this.cleanJson(text));
      if (!Array.isArray(parsed?.plan)) throw new BadGatewayException('ai_upstream_error');
      return { plan: parsed.plan, tips: Array.isArray(parsed.tips) ? parsed.tips : [] };
    } catch (e) {
      if (e instanceof BadGatewayException || e instanceof ServiceUnavailableException) throw e;
      throw new BadGatewayException('ai_upstream_error');
    }
  }

  /**
   * Automated interpretation of clinical reports is intentionally unavailable.
   * The patient can view the clinician-authored report through /health/reports;
   * the service must not infer urgency, diagnoses, medicines, or treatment from
   * a document outside a clinically governed review workflow.
   */
  async analyzeReportForPatient(): Promise<never> {
    throw new BadRequestException('report_ai_analysis_unavailable');
  }
}
