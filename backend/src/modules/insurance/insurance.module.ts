import { buildPatientPolicy, insuranceCompanyFilter, policyClass, policyCompanyKeys } from '../../common/insurance-policy';
import { copayRefundable, findCopayTransaction } from '../../common/copay-transaction';
import { nextClaimStatus, OPEN_CLAIM_STATUSES } from '../../common/claim-state';
import { Module, Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards, Injectable, BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException, Logger, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { NABDAH_ACCESS_TOKEN_SECURITY_SCHEME } from '../../config/openapi.config';
import { CreateCompanyDto, UpdateCompanyDto, OcrExtractDto, UploadPolicyDto, SubmitClaimDto, DecideClaimDto, CreateInsuranceNetworkDto, CreateCoverageRuleDto } from './insurance.dto';
import { InjectModel, InjectConnection, MongooseModule } from '@nestjs/mongoose';
import { Model, Connection } from 'mongoose';
import { Optional } from '@nestjs/common';
import { RefundExecutor } from '../finance-engine/finance-engine.module';
import { FinanceEngineModule } from '../finance-engine/finance-engine.module';
import { JwtAuthGuard, Roles, CurrentUser, Public, SelfService } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import {
  InsuranceCompany, InsuranceCompanyDocument, InsuranceCompanySchema,
  InsuranceNetwork, InsuranceNetworkDocument, InsuranceNetworkSchema,
  CoverageRule, CoverageRuleDocument, CoverageRuleSchema,
  InsuranceNetworkContract,
  InsuranceClaim, InsuranceClaimDocument, InsuranceClaimSchema
} from '../../schemas/insurance.schema';
import { ProviderProfile, ProviderProfileDocument, ProviderProfileSchema } from '../../schemas/provider-profile.schema';
import { Facility, FacilityDocument, FacilitySchema } from '../../schemas/facility.schema';
import { PatientProfile, PatientProfileSchema } from '../../schemas/patient-profile.schema';
import { AiModule } from '../ai/ai.module';
import { AiGatewayService } from '../ai/ai-gateway.service';

import { Permission, RequirePermissions } from '../../common/permissions';
import { StepUp } from '../../common/step-up.guard';
import { PublicCache } from '../../common/public-cache.decorator';
import { currentMarketContext } from '../markets/market-context';
import { applyStampedMarketFilter } from '../markets/catalogue/catalogue-market-scope';

/**
 * Market isolation for the public insurance directory (same class as home /
 * care / catalogue market-scope): insurance_companies, insurance_networks and
 * insurance_coverage_rules are market-stamped collections (market-backfill.ts),
 * and the connection plugin only stamps writes — its read guard is per-schema
 * opt-in and this schema never opted in, so these public reads answered every
 * market's insurers/tiers/rules on every surface. A request read now matches
 * its own market only: the launch market keeps unstamped legacy rows (correct-
 * market rows the backfill has not reached never vanish), a non-launch market
 * matches its stamp exactly (unstamped is never Egypt's). No request context
 * (jobs/scripts/bare specs) keeps today's global read exactly, as the other
 * scoped families do. Admin reads (listAllCompaniesWithNetworks) stay global.
 */
function scoped<T extends Record<string, any>>(filter: T): T {
  const ctx = currentMarketContext();
  return ctx ? applyStampedMarketFilter(filter, ctx.market_id) : filter;
}
@Injectable()
export class InsuranceService {
  private readonly logger = new Logger(InsuranceService.name);
  constructor(
    @InjectModel('InsuranceCompany') private companyModel: Model<InsuranceCompanyDocument>,
    @InjectModel('InsuranceNetwork') private networkModel: Model<InsuranceNetworkDocument>,
    @InjectModel('CoverageRule') private ruleModel: Model<CoverageRuleDocument>,
    @InjectModel('ProviderProfile') private providerModel: Model<ProviderProfileDocument>,
    @InjectModel('Facility') private facilityModel: Model<FacilityDocument>,
    @InjectModel('PatientProfile') private patientModel: Model<any>,
    @InjectModel('InsuranceClaim') private claimModel: Model<InsuranceClaimDocument>,
    private readonly ai: AiGatewayService,
    @Optional() @InjectConnection() private readonly conn?: Connection,
    @Optional() private readonly refundExec?: RefundExecutor,
  ) {}

  private static readonly CLAIM_BOOKING_COLLECTIONS: Record<string, string> = {
    pharmacy: 'orders', order: 'orders', consultation: 'appointments', appointment: 'appointments',
    lab: 'labbookings', radiology: 'radiologybookings', nursing: 'homecarebookings',
  };

  private cleanJson(text: string): string {
    return String(text || '').replace(/```json|```/g, '').trim();
  }

  // Companies
  async getActiveProjection(userId: string) {
    const profile: any = await this.patientModel.findOne({ user_id: { $eq: userId } }, { _id: 0, insurance_details: 1 }).lean();
    return profile;
  }
  /**
   * SINGLE SOURCE OF TRUTH for the insurance directory.
   * Every client (provider onboarding, provider dashboard, patient app) reads
   * companies from here — with their plan tiers (الفئات) embedded from
   * insurance_networks so no app ever hardcodes a second list.
   */
  async listCompanies(): Promise<any[]> {
    const [companies, networks] = await Promise.all([
      this.companyModel.find(scoped({ is_active: true })).lean(),
      // Legacy network records remain in the database for audit/reactivation.
      // Only explicitly retired networks are excluded from the public catalog;
      // legacy records without catalog_status keep their current visible behavior.
      this.networkModel.find(scoped({ catalog_status: { $ne: 'retired' } }), { _id: 0, company_id: 1, id: 1, code: 1, name_ar: 1, name_en: 1, tier_level: 1, copay_percent: 1, copay_cap_sar: 1 } as any).lean(),
    ]);
    const byCompany = new Map<string, any[]>();
    for (const n of networks as any[]) {
      const arr = byCompany.get(n.company_id) || [];
      arr.push(n);
      byCompany.set(n.company_id, arr);
    }
    return (companies as any[]).map((c) => ({
      ...c,
      plans: (byCompany.get(c.id) || []).sort((a, b) => (a.tier_level || 0) - (b.tier_level || 0)),
    }));
  }

  async createCompany(data: any): Promise<InsuranceCompany> {
    const code = data.code?.toLowerCase();
    const existing = await this.companyModel.findOne({ code: { $eq: code } });
    if (existing) throw new BadRequestException('Company code already exists');
    return this.companyModel.create({ ...data, code });
  }

  /** Admin: all companies (incl. disabled) with their tier networks embedded. */
  async listAllCompaniesWithNetworks(): Promise<any[]> {
    const [companies, networks] = await Promise.all([
      this.companyModel.find({}).sort({ name_en: 1 }).lean(),
      this.networkModel.find({}).sort({ tier_level: 1 }).lean(),
    ]);
    const byCompany = new Map<string, any[]>();
    for (const n of networks as any[]) {
      const arr = byCompany.get(n.company_id) || [];
      arr.push(n);
      byCompany.set(n.company_id, arr);
    }
    return (companies as any[]).map((c) => ({ ...c, tiers: byCompany.get(c.id) || [] }));
  }

  /**
   * Admin-only, whitelist-based company update. Records are never deleted:
   * operators retain historical/temporarily inactive insurers and can later
   * reactivate them after a documented regulatory/medical review.
   */
  async updateCompany(id: string, allowed: any): Promise<any> {
    if (!Object.keys(allowed).length) throw new BadRequestException('nothing_to_update');
    const res = await this.companyModel.findOneAndUpdate({ id: { $eq: id } }, { $set: allowed }, { new: true }).lean();
    if (!res) throw new NotFoundException('Company not found');
    return res;
  }

  /** Admin: remove a tier network from a company. */
  async deleteNetwork(companyId: string, networkId: string): Promise<any> {
    const res = await this.networkModel.deleteOne({ id: { $eq: networkId }, company_id: { $eq: companyId } });
    if (!res.deletedCount) throw new NotFoundException('Network not found');
    return { ok: true };
  }

  // Networks
  /**
   * Public network projection. A disabled insurer remains available in the
   * administrative catalogue and historical contracts, but cannot be selected
   * by a new patient/provider flow. Explicitly retired networks are likewise
   * withheld while their records remain fully recoverable by administrators.
   */
  async listNetworks(companyId: string): Promise<InsuranceNetwork[]> {
     const company = await this.companyModel.findOne(scoped({ id: { $eq: companyId }, is_active: true }), { _id: 1 } as any).lean();
    if (!company) return [];
    return this.networkModel.find(scoped({ company_id: companyId, catalog_status: { $ne: 'retired' } })).lean();
  }

  async createNetwork(companyId: string, data: any): Promise<InsuranceNetwork> {
    const comp = await this.companyModel.findOne({ id: { $eq: companyId } });
    if (!comp) throw new NotFoundException('Company not found');
    return this.networkModel.create({ ...data, company_id: companyId });
  }

  // Coverage Rules
  async listRules(networkId: string): Promise<CoverageRule[]> {
    // A request read also proves the parent network belongs to its market, so
    // another market's tier never answers here even if a rule row was stamped
    // inconsistently; no-context reads keep today's behaviour exactly.
    if (currentMarketContext()) {
      const network = await this.networkModel.findOne(scoped({ id: { $eq: networkId } }), { _id: 1 } as any).lean();
      if (!network) return [];
    }
    return this.ruleModel.find(scoped({ network_id: networkId })).lean();
  }

  async createRule(networkId: string, data: any): Promise<CoverageRule> {
    const net = await this.networkModel.findOne({ id: { $eq: networkId } });
    if (!net) throw new NotFoundException('Network not found');
    return this.ruleModel.create({ ...data, network_id: networkId });
  }

  // Check Coverage
  async checkCoverage(
    patientId: string,
    query: {
      provider_id?: string;
      facility_id?: string;
      service_type: string; // consultation, pharmacy, lab, radiology, nursing
      service_key?: string; // e.g. cardiology, cbc-test
    }
  ) {
    const patient = (await this.patientModel.findOne({ user_id: { $eq: patientId } }).lean()) as any;
    if (!patient || !patient.insurance || !patient.insurance.provider) {
      return {
        covered: false,
        reason: 'Patient has no registered insurance policy',
        copay_percent: 100,
        copay_flat: 0,
        requires_preauth: false,
      };
    }

    const patientIns = patient.insurance; // { provider: 'bupa', network: 'gold', policy_number: '...', class: 'A' }
    
    // LOCAL eligibility check — provider enters approval result manually in their system
    // Insurance data is collected from the patient and sent with the booking request; nothing asks an insurer.
    // Provider performs approval on their clinic/hospital system and enters result in provider app.

    // Find provider or facility contracts for copay details
    let contracts: InsuranceNetworkContract[] = [];
    let name = '';

    if (query.provider_id) {
      const provider = await this.providerModel.findOne({ id: { $eq: query.provider_id } }).lean();
      if (provider) {
        contracts = provider.insurance_contracts || [];
        name = provider.name_ar;
      }
    } else if (query.facility_id) {
      const facility = await this.facilityModel.findOne({ id: { $eq: query.facility_id } }).lean();
      if (facility) {
        contracts = facility.insurance_contracts || [];
        name = facility.name_ar;
      }
    }

    // Match patient insurance company & network code
    const matchingContract = contracts.find(c => 
      // the policy names its insurer by id, code and display name (one shape): the contract's company matches any of them
      policyCompanyKeys(patientIns).some((k) => k.toLowerCase() === c.company_id.toLowerCase()) &&
      c.network_id.toLowerCase() === patientIns.network.toLowerCase() &&
      (c.covered_classes.length === 0 || c.covered_classes.includes(policyClass(patientIns)))
    );

    if (!matchingContract) {
      return {
        covered: false,
        reason: `Provider/Facility does not accept patient's insurance network (${patientIns.provider} - ${patientIns.network})`,
        copay_percent: 100,
        copay_flat: 0,
        requires_preauth: false,
        patient_policy: patientIns,
        manual_approval_required: true,
      };
    }

    // Now check if there is a coverage rule for this service
    // Find network
    const network = await this.networkModel.findOne({ 
      company_id: matchingContract.company_id, 
      code: matchingContract.network_id 
    }).lean();

    let rule: CoverageRule | null = null;
    if (network) {
      // Find rules matching network
      const rules = await this.ruleModel.find({ network_id: network.id, service_type: query.service_type }).lean();
      // Look for specific key first, then fallback to general service_type
      rule = rules.find(r => r.service_key === query.service_key) || rules.find(r => !r.service_key) || null;
    }

    const copayPercent = rule ? rule.copay_percent : matchingContract.copay_percent;
    const copayFlat = rule ? Math.min(rule.copay_flat_limit, matchingContract.copay_flat) : matchingContract.copay_flat;
    const requiresPreauth = rule ? rule.requires_preauth : false;

    return {
      covered: true,
      provider_name: name,
      company_id: matchingContract.company_id,
      company_name_ar: matchingContract.company_name_ar,
      network_id: matchingContract.network_id,
      network_name_ar: matchingContract.network_name_ar,
      class: policyClass(patientIns),
      copay_percent: copayPercent,
      copay_flat: copayFlat,
      requires_preauth: requiresPreauth,
      patient_policy: patientIns,
      manual_approval_required: true,
    };
  }

  /** Real insurance-card OCR through the AI vision gateway. Never invents fields. */
  async ocrExtract(fileData: any) {
    const base64 = fileData?.image_base64 || fileData?.file;
    if (!base64 || typeof base64 !== 'string' || base64.length < 100 || base64 === 'base64_simulated_data') {
      throw new BadRequestException('card image (image_base64) is required');
    }
    const prompt = `Read this Saudi health insurance card image and extract the fields as ONLY valid JSON:
{ "provider": string|null, "policy_number": string|null, "member_name": string|null, "national_id": string|null, "network": string|null, "class": string|null, "expiry_date": string|null }
Use null for any field not clearly visible. Do not guess.`;
    try {
      const r = await this.ai.generate({ prompt, feature: 'insuranceCardOcr', imageBase64: base64, mimeType: fileData?.mime_type || 'image/jpeg' });
      const data = JSON.parse(this.cleanJson(r.text));
      // Strip anything the model could not actually see
      const extracted: any = {};
      for (const k of ['provider', 'policy_number', 'member_name', 'national_id', 'network', 'class', 'expiry_date']) {
        if (data?.[k]) extracted[k] = String(data[k]).slice(0, 120);
      }
      if (!Object.keys(extracted).length) {
        throw new ServiceUnavailableException('تعذّر استخراج بيانات البطاقة — أدخلها يدويًا');
      }
      return { success: true, extracted_data: extracted };
    } catch (e: any) {
      if (e instanceof ServiceUnavailableException || e instanceof BadRequestException) throw e;
      throw new ServiceUnavailableException('تعذّر مسح البطاقة حاليًا — أدخل البيانات يدويًا');
    }
  }

  /** Stores the uploaded policy on the patient profile as UNVERIFIED pending review. */
  async uploadPolicy(fileData: any, patientId?: string) {
    const policyNumber = String(fileData?.policy_number || '').trim();
    const provider = String(fileData?.provider || '').trim();
    if (!policyNumber || !provider) {
      throw new BadRequestException('provider and policy_number are required');
    }
    // One writer, one shape (common/insurance-policy.ts): merged over what is saved, so the card figures survive; `verified` is always false.
    const company: any = await this.companyModel.findOne(insuranceCompanyFilter(String(fileData.company_id || provider))).lean();
    const current: any = patientId ? await this.patientModel.findOne({ user_id: patientId }, { _id: 0, insurance: 1 }).lean() : null;
    const doc: any = buildPatientPolicy(current?.insurance, { ...fileData, provider, policy_number: policyNumber }, company);
    if (patientId) {
      await this.patientModel.findOneAndUpdate(
        { user_id: patientId },
        { $set: { insurance: doc } },
        { upsert: true, new: true },
      );
    }
    return { success: true, policy: doc };
  }

  /** LJ-02: a claim is filed against a real paid booking; the server sets the
   * status/date and ignores any client-supplied status or submitted_at. */
  async submitClaim(patientId: string, claimData: any) {
    const bookingKind = String(claimData?.booking_kind || '').trim().toLowerCase();
    const bookingId = String(claimData?.booking_id || '').trim();
    const collection = InsuranceService.CLAIM_BOOKING_COLLECTIONS[bookingKind];
    if (!collection) throw new BadRequestException('booking_kind must be pharmacy|consultation|lab|radiology|nursing');
    if (!bookingId) throw new BadRequestException('booking_id is required');
    if (!this.conn) throw new ServiceUnavailableException('claim_store_unavailable');

    // Pharmacy orders live in pharmacy_orders (owner in patient_account_id, amount in totals.total);
    // `orders` only holds legacy cart checkouts.
    const booking: any = (collection === 'orders'
      ? await this.conn.collection('pharmacy_orders').findOne({ id: { $eq: bookingId } } as any)
      : null) || await this.conn.collection(collection).findOne({ id: { $eq: bookingId } } as any);
    const owner = booking ? String(booking.patient_id ?? booking.patient_account_id ?? '') : '';
    if (!booking || owner !== String(patientId)) throw new NotFoundException('owned_booking_not_found');

    // one claim per booking: an open one (pending, facility-approved or reimbursed) blocks a second. Checked before the paid amount: a booking whose
    // reimbursement refunded everything has nothing left "paid", and the patient must be told the claim exists, not that it was never paid.
    const open = await this.claimModel.findOne({ booking_kind: bookingKind, booking_id: bookingId, status: { $in: [...OPEN_CLAIM_STATUSES] } });
    if (open) throw new ConflictException('claim_already_filed');

    // A reimbursement is for what the patient paid, never for an amount the client types: the settled card payments of the
    // booking (less what was already refunded), else the cash the provider recorded as collected. A claim above that is cut to it.
    const kindKey = bookingKind === 'order' ? 'pharmacy' : bookingKind === 'appointment' ? 'consultation' : bookingKind;
    const paidRows: any[] = await this.conn.collection('transactions').find(
      { booking_kind: kindKey, booking_id: { $eq: bookingId }, status: { $in: ['paid', 'partially_refunded'] } } as any,
      { projection: { amount: 1, refunded_amount: 1, _id: 0 } },
    ).toArray();
    let card = paidRows.reduce((sum, r) => sum + Number(r.amount || 0) - Number(r.refunded_amount || 0), 0);
    // an insured booking's co-pay is paid on its insurance request, not on the booking
    if (!(card > 0)) card = copayRefundable(await findCopayTransaction(this.conn as never, booking, bookingId));
    const paid = Math.round((card > 0 ? card : Number(booking.collection_proof?.amount_collected || 0)) * 100) / 100;
    if (!(paid > 0)) throw new BadRequestException('booking_not_paid');
    const asked = Number(claimData?.amount);
    const amount = asked > 0 ? Math.min(Math.round(asked * 100) / 100, paid) : paid;

    // the unique index (claim_one_open_per_booking) settles two submits in the same instant: the loser gets the same answer as the check above
    const claim = await this.claimModel.create({
      patient_id: patientId,
      service: String(claimData?.service || claimData?.claim_type || bookingKind).trim(),
      claim_type: String(claimData?.claim_type || bookingKind).trim(),
      booking_kind: bookingKind,
      booking_id: bookingId,
      amount,
      covered: 0,
      status: 'pending',
      service_date: claimData?.service_date || booking.scheduled_at || booking.createdAt,
      attachment_url: claimData?.attachment_url,
      note: claimData?.note,
      date: new Date().toISOString(),
    }).catch((e: any) => { if (e?.code === 11000) throw new ConflictException('claim_already_filed'); throw e; });
    return {
      success: true,
      claim_id: claim.id,
      id: claim.id,
      status: claim.status,
      submitted_at: claim.date,
    };
  }

  async getClaims(patientId: string) {
    return this.claimModel.find({ patient_id: patientId }).sort({ createdAt: -1 }).lean();
  }

  /** Admin/insurer decision. Approval reimburses the patient through RefundExecutor. */
  async decideClaim(adminUser: any, id: string, approve: boolean, note?: string) {
    const claim: any = await this.claimModel.findOne({ id: { $eq: id } });
    if (!claim) throw new NotFoundException('claim not found');
    // the one claim state machine (common/claim-state.ts): a claim the facility approved can be reimbursed; a decided one cannot be decided again
    nextClaimStatus(approve ? 'reimburse' : 'admin_reject', claim.status);
    if (approve) {
      if (!this.refundExec) throw new ServiceUnavailableException('refund_executor_unavailable');
      await this.refundExec.execute({
        refund_id: claim.id,
        booking_kind: claim.booking_kind,
        booking_id: claim.booking_id,
        patient_id: claim.patient_id,
        amount: Number(claim.amount),
        reason: note || 'insurance claim reimbursement',
        actor_id: adminUser.id,
      });
      claim.status = 'reimbursed';
      claim.refund_id = claim.id;
    } else {
      claim.status = 'rejected';
    }
    claim.decided_by = adminUser.id;
    claim.decided_at = new Date();
    claim.decision_note = note;
    await claim.save();
    return claim.toObject();
  }

  adminClaims(status?: string) {
    // String(): a query object (?status[$ne]=x) must not become a Mongo operator.
    const filter = status ? { status: { $eq: String(status) } } : {};
    return this.claimModel.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  }
}

@Controller('admin/insurance/claims')
@Roles(UserRole.ADMIN)
@UseGuards(JwtAuthGuard)
export class AdminInsuranceClaimsController {
  constructor(private readonly svc: InsuranceService) {}

  @RequirePermissions(Permission.INSURANCE_MANAGE)
  @Get() list(@Query('status') status?: string) { return this.svc.adminClaims(status); }

  @StepUp()
  @RequirePermissions(Permission.INSURANCE_MANAGE)
  @Post(':id/decide') decide(@CurrentUser() u: any, @Param('id') id: string, @Body() body: DecideClaimDto) {
    return this.svc.decideClaim(u, id, body?.approve === true, body?.note);
  }
}

@ApiTags('Insurance')
@Controller('insurance')
@UseGuards(JwtAuthGuard)
export class InsuranceController {
  constructor(private svc: InsuranceService) {}

  @Get('active')
  @ApiBearerAuth(NABDAH_ACCESS_TOKEN_SECURITY_SCHEME)
  @ApiOperation({
    summary: 'Get the authenticated patient’s active insurance projection',
    description: 'Returns `insurance_details` as a zero-or-one `policies` collection for active-policy consumers. It is not interchangeable with the editable `insurance` object from `GET /users/me/insurance`.',
  })
  @ApiOkResponse({
    description: 'Zero or one active `insurance_details` record for the authenticated patient.',
    schema: {
      type: 'object',
      required: ['policies'],
      properties: {
        policies: {
          type: 'array',
          maxItems: 1,
          description: 'Active-policy projection populated from `insurance_details` when present.',
          items: { type: 'object', additionalProperties: true },
        },
      },
    },
  })
  @ApiUnauthorizedResponse({ description: 'Missing, malformed, or expired bearer token.' })
  @ApiForbiddenResponse({ description: 'Guest accounts cannot access insurance operations.' })
  async getActivePolicies(@Req() req: any) {
    const profile = await this.svc.getActiveProjection(req.user.id);
    return { policies: profile?.insurance_details ? [profile.insurance_details] : [] };
  }

  @Public()
  @PublicCache(300, ['insurance'], { varyMarket: true })
  @Get('companies')
  @ApiBearerAuth(NABDAH_ACCESS_TOKEN_SECURITY_SCHEME)
  @ApiOperation({
    summary: 'List active insurance companies and their plan tiers',
    description: 'Single source of truth for active company catalog entries and embedded plan tiers. Legacy/inactive records remain administratively retrievable and are never deleted.',
  })
  @ApiOkResponse({
    description: 'Active insurance companies with sorted plan tiers.',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name_ar: { type: 'string' },
          name_en: { type: 'string' },
          plans: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                code: { type: 'string' },
                name_ar: { type: 'string' },
                name_en: { type: 'string' },
                tier_level: { type: 'number' },
              },
              additionalProperties: true,
            },
          },
        },
        additionalProperties: true,
      },
    },
  })
  @ApiUnauthorizedResponse({ description: 'Missing, malformed, or expired bearer token.' })
  @ApiForbiddenResponse({ description: 'Guest accounts cannot access insurance operations.' })
  companies() {
    return this.svc.listCompanies();
  }

  /**
   * Admin directory: ALL companies (active + disabled) with their tier networks
   * embedded — powers the admin insurance-companies management screen.
   */
  @RequirePermissions(Permission.INSURANCE_MANAGE)
  @Get('companies/all')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async allCompanies() {
    return this.svc.listAllCompaniesWithNetworks();
  }

  @StepUp()
  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.INSURANCE_MANAGE)
  @Post('companies')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  createCompany(@Body() b: CreateCompanyDto) {
    return this.svc.createCompany(b);
  }

  /** Admin edit (whitelist): rename, logo, enable/disable. */
  @StepUp()
  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.INSURANCE_MANAGE)
  @Patch('companies/:id')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  updateCompany(@Param('id') id: string, @Body() b: UpdateCompanyDto) {
    const allowed: any = {};
    for (const k of [
      'name_ar', 'name_en', 'logo_url', 'logo_source_url', 'logo_sha256',
      'regulatory_source_url', 'entity_type', 'catalog_status', 'provenance',
      'superseded_by_company_id',
    ]) {
      if (typeof b?.[k] === 'string' && b[k].trim()) allowed[k] = b[k].trim();
    }
    if (typeof b?.catalog_version === 'number' && Number.isInteger(b.catalog_version) && b.catalog_version > 0) {
      allowed.catalog_version = b.catalog_version;
    }
    if (b?.logo_verified_at && !Number.isNaN(Date.parse(b.logo_verified_at))) {
      allowed.logo_verified_at = new Date(b.logo_verified_at);
    }
    if (b?.retired_at && !Number.isNaN(Date.parse(b.retired_at))) {
      allowed.retired_at = new Date(b.retired_at);
    }
    if (typeof b?.is_active === 'boolean') allowed.is_active = b.is_active;
    return this.svc.updateCompany(id, allowed);
  }

  /** Admin: delete a tier (network) from a company. */
  @StepUp()
  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.INSURANCE_MANAGE)
  @Delete('companies/:companyId/networks/:networkId')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  deleteNetwork(@Param('companyId') companyId: string, @Param('networkId') networkId: string) {
    return this.svc.deleteNetwork(companyId, networkId);
  }

  @Public()
  @Get('companies/:companyId/networks')
  networks(@Param('companyId') companyId: string) {
    return this.svc.listNetworks(companyId);
  }

  @StepUp()
  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.INSURANCE_MANAGE)
  @Post('companies/:companyId/networks')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  createNetwork(@Param('companyId') companyId: string, @Body() b: CreateInsuranceNetworkDto) {
    return this.svc.createNetwork(companyId, b);
  }

  @Public()
  @Get('networks/:networkId/rules')
  rules(@Param('networkId') networkId: string) {
    return this.svc.listRules(networkId);
  }

  @StepUp()
  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.INSURANCE_MANAGE)
  @Post('networks/:networkId/rules')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  createRule(@Param('networkId') networkId: string, @Body() b: CreateCoverageRuleDto) {
    return this.svc.createRule(networkId, b);
  }

  // SEC-6 (DS-03) duplicate-route dedupe: GET insurance/coverage-check is served by InsuranceFlowController
  // (insurance-engine, reached first through HomeCareModule's import of InsuranceEngineModule), whose answer
  // ({eligible, has_policy, policy, note_code, live_check:false}) is the shape the web coverage page parses
  // and the live journey asserts. The copy here was shadowed and is removed. checkCoverage()
  // (contract-rule lookup) stays as a service method with its spec; re-exposing it needs its own route.

  @SelfService()
  @Post('ocr-extract')
  ocrExtract(@Body() body: OcrExtractDto) {
    return this.svc.ocrExtract(body);
  }

  @SelfService()
  @Post('upload-policy')
  uploadPolicy(@CurrentUser() u: any, @Body() body: UploadPolicyDto) {
    return this.svc.uploadPolicy(body, u?.id);
  }

  @SelfService()
  @Post('claims/submit')
  submitClaim(@CurrentUser() u: any, @Body() body: SubmitClaimDto) {
    return this.svc.submitClaim(u.id, body);
  }

  @Get('claims')
  getClaims(@CurrentUser() u: any) {
    return this.svc.getClaims(u.id);
  }
}

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: 'InsuranceCompany', schema: InsuranceCompanySchema },
      { name: 'InsuranceNetwork', schema: InsuranceNetworkSchema },
      { name: 'CoverageRule', schema: CoverageRuleSchema },
      { name: 'ProviderProfile', schema: ProviderProfileSchema },
      { name: 'Facility', schema: FacilitySchema },
      { name: 'PatientProfile', schema: PatientProfileSchema },
      { name: 'InsuranceClaim', schema: InsuranceClaimSchema },
    ]),
    AiModule,
    FinanceEngineModule,
  ],
  controllers: [InsuranceController, AdminInsuranceClaimsController],
  providers: [InsuranceService],
  exports: [InsuranceService, MongooseModule],
})
export class InsuranceModule {}
