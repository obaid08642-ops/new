/**
 * ╔════════════════════════════════════════════════════════════════╗
 * ║   UNIFIED PROVIDER JOBS LAYER                                  ║
 * ║   /provider/jobs/* — single inbox + actions for ALL provider   ║
 * ║   types (pharmacy / lab / radiology / nursing / doctor)        ║
 * ╚════════════════════════════════════════════════════════════════╝
 */
import { BadRequestException, Module, Controller, Get, Post, Param, Query, Body, UseGuards, Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { JwtAuthGuard, CurrentUser, Roles, getEffectiveRoles } from '../../common/auth.guard';
import { OrderSchema, OrderDocument } from '../../schemas/order.schema';
import { LabBookingSchema, LabBooking } from '../../schemas/lab.schema';
import { RadiologyBookingSchema, RadiologyBooking } from '../../schemas/radiology.schema';
import { HomeCareBookingSchema, HomeCareBooking } from '../../schemas/home-care.schema';
import { Appointment, AppointmentSchema } from '../../schemas/appointment.schema';
import { ProviderProfile, ProviderProfileSchema } from '../../schemas/provider-profile.schema';
import { User, UserSchema } from '../../schemas/user.schema';
import { BookingAttachmentSchema } from '../unified-bookings/booking-ops.module';
import { ServiceState, ServiceDomain, UserRole } from '../../common/enums';
import { toUniversal, domainStatesFor, WorkflowEngineService, WorkflowEngineModule } from '../workflow-engine/workflow-engine.module';
import { AcceptDto, RejectDto, StartDto, CompleteDto, InsuranceDto, ArrivedDto } from './provider-jobs.dto';
import { withholdBeforeAcceptance } from './provider-job-privacy';
import { acceptBlocker, completionBlocker } from './complete-guard';

type JobStatus = 'incoming' | 'active' | 'completed';

const PROVIDER_ROLES = ['provider', 'pharmacy', 'lab', 'radiology', 'doctor', 'home_care', 'nursing', 'nurse', 'hospital', 'admin'];

@Injectable()
export class ProviderJobsService {
  constructor(
    @InjectModel('Order') private orders: Model<OrderDocument>,
    @InjectModel('LabBooking') private labs: Model<LabBooking>,
    @InjectModel('RadiologyBooking') private rads: Model<RadiologyBooking>,
    @InjectModel('HomeCareBooking') private home: Model<HomeCareBooking>,
    @InjectModel(Appointment.name) private appts: Model<any>,
    @InjectModel('ProviderProfile') private providers: Model<any>,
    @InjectModel('User') private users: Model<any>,
    @InjectModel('BookingAttachment') private attachments: Model<any>,
    private engine: WorkflowEngineService,
  ) {}

  private kindAliases: Record<string, ServiceDomain> = {
    pharmacy: 'pharmacy', order: 'pharmacy',
    lab: 'lab', lab_booking: 'lab',
    radiology: 'radiology', radiology_booking: 'radiology',
    nursing: 'nursing', home_care: 'nursing', nursing_booking: 'nursing',
    consultation: 'consultation', doctor: 'consultation', appointment: 'consultation',
  };

  /** Statuses that map to a job bucket. */
  private bucket(universal: ServiceState): JobStatus | null {
    if (universal === ServiceState.ASSIGNED) return 'incoming';
    if ([ServiceState.CONFIRMED, ServiceState.IN_PROGRESS].includes(universal)) return 'active';
    if (universal === ServiceState.COMPLETED) return 'completed';
    return null;
  }

  /** Map an authenticated user.role + provider profile capabilities → allowed domains. */
  private async allowedKindsFor(user: any): Promise<Set<ServiceDomain>> {
    const all: ServiceDomain[] = ['pharmacy', 'lab', 'radiology', 'nursing', 'consultation'];
    if (user.role === 'admin' || user.role === 'provider') return new Set(all);
    const byRole: Record<string, ServiceDomain[]> = {
      pharmacy: ['pharmacy'],
      lab: ['lab'],
      radiology: ['radiology'],
      doctor: ['consultation'],
      home_care: ['nursing'],
      hospital: ['lab', 'radiology', 'consultation'],
      clinic: ['consultation'],
    };
    const base = getEffectiveRoles(user).map((r) => byRole[r]).find(Boolean) || [];
    // Provider profile may declare an explicit `capabilities` array that overrides defaults.
    try {
      const profile: any = await this.providers.findOne({ user_id: user.id }, { capabilities: 1, _id: 0 }).lean();
      const caps: string[] | undefined = profile?.capabilities;
      if (Array.isArray(caps) && caps.length) {
        const map: Record<string, ServiceDomain> = { lab: 'lab', labs: 'lab', radiology: 'radiology', pharmacy: 'pharmacy', consultation: 'consultation', doctor: 'consultation', nursing: 'nursing', home_care: 'nursing' };
        const fromCaps = caps.map(c => map[c]).filter(Boolean) as ServiceDomain[];
        if (fromCaps.length) return new Set(fromCaps);
      }
    } catch {}
    return new Set(base);
  }

  /** Unified provider job inbox across ALL 5 service domains. */
  async queue(user: any, status: JobStatus = 'incoming', kindFilter?: string) {
    const providerId = user.id;
    const allowedKinds = await this.allowedKindsFor(user);
    const filters: Record<string, string[]> = {
      incoming: ['ASSIGNED'].flatMap(u => ['pharmacy', 'lab', 'radiology', 'nursing', 'consultation'].map(k => `${k}:${u}`)),
      active: ['CONFIRMED', 'IN_PROGRESS'].flatMap(u => ['pharmacy', 'lab', 'radiology', 'nursing', 'consultation'].map(k => `${k}:${u}`)),
      completed: ['COMPLETED'].flatMap(u => ['pharmacy', 'lab', 'radiology', 'nursing', 'consultation'].map(k => `${k}:${u}`)),
    };

    const wantUniversals: ServiceState[] = status === 'incoming'
      ? [ServiceState.ASSIGNED]
      : status === 'active'
      ? [ServiceState.CONFIRMED, ServiceState.IN_PROGRESS]
      : [ServiceState.COMPLETED];

    // A new consultation, lab or radiology booking names its provider at creation and waits in REQUESTED (nothing is ever ASSIGNED for
    // these), so "incoming" for them is REQUESTED as well; the accept step enforces payment and insurance before it moves on.
    const NAMED_AT_CREATION: ServiceDomain[] = ['consultation', 'lab', 'radiology'];
    const universalsToDomainStates = (kind: ServiceDomain): string[] =>
      (status === 'incoming' && NAMED_AT_CREATION.includes(kind) ? [ServiceState.ASSIGNED, ServiceState.REQUESTED] : wantUniversals).flatMap(u => domainStatesFor(kind, u));

    const kindAllowed = (k: string) => allowedKinds.has(k as ServiceDomain) && (!kindFilter || this.kindAliases[kindFilter] === k);

    const [ordersJobs, labsJobs, radsJobs, homeJobs, apptsJobs] = await Promise.all([
      kindAllowed('pharmacy')
        ? this.orders.find({ pharmacy_id: providerId, state: { $in: universalsToDomainStates('pharmacy') as never } }, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(50).lean()
        : Promise.resolve([]),
      kindAllowed('lab')
        ? this.labs.find({ provider_account_id: providerId, state: { $in: universalsToDomainStates('lab') as never } }, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(50).lean()
        : Promise.resolve([]),
      kindAllowed('radiology')
        ? this.rads.find({ provider_account_id: providerId, state: { $in: universalsToDomainStates('radiology') as never } }, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(50).lean()
        : Promise.resolve([]),
      kindAllowed('nursing')
        ? this.home.find({ $or: [{ provider_id: providerId }, { account_id: providerId }], state: { $in: universalsToDomainStates('nursing') as never } }, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(50).lean()
        : Promise.resolve([]),
      kindAllowed('consultation')
        ? this.appts.find({ $or: [{ doctor_user_id: providerId }, { account_id: providerId }], status: { $in: universalsToDomainStates('consultation') as never } }, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(50).lean()
        : Promise.resolve([]),
    ]);

    const map = (kind: ServiceDomain, x: any) => ({
      kind,
      id: x.id,
      tracking_id: x.tracking_id || x.id,
      patient_id: x.patient_id,
      universal_state: toUniversal(kind, kind === 'consultation' ? x.status : x.state),
      domain_state: kind === 'consultation' ? x.status : x.state,
      total: x.total || x.totals?.total || x.price || 0,
      scheduled_at: x.scheduled_at || x.slot_start || null,
      title_ar: x.items?.[0]?.name_ar || x.service_name_ar || (kind === 'pharmacy' ? 'طلب صيدلية' : kind === 'lab' ? 'تحاليل' : kind === 'radiology' ? 'أشعة' : kind === 'nursing' ? 'رعاية منزلية' : 'استشارة'),
      payment_method: x.payment_method || 'cash',
      payment_status: x.payment_status || (x.payment_method === 'cash' ? 'cash_on_delivery' : 'pending'),
      // Nursing/facility detail depth: a home-care booking carries its insurer in
      // insurance_details (no top-level provider/member), so the queue fell back to
      // null and the nurse/facility decided blind on coverage.
      insurance_provider: x.insurance_provider || x.insurance_details?.company_name_ar || x.insurance_details?.company_name_en || null,
      insurance_member_id: x.insurance_member_id || x.insurance_details?.member_id || x.insurance_details?.memberId || null,
      insurance_status: x.insurance_status || null,
      // Order-detail deepening (owner 2026-12-11): the doctor's card/detail shows cash vs
      // insurance AND why the patient booked. title_ar alone was the service name, never the
      // complaint; symptoms/notes are the patient's own words for this visit.
      complaint: (Array.isArray(x.symptoms) && x.symptoms.length ? x.symptoms.join('، ') : null)
        || (typeof x.patient_notes === 'string' && x.patient_notes.trim() ? x.patient_notes.trim() : null)
        || (typeof x.notes === 'string' && x.notes.trim() ? x.notes.trim() : null),
      address: x.address || x.delivery_address || null,
      contact: x.contact || null,
      service_type: x.service_type || null, // consultation: clinic/video/home
      // Nursing order detail (the #3046 residual): what the visit IS — service in
      // both languages, its duration and the booking choice the patient made —
      // instead of title_ar alone. Absent on other kinds (null, screen hides).
      service_name_ar: x.service_name_ar || null,
      service_name_en: x.service_name_en || null,
      duration: x.duration || null,
      sessions_count: x.sessions_count ?? null,
      booking_mode: x.booking_mode || null,
      recurrence: x.recurrence || null,
      hours: x.hours ?? null,
      shift: x.shift || null,
      period: x.period || null,
      days: x.days ?? null,
      createdAt: x.createdAt,
      updatedAt: x.updatedAt,
    });

    const combined = [
      ...ordersJobs.map(o => map('pharmacy', o)),
      ...labsJobs.map(l => map('lab', l)),
      ...radsJobs.map(r => map('radiology', r)),
      ...homeJobs.map(h => map('nursing', h)),
      ...apptsJobs.map((a: any) => map('consultation', a)),
    ].sort((a, b) => new Date(b.createdAt as any).getTime() - new Date(a.createdAt as any).getTime());

    // Enrich with patient identity, contact, payment, and attachment counts (bounded).
    const patientIds = Array.from(new Set(combined.map(c => c.patient_id).filter(Boolean)));
    const ids = combined.map(c => c.id);
    const [users, attachmentCounts, profiles]: any[] = await Promise.all([
      patientIds.length ? this.users.find({ id: { $in: patientIds } }, { id: 1, full_name: 1, phone: 1, _id: 0 }).lean() : [],
      ids.length ? this.attachments.aggregate([
        { $match: { booking_id: { $in: ids } } },
        { $group: { _id: '$booking_id', n: { $sum: 1 } } },
      ]) : [],
      patientIds.length ? this.users.db.collection('patient_profiles').find({ user_id: { $in: patientIds } }, { projection: { user_id: 1, age: 1, gender: 1, blood_type: 1, allergies: 1, chronic_diseases: 1 } }).toArray() : [],
    ]);
    const userMap = new Map<string, any>(users.map((u: any) => [u.id, u]));
    const attMap = new Map<string, number>(attachmentCounts.map((a: any) => [a._id, a.n]));
    const profileMap = new Map<string, any>(profiles.map((p: any) => [p.user_id, p]));
    return combined.map((c: any) => withholdBeforeAcceptance({
      ...c,
      patient_name: userMap.get(c.patient_id)?.full_name || null,
      patient_phone: userMap.get(c.patient_id)?.phone || null,
      patient_age: profileMap.get(c.patient_id)?.age ?? null,
      patient_gender: profileMap.get(c.patient_id)?.gender || null,
      patient_blood_type: profileMap.get(c.patient_id)?.blood_type || null,
      patient_allergies: profileMap.get(c.patient_id)?.allergies || [],
      patient_chronic: profileMap.get(c.patient_id)?.chronic_diseases || [],
      attachments_count: attMap.get(c.id) || 0,
    }));
  }

  private async findEntity(kind: ServiceDomain, id: string, providerId: string) {
    let entity: any = null;
    if (kind === 'pharmacy') entity = await this.orders.findOne({ id, pharmacy_id: providerId });
    else if (kind === 'lab') entity = await this.labs.findOne({ id, provider_account_id: providerId });
    else if (kind === 'radiology') entity = await this.rads.findOne({ id, provider_account_id: providerId });
    else if (kind === 'nursing') entity = await this.home.findOne({ id, $or: [{ provider_id: providerId }, { account_id: providerId }] });
    else if (kind === 'consultation') entity = await this.appts.findOne({ id, $or: [{ doctor_user_id: providerId }, { account_id: providerId }] });
    if (!entity) throw new NotFoundException('job_not_found_or_not_yours');
    return entity;
  }

  /** Generic provider action — transitions via engine. */
  private async act(user: any, type: string, id: string, target: ServiceState, reason?: string) {
    if (!getEffectiveRoles(user).some((r) => PROVIDER_ROLES.includes(r))) throw new ForbiddenException('provider_only');
    const kind = this.kindAliases[type];
    if (!kind) throw new NotFoundException('invalid_type');
    const entity = await this.findEntity(kind, id, user.id);
    const field = kind === 'consultation' ? 'status' : 'state';
    const from = entity[field];
    // Accepting a home visit commits the provider to a paid job: card must be paid; insurance is decided
    // through the coverage decision (POST /home-care/bookings/:id/coverage-decision), not here.
    if (kind === 'nursing' && target === ServiceState.CONFIRMED) {
      // The insurance request engine marks the visit approved once the insurer covers it or the copay is paid.
      if (entity.payment_method === 'insurance' && entity.insurance_status !== 'approved') throw new BadRequestException('insurance_booking_requires_coverage_decision');
      if (entity.payment_method === 'card' && entity.payment_status !== 'paid') throw new BadRequestException('card_payment_not_completed');
    }
    // Lab and radiology: the same payment rule as their own confirm (card paid, insurance decided, cash at the facility).
    const notAcceptable = acceptBlocker(kind, target, entity);
    if (notAcceptable) throw new BadRequestException(notAcceptable);
    // A lab job is completed by uploading its result (POST /labs/bookings/:id/upload-report), not by this generic call.
    const blocked = completionBlocker(kind, target, entity);
    if (blocked) throw new BadRequestException(blocked);
    // Map universal target → domain literal that the entity understands.
    const domainLiteralFor: Record<ServiceState, Record<ServiceDomain, string>> = {
      [ServiceState.REQUESTED]: { pharmacy: 'CREATED', lab: 'CREATED', radiology: 'PENDING', nursing: 'CREATED', consultation: 'PENDING' },
      [ServiceState.MATCHING]: { pharmacy: 'BROADCAST', lab: 'CREATED', radiology: 'PENDING', nursing: 'BROADCASTING', consultation: 'PENDING' },
      [ServiceState.ASSIGNED]: { pharmacy: 'PHARMACY_RECEIVED', lab: 'CREATED', radiology: 'PENDING', nursing: 'PROVIDER_ASSIGNED', consultation: 'PENDING' },
      [ServiceState.CONFIRMED]: { pharmacy: 'ACCEPTED', lab: 'CONFIRMED', radiology: 'CONFIRMED', nursing: 'CONFIRMED', consultation: 'CONFIRMED' },
      [ServiceState.IN_PROGRESS]: { pharmacy: 'PREPARING', lab: 'SAMPLE_COLLECTED', radiology: 'IN_PROGRESS', nursing: 'IN_PROGRESS', consultation: 'IN_PROGRESS' },
      [ServiceState.ARRIVED]: { pharmacy: 'UNSUPPORTED', lab: 'UNSUPPORTED', radiology: 'UNSUPPORTED', nursing: 'ARRIVED', consultation: 'UNSUPPORTED' },
      [ServiceState.COMPLETED]: { pharmacy: 'DELIVERED', lab: 'REPORTED', radiology: 'REPORT_PUBLISHED', nursing: 'COMPLETED', consultation: 'COMPLETED' },
      [ServiceState.CANCELLED]: { pharmacy: 'CANCELLED', lab: 'CANCELLED', radiology: 'CANCELLED', nursing: 'CANCELLED', consultation: 'CANCELLED' },
    };
    const toDomain = domainLiteralFor[target][kind];
    // A repeat of a step that already happened (a double tap, a retry after a dropped answer) answers with the current record. The engine
    // lets a same-state move through, which re-ran the mutation and re-sent every notification with a second history entry.
    const sameStep = (() => { try { return from === toDomain || toUniversal(kind, from) === toUniversal(kind, toDomain); } catch { return false; } })();
    if (sameStep) return entity.toObject();
    return await this.engine.apply({
      kind, entity_id: id, from_domain: from, to_domain: toDomain,
      actor_account_id: user.id, actor_role: 'provider', patient_account_id: entity.patient_id, reason,
      mutate: async () => {
        const Model: any = kind === 'pharmacy' ? this.orders
          : kind === 'lab' ? this.labs
          : kind === 'radiology' ? this.rads
          : kind === 'nursing' ? this.home
          : this.appts;
        entity[field] = toDomain;
        (entity.state_history = entity.state_history || []).push({ state: toDomain, from, to: toDomain, by_user_id: user.id, by_role: 'provider', at: new Date(), note: reason });   // `state` is required by the appointment's history schema
        await entity.save();
        return entity.toObject();
      },
    });
  }

  accept(user: any, type: string, id: string, reason?: string) { return this.act(user, type, id, ServiceState.CONFIRMED, reason || 'provider_accepted'); }
  reject(user: any, type: string, id: string, reason?: string) { return this.act(user, type, id, ServiceState.CANCELLED, reason || 'provider_rejected'); }
  start(user: any, type: string, id: string, reason?: string) { return this.act(user, type, id, ServiceState.IN_PROGRESS, reason || 'provider_started'); }
  complete(user: any, type: string, id: string, reason?: string) { return this.act(user, type, id, ServiceState.COMPLETED, reason || 'provider_completed'); }
  /** Arrived at patient location (home visit) — only for nursing/home-care home visits. */
  arrived(user: any, type: string, id: string, reason?: string) {
    const kind = this.kindAliases[type];
    if (kind !== 'nursing') {
      throw new BadRequestException('ARRIVED action only allowed for home visits (nursing)');
    }
    return this.act(user, type, id, ServiceState.ARRIVED, reason || 'provider_arrived');
  }
  async updateInsurance(user: any, type: string, id: string, insuranceDetails: any) {
    if (!getEffectiveRoles(user).some((r) => PROVIDER_ROLES.includes(r))) {
      throw new ForbiddenException('provider_only');
    }
    const kind = this.kindAliases[type];
    if (!kind) throw new NotFoundException('invalid_type');
    const entity = await this.findEntity(kind, id, user.id);
    const status = String(insuranceDetails?.approvalStatus || 'PENDING').toUpperCase();
    // B5-M4: a coverage DECISION is not the provider's to stamp on their own job. This route
    // records the provider's insurance SUBMISSION only (PENDING / SUBMITTED); decisions —
    // APPROVED / PARTIAL / REJECTED — run through the governed decision paths, which record
    // the decision reference and the decider (home-care coverage-decision for visits, the
    // provider-requests insurance-copay path for consultations, the production module's
    // insurance-decision for orders). This module's own accept flow says the same: insurance
    // "is decided through the coverage decision, not here".
    if (!['PENDING', 'SUBMITTED'].includes(status)) {
      throw new BadRequestException('insurance_decision_requires_coverage_decision');
    }
    entity.insurance_details = {
      ...(entity.insurance_details || {}),
      ...insuranceDetails,
      approvalStatus: status,
      submittedBy: user.id,
      submittedAt: new Date(),
    };
    // A caller-supplied approval stamp is never persisted from this route.
    delete entity.insurance_details.approvedBy;
    delete entity.insurance_details.approvalDate;
    if (entity.markModified) {
      entity.markModified('insurance_details');
    }
    await entity.save();
    return entity.toObject();
  }
}

@Controller('provider/jobs')
@Roles(UserRole.DOCTOR, UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY, UserRole.NURSE, UserRole.NURSING, UserRole.HOME_CARE, UserRole.HOSPITAL, UserRole.DELIVERY, UserRole.ADMIN)
@UseGuards(JwtAuthGuard)
export class ProviderJobsController {
  constructor(private svc: ProviderJobsService) {}
  @Get('queue') queue(@CurrentUser() u: any, @Query() q: any) { return this.svc.queue(u, (q.status as any) || 'incoming', q.kind); }
  @Get('my-capabilities') async myCaps(@CurrentUser() u: any) {
    const set = await (this.svc as any).allowedKindsFor(u);
    return { role: u.role, capabilities: Array.from(set) };
  }
  @Post(':type/:id/accept') accept(@CurrentUser() u: any, @Param('type') t: string, @Param('id') id: string, @Body() b: AcceptDto) { return this.svc.accept(u, t, id, b?.reason); }
  @Post(':type/:id/reject') reject(@CurrentUser() u: any, @Param('type') t: string, @Param('id') id: string, @Body() b: RejectDto) { return this.svc.reject(u, t, id, b?.reason); }
  @Post(':type/:id/start') start(@CurrentUser() u: any, @Param('type') t: string, @Param('id') id: string, @Body() b: StartDto) { return this.svc.start(u, t, id, b?.reason); }
  @Post(':type/:id/complete') complete(@CurrentUser() u: any, @Param('type') t: string, @Param('id') id: string, @Body() b: CompleteDto) { return this.svc.complete(u, t, id, b?.reason); }
  @Post(':type/:id/arrived') arrived(@CurrentUser() u: any, @Param('type') t: string, @Param('id') id: string, @Body() b: ArrivedDto) { return this.svc.arrived(u, t, id, b?.reason); }
  @Post(':type/:id/insurance') insurance(@CurrentUser() u: any, @Param('type') t: string, @Param('id') id: string, @Body() b: InsuranceDto) { return this.svc.updateInsurance(u, t, id, b); }
}

@Module({
  imports: [
    WorkflowEngineModule,
    MongooseModule.forFeature([
      { name: 'Order', schema: OrderSchema },
      { name: 'LabBooking', schema: LabBookingSchema },
      { name: 'RadiologyBooking', schema: RadiologyBookingSchema },
      { name: 'HomeCareBooking', schema: HomeCareBookingSchema },
      { name: Appointment.name, schema: AppointmentSchema },
      { name: 'ProviderProfile', schema: ProviderProfileSchema },
      { name: 'User', schema: UserSchema },
      { name: 'BookingAttachment', schema: BookingAttachmentSchema },
    ]),
  ],
  controllers: [ProviderJobsController],
  providers: [ProviderJobsService],
  exports: [ProviderJobsService],
})
export class ProviderJobsModule {}
