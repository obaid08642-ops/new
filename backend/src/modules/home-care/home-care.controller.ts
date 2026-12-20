import { Controller, Get, Param, Post, Put, Delete, Query, UseGuards, Body, NotFoundException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { UseInterceptors } from '@nestjs/common';
import { StripInternalReviewFieldsInterceptor } from '../../common/strip-internal-fields';
import { catalogueSortSpec } from '../catalogue-ranking/catalogue-ranking';
import { InjectModel, InjectConnection } from '@nestjs/mongoose';
import { Model, Connection } from 'mongoose';
import { JwtAuthGuard, Public, CurrentUser, SelfService, Roles } from '../../common/auth.guard';
import { ForbiddenException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { v4 as uuid } from 'uuid';
import { HomeCareBooking, NursingBookingState, HomeCareService, NurseProvider } from '../../schemas/home-care.schema';
import { WorkflowEngineService } from '../workflow-engine/workflow-engine.module';
import { HomeCareSvc } from './home-care.service';
import { UserRole } from '../../common/enums';
import { CreateNoteDto, CreateBookingDto, ArriveAtPatientDto, TriggerEmergencyDto, CompleteVisitDto, VisitPositionDto } from './home-care.dto';
import { CreateHomeCareCatalogDto, UpdateHomeCareCatalogDto, ApproveCatalogDto, BulkApproveCatalogDto } from './home-care.dto';

import { Permission, RequirePermissions } from '../../common/permissions';
import { PublicCache } from '../../common/public-cache.decorator';
import { applyCatalogueMarketScope, catalogueListGate, resolveCatalogueContextScopeFromDb, resolveCatalogueSelectorScopeFromDb } from '../markets/catalogue/catalogue-market-scope';
@UseGuards(JwtAuthGuard)
@Controller('nursing')
@UseInterceptors(StripInternalReviewFieldsInterceptor)
export class NursingController {
  constructor(
    @InjectModel('HomeCareBooking') private readonly bkgModel: Model<HomeCareBooking>,
    @InjectModel('HomeCareService') private readonly serviceModel: Model<HomeCareService>,
    @InjectModel('NurseProvider') private readonly nurseModel: Model<NurseProvider>,
    @InjectConnection() private readonly conn: Connection,
    private readonly events: EventEmitter2,
    private readonly engine: WorkflowEngineService,
    private readonly homeSvc: HomeCareSvc,
  ) {}

  private isAdmin(user: any): boolean {
    return user?.role === 'admin' || user?.role === 'super_admin';
  }

  private isNursingProvider(user: any): boolean {
    return ['nurse', 'nursing', 'home_care', 'hospital'].includes(String(user?.role || '').toLowerCase())
      || ['nurse', 'nursing', 'home_care', 'hospital'].includes(String(user?.provider_type || user?.providerType || '').toLowerCase());
  }

  private async findVisit(id: string): Promise<any> {
    const b = await this.bkgModel.findOne({ id });
    if (!b) throw new NotFoundException('Visit not found');
    return b;
  }

  private assertReadAccess(b: any, user: any): void {
    if (this.isAdmin(user)) return;
    if (b.patient_id === user?.id) return;
    if (this.isNursingProvider(user) && b.provider_id === user?.id) return;
    throw new ForbiddenException('visit access denied');
  }

  private assertProviderMutation(b: any, user: any, allowUnassigned = false): void {
    if (this.isAdmin(user)) return;
    if (!this.isNursingProvider(user)) throw new ForbiddenException('nursing provider role required');
    if (b.provider_id !== user?.id && !(allowUnassigned && !b.provider_id)) {
      throw new ForbiddenException('visit is not assigned to this provider');
    }
  }

  // ---- Nursing progress notes (vitals + clinical note per patient) ----
  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('notes')
  async createNote(@CurrentUser() u: any, @Body() body: CreateNoteDto) {
    const patientId = String(body?.patient_id || '').trim();
    const bookingId = String(body?.booking_id || '').trim();
    if (!patientId || !bookingId) throw new BadRequestException('patient_id and booking_id are required');
    const booking: any = await this.findVisit(bookingId);
    if (booking.patient_id !== patientId) throw new BadRequestException('patient/booking mismatch');
    this.assertProviderMutation(booking, u);
    const note = String(body?.note || '').trim().slice(0, 4000);
    if (!note) throw new BadRequestException('note is required');
    const vitals: any = {};
    for (const k of ['bp', 'pulse', 'temp', 'spo2', 'glucose']) {
      if (body?.vitals?.[k]) vitals[k] = String(body.vitals[k]).slice(0, 20);
    }
    const doc = {
      id: uuid(),
      patient_id: patientId,
      nurse_id: u.id,
      booking_id: bookingId,
      note,
      vitals,
      createdAt: new Date(),
    };
    await this.conn.db.collection('nursing_notes').insertOne(doc as any);
    const { _id, ...rest } = doc as any;
    return rest;
  }

  @Get('notes/:patientId')
  async listNotes(@CurrentUser() u: any, @Param('patientId') patientId: string): Promise<any[]> {
    if (!this.isAdmin(u) && u?.id !== patientId) {
      if (!this.isNursingProvider(u)) throw new ForbiddenException('notes access denied');
      const assigned = await this.bkgModel.findOne({ patient_id: patientId, provider_id: u.id });
      if (!assigned) throw new ForbiddenException('notes access denied');
    }
    return this.conn.db.collection('nursing_notes')
      .find({ patient_id: patientId }, { projection: { _id: 0 } } as any)
      .sort({ createdAt: -1 }).limit(100).toArray();
  }

  // 1. SERVICES CATALOG (Pillar 2)
  // Body depends on the resolved market (context leg when no ?market=): the shared cache must vary by it,
  // or one market's nursing catalogue is served to another from the edge.
  @PublicCache(120, ['catalog', 'nursing'], { varyMarket: true })
  @Public() @Get('catalog')
  async getCatalog(@Query('sort') sort?: string, @Query('market') market?: string) {
    // Same market scope as /home-care/services (was unscoped): ?market= selector, else request
    // market; an unserved/unknown selector closes the list empty.
    const gate = await catalogueListGate(this.serviceModel.db as never, market);
    if (gate.state === 'closed') return [];
    const filter: any = { active: true, is_deleted: { $ne: true }, public_eligibility: true, medical_review_status: 'approved' };
    applyCatalogueMarketScope(filter, gate.state === 'market'
      ? await resolveCatalogueSelectorScopeFromDb(this.serviceModel.db as never, 'nursing_service', gate.market_id)
      : await resolveCatalogueContextScopeFromDb(this.serviceModel.db as never, 'nursing_service'));
    return this.serviceModel.find(filter).sort(catalogueSortSpec(sort)).lean();
  }

  // --- Admin Catalog CRUD (nursing/home-care services) ---
  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.CATALOG_READ)
  @Get('admin/catalog')
  @UseGuards(JwtAuthGuard)
  adminCatalog(@CurrentUser() u: any) { return this.homeSvc.adminCatalog(u); }

  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.CATALOG_CREATE)
  @Post('admin/catalog')
  @UseGuards(JwtAuthGuard)
  async createCatalog(@CurrentUser() u: any, @Body() b: CreateHomeCareCatalogDto) {
    return this.homeSvc.createCatalog(u, b);
  }

  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.CATALOG_UPDATE)
  @Put('admin/catalog/:id')
  @UseGuards(JwtAuthGuard)
  async updateCatalog(@CurrentUser() u: any, @Param('id') id: string, @Body() b: UpdateHomeCareCatalogDto) {
    return this.homeSvc.updateCatalog(u, id, b);
  }

  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.CATALOG_DELETE_RESTORE)
  @Delete('admin/catalog/:id')
  @UseGuards(JwtAuthGuard)
  async deleteCatalog(@CurrentUser() u: any, @Param('id') id: string) {
    return this.homeSvc.deleteCatalog(u, id);
  }

  // P6.0: medical-review decision (approve surfaces the item publicly).
  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.CATALOG_UPDATE)
  @Post('admin/catalog/:id/approve')
  @UseGuards(JwtAuthGuard)
  async approveCatalog(@CurrentUser() u: any, @Param('id') id: string, @Body() b: ApproveCatalogDto) {
    return this.homeSvc.approveCatalogItem(u, id, b.approve !== false);
  }

  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.CATALOG_UPDATE)
  @Post('admin/catalog/bulk-approve')
  @UseGuards(JwtAuthGuard)
  async bulkApproveCatalog(@CurrentUser() u: any, @Body() b: BulkApproveCatalogDto) {
    return this.homeSvc.bulkApproveCatalog(u, b.ids, b.approve !== false);
  }

  // 1b. PATIENT BOOKINGS (canonical booking API — parity with labs/radiology
  // direct booking; the service enforces required fields + 3-minute idempotent
  // replay). POST /home-care/bookings is a thin alias of this same call.
  @SelfService()
  @Post('bookings')
  async createBooking(@CurrentUser() u: any, @Body() b: CreateBookingDto) { return this.homeSvc.book(u, b); }

  @Get('bookings/mine')
  async myBookings(@CurrentUser() u: any) { return this.homeSvc.mineFor(u); }

  @SelfService()
  @Post('bookings/:id/cancel')
  async cancelBooking(@CurrentUser() u: any, @Param('id') id: string) { return this.homeSvc.cancel(id, u); }

  // 2. FETCH ACTIVE VISITS (Pillar 3)
  @Get('visits')
  async getVisits(@Query('provider_id') provider_id: string, @CurrentUser() user: any) {
    if (!this.isAdmin(user) && !this.isNursingProvider(user)) throw new ForbiddenException('nursing provider role required');
    const pId = this.isAdmin(user) ? (provider_id || undefined) : user.id;
    return this.bkgModel.find(pId ? { provider_id: pId } : {}).sort({ scheduled_at: 1 }).lean();
  }
  
  @Get('visits/:id')
  async getVisitById(@Param('id') id: string, @CurrentUser() user: any) {
    const v: any = await this.findVisit(id);
    this.assertReadAccess(v, user);
    return v.toObject ? v.toObject() : v;
  }

  // 3. FIELD-OPS STATE MACHINE (Pillar 4 & 5)
  
  @Get('visits/:id/tracking')
  async getVisitTracking(@Param('id') id: string, @CurrentUser() user: any) {
    const b: any = await this.findVisit(id);
    this.assertReadAccess(b, user);

    const destLat = b.patient_location?.lat ?? null;
    const destLng = b.patient_location?.lng ?? null;
    const curLat = b.gps_tracking?.current_lat ?? null;
    const curLng = b.gps_tracking?.current_lng ?? null;

    // ETA only computable when both nurse position and destination are known.
    // Straight-line distance at 30 km/h average urban speed — honest estimate, null otherwise.
    let eta: number | null = null;
    if (curLat != null && curLng != null && destLat != null && destLng != null) {
      const km = this.haversineKm(curLat, curLng, destLat, destLng);
      eta = Math.max(1, Math.round((km / 30) * 60));
    }

    return {
      booking_id: b.id,
      nurse_phone: b.provider_phone || null,
      hospital_lat: destLat,
      hospital_lng: destLng,
      current_lat: curLat,
      current_lng: curLng,
      eta_minutes: eta,
      status: b.state,
      // Clinical report — present only after the visit report was submitted
      vitals: (b as any).vitals && Object.keys((b as any).vitals).length ? (b as any).vitals : null,
      notes: (b as any).clinical_notes || null,
      // #647: the visit's steps as recorded (state_history), oldest first, for the tracking timeline.
      steps: (Array.isArray(b.state_history) ? b.state_history : [])
        .map((entry: any) => ({ status: entry?.to || null, at: entry?.at ? new Date(entry.at).toISOString() : null }))
        .filter((entry: any) => entry.status && entry.at),
    };
  }

  private haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  /**
   * Compatibility guard. This command previously confirmed a visit directly,
   * bypassing payment/coverage, approved-provider-account and capacity gates.
   * It remains explicitly unavailable until the governed nursing offer command
   * is introduced with these dependencies.
   */
  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('visits/:id/respond')
  respondToVisit() {
    throw new ServiceUnavailableException('legacy_nursing_visit_response_disabled_pending_governed_payment_coverage_capacity_command');
  }

  /** Each visit step reaches the patient through the home-nursing notifications (NotificationsService onHomecareState). */
  private notifyPatientState(b: any) {
    this.events.emit('homecare.booking_state_changed', { booking_id: b.id, patient_id: b.patient_id, state: b.state, provider_id: b.provider_id });
  }

  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('visits/:id/transit')
  async startTransit(@Param('id') id: string, @CurrentUser() user: any) {
    const b: any = await this.findVisit(id);
    this.assertProviderMutation(b, user);
    if (b.state !== NursingBookingState.CONFIRMED) throw new BadRequestException('Invalid state transition');
    
    b.state = NursingBookingState.IN_TRANSIT;
    b.timers.transit_started_at = new Date();
    b.markModified('timers'); // Mixed Object: nested writes are untracked without this
    b.state_history.push({ from: NursingBookingState.CONFIRMED, to: b.state, at: new Date() });
    await b.save();

    // Emitting live GPS sync event for Patient App (Pillar 7.1)
    this.notifyPatientState(b);
    
    return { success: true, state: b.state };
  }

  /**
   * provider-journeys#25: the live position during the trip, in the same visit family as transit/arrive (the field
   * screen used the older /home-care/bookings/:id/gps). Stored where the patient's tracking reads it (gps_tracking).
   */
  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('visits/:id/position')
  async updatePosition(@Param('id') id: string, @Body() body: VisitPositionDto, @CurrentUser() user: any) {
    const b: any = await this.findVisit(id);
    this.assertProviderMutation(b, user);
    if (![NursingBookingState.IN_TRANSIT, NursingBookingState.ARRIVED].includes(b.state)) throw new BadRequestException('visit_not_in_transit');
    b.gps_tracking = { ...(b.gps_tracking || {}), current_lat: body.lat, current_lng: body.lng, last_updated: new Date() };
    b.markModified('gps_tracking');
    await b.save();
    return { ok: true };
  }

  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('visits/:id/arrive')
  async arriveAtPatient(@Param('id') id: string, @Body() body: ArriveAtPatientDto, @CurrentUser() user: any) {
    const b: any = await this.findVisit(id);
    this.assertProviderMutation(b, user);
    
    if (b.state !== NursingBookingState.IN_TRANSIT) throw new BadRequestException('Invalid state transition');
    if (!Number.isFinite(body?.lat) || !Number.isFinite(body?.lng) || body.lat < -90 || body.lat > 90 || body.lng < -180 || body.lng > 180) {
      throw new BadRequestException('valid lat/lng required');
    }
    // Strict Geofencing check (< 500m logic in actual implementation)
    const patientLat = b.address?.lat;
    const patientLng = b.address?.lng;
    
    if (Number.isFinite(patientLat) && Number.isFinite(patientLng)) {
      // Simplified distance check (using 500m logic roughly)
      const dist = Math.sqrt(Math.pow(patientLat - body.lat, 2) + Math.pow(patientLng - body.lng, 2));
      if (dist > 0.005) { // Roughly 500m in degrees
        throw new BadRequestException('You are not close enough to the patient location (< 500m)');
      }
    }

    b.state = NursingBookingState.ARRIVED;
    b.timers.arrived_at = new Date();
    b.timers.no_show_timer_started_at = new Date(); // Start 10 min timer
    b.markModified('timers');
    b.gps_tracking.current_lat = body.lat;
    b.gps_tracking.current_lng = body.lng;
    // Older bookings saved the address as text only: the arrival could not be geofenced, say so on the record.
    b.gps_tracking.geofence = Number.isFinite(patientLat) && Number.isFinite(patientLng) ? 'verified' : 'no_patient_coordinates';
    b.markModified('gps_tracking');
    b.markModified('gps_tracking');
    b.state_history.push({ from: NursingBookingState.IN_TRANSIT, to: b.state, at: new Date() });
    await b.save();

    this.notifyPatientState(b);

    return { success: true, state: b.state };
  }

  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('visits/:id/start-care')
  async startCare(@Param('id') id: string, @CurrentUser() user: any) {
    const b: any = await this.findVisit(id);
    this.assertProviderMutation(b, user);
    
    if (b.state !== NursingBookingState.ARRIVED) throw new BadRequestException('Invalid state transition');
    const from = b.state;
    b.state = NursingBookingState.CARE_IN_PROGRESS;
    b.timers.care_started_at = new Date();
    b.markModified('timers');
    b.state_history.push({ from, to: b.state, at: new Date() });
    await b.save();
    this.notifyPatientState(b);

    return { success: true, state: b.state };
  }

  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('visits/:id/no-show')
  async triggerNoShow(@Param('id') id: string, @CurrentUser() user: any) {
    const b: any = await this.findVisit(id);
    this.assertProviderMutation(b, user);
    if (b.state !== NursingBookingState.ARRIVED) throw new BadRequestException('Must be arrived to trigger no-show');
    
    // Check 10-minute rule
    const startedAt = b.timers?.no_show_timer_started_at ? new Date(b.timers.no_show_timer_started_at).getTime() : 0;
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs < 10 * 60 * 1000) {
      throw new BadRequestException('Cannot trigger No-Show until 10 minutes have elapsed since arrival');
    }

    b.state = NursingBookingState.NO_SHOW;
    b.state_history.push({ from: NursingBookingState.ARRIVED, to: b.state, at: new Date() });
    await b.save();
    this.notifyPatientState(b);
    // screens-audit-3 gap 24: finance refunds `home_visit.patient_absent_percent` of what was paid (default 0: nothing)
    this.events.emit('homecare.booking_no_show', { booking_id: b.id, patient_id: b.patient_id, total: Number(b.total ?? b.total_price ?? 0) });

    return { success: true, state: b.state };
  }

  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('visits/:id/emergency-abort')
  async triggerEmergency(@Param('id') id: string, @Body() body: TriggerEmergencyDto, @CurrentUser() user: any) {
    const b: any = await this.findVisit(id);
    this.assertProviderMutation(b, user);
    if (!String(body?.reason || '').trim()) throw new BadRequestException('reason is required');
    if (![NursingBookingState.IN_TRANSIT, NursingBookingState.ARRIVED, NursingBookingState.CARE_IN_PROGRESS].includes(b.state)) throw new BadRequestException('Invalid state transition');
    const from = b.state;
    b.state = NursingBookingState.ESCALATED_EMERGENCY;
    b.emergency_escalation = { reason: String(body.reason).trim().slice(0, 1000), refunded_amount: 0, refund_status: 'pending_finance_review', at: new Date() };
    b.state_history.push({ from, to: NursingBookingState.ESCALATED_EMERGENCY, at: new Date() });
    await b.save();

    this.notifyPatientState(b);

    return { success: true, state: b.state };
  }

  @Roles(UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.ADMIN)
  @Post('visits/:id/complete')
  async completeVisit(@Param('id') id: string, @Body() body: CompleteVisitDto, @CurrentUser() user: any) {
    const b: any = await this.findVisit(id);
    this.assertProviderMutation(b, user);
    if (b.state !== NursingBookingState.CARE_IN_PROGRESS) throw new BadRequestException('Invalid state transition');
    const from = b.state;
    const { vitals, clinical_notes, recommendations, signature_base64 } = body;
    // provider-journeys#13: the patient's signature closes the visit (the field screen requires it; so does the server).
    if (!(typeof signature_base64 === 'string' && signature_base64.trim())) throw new BadRequestException('patient_signature_required');
    
    // Through the workflow engine like every other service: it emits `service.completed` exactly once, which is what credits the nurse's
    // earning and tells the patient. Writing the state directly (as this did) left the visit completed but never paid to the wallet.
    await this.engine.apply({
      kind: 'nursing', entity_id: b.id, from_domain: from, to_domain: NursingBookingState.COMPLETED,
      actor_account_id: user.id, actor_role: user.role, patient_account_id: b.patient_id, reason: 'visit_completed',
      mutate: async () => {
        b.state = NursingBookingState.COMPLETED;
        b.timers.completed_at = new Date();
        b.markModified('timers');
        b.vitals = vitals || b.vitals;
        b.clinical_notes = clinical_notes || b.clinical_notes;
        b.recommendations = recommendations || b.recommendations;
        b.patient_signature_base64 = signature_base64;
        b.state_history.push({ from, to: b.state, at: new Date() });
        await b.save();
        return b.toObject();
      },
    });

    this.notifyPatientState(b);
    
    if (b.referring_doctor_id) {
       this.events.emit('homecare.report_for_doctor', { booking_id: b.id, doctor_id: b.referring_doctor_id });
    }

    return { success: true, state: b.state };
  }

  // 15. Wallet Accounting Ledger (محفظة الممرض)
  @Get('wallet')
  async getWalletData(@CurrentUser() user: any, @Query('provider_id') providerId?: string) {
    // Ownership enforced: providers see only their own wallet; only admin/super_admin
    // may inspect another provider's ledger. No fabricated default provider.
    const isStaff = user?.role === 'admin' || user?.role === 'super_admin';
    if (!isStaff && !this.isNursingProvider(user)) throw new ForbiddenException('nursing provider role required');
    const pId = isStaff && providerId ? providerId : user?.id;
    if (!pId) throw new BadRequestException('provider context required');
    
    // Dynamically calculate from real bookings (Zero Placeholder validation)
    const bookings = await this.bkgModel.find({ provider_id: pId }).lean();
    
    let balance = 0;
    let pendingEscrow = 0;
    const transactions: any[] = [];
    const realAmount = (b: any) => {
      const n = Number(b?.service_fee ?? b?.total_price ?? b?.total ?? b?.price ?? 0);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    };

    for (const b of bookings) {
      const amount = realAmount(b);
      if (b.state === NursingBookingState.COMPLETED) {
        balance += amount;
        transactions.push({
          id: b.id + '-service',
          date: b.scheduled_at ? new Date(b.scheduled_at).toISOString().slice(0, 16).replace('T', ' ') : new Date((b as any).createdAt || Date.now()).toISOString().slice(0, 16).replace('T', ' '),
          amount,
          type: 'EARNING',
          title: `زيارة منزلية (طلب ${b.id})`
        });

        if (b.transportation_fee && b.transportation_fee > 0) {
          balance += b.transportation_fee;
          transactions.push({
            id: b.id + '-transport',
            date: b.scheduled_at ? new Date(b.scheduled_at).toISOString().slice(0, 16).replace('T', ' ') : new Date((b as any).createdAt || Date.now()).toISOString().slice(0, 16).replace('T', ' '),
            amount: b.transportation_fee,
            type: 'ALLOWANCE',
            title: `بدل مواصلات (طلب ${b.id})`
          });
        }
      } else {
        // Pending state bookings go to escrow; no synthetic amount is invented.
        pendingEscrow += amount;
      }
    }

    return {
      balance,
      pendingEscrow,
      transactions: transactions.reverse(),
    };
  }
}


/** Patient-web contract bridge. It deliberately exposes only a bounded booking view. */
@UseGuards(JwtAuthGuard)
@Controller('home-care')
@UseInterceptors(StripInternalReviewFieldsInterceptor)
export class HomeCareContractController {
  constructor(@InjectModel('HomeCareBooking') private readonly bookings: Model<HomeCareBooking>) {}

  @Get('bookings/:bookingId')
  async getOwnedBooking(@CurrentUser() user: any, @Param('bookingId') bookingId: string) {
    const booking: any = await this.bookings.findOne({ id: bookingId, patient_id: user?.id }).lean();
    if (!booking) throw new NotFoundException('home_care_booking_not_found');
    const timeline = (Array.isArray(booking.state_history) ? booking.state_history : [])
      .map((entry: any) => ({ status: entry?.to || entry?.state || null, at: entry?.at ? new Date(entry.at).toISOString() : null }))
      .filter((entry: any) => entry.status && entry.at);
    return {
      id: booking.id,
      status: booking.state,
      service_type: booking.service_name_ar || booking.service_name_en || null,
      scheduled_at: booking.scheduled_at ? new Date(booking.scheduled_at).toISOString() : null,
      nurse: {
        display_name: booking.provider_name || null,
        avatar_url: null,
      },
      timeline,
    };
  }
}
