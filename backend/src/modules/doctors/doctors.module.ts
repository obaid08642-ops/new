import { Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, OnModuleInit, Optional, Param, Patch, Post, Query, UseGuards, BadRequestException } from '@nestjs/common';
import { KillSwitchesService } from '../kill-switches/kill-switches.service';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { JwtAuthGuard, CurrentUser, Roles, Public, SelfService } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { Doctor, DoctorSchema, DoctorAppointment, DoctorAppointmentSchema, DoctorChatMessage, DoctorChatMessageSchema, ConsultationNote, ConsultationNoteSchema, NotificationItem, NotificationItemSchema, AppointmentState } from './doctors.schemas';
import { EventBusService } from '../events/event-bus.service';
import { escapeRegex } from '../../common/slug.util';
import { PublicCache } from '../../common/public-cache.decorator';
import { PurgeBus } from '../../common/purge-bus';
import { TrDto, PostMsgDto, AvailDto, ConsultationNoteDto } from './doctors.dto';
import { marketTime, marketClock, marketDayStart, marketWeekdayKey } from '../../common/market-time';
import { currentMarketContext } from '../markets/market-context';
import { applyStampedMarketFilter } from '../markets/catalogue/catalogue-market-scope';

/**
 * Market restriction for the public doctor reads. `doctors` is a
 * market-stamped collection (market-backfill.ts), so a request resolved to
 * one market must never list, open or slot-check another market's doctor:
 * a non-launch market matches its stamp exactly (unstamped is never
 * Egypt's), launch SA keeps unstamped legacy rows so correct-market rows
 * the backfill has not reached never vanish. No request context (jobs,
 * scripts, bare specs) keeps today's global read, as the home/care scope
 * families do.
 */
function scopedDoctorFilter<T extends Record<string, any>>(filter: T): T {
  const ctx = currentMarketContext();
  return ctx ? applyStampedMarketFilter(filter, ctx.market_id) : filter;
}

export const SEED_DOCTORS = [
  { name_ar: 'د. أحمد السالم', name_en: 'Dr. Ahmed Al-Salem', specialty: 'general_medicine', specialty_ar: 'طب عام', gender: 'male', languages: ['ar', 'en'], consultation_fee: 80, home_visit_fee: 180, video_consultation_fee: 60, home_visit_enabled: true, video_enabled: true, voice_enabled: true, rating: 4.7, reviews_count: 128, insurance_supported: ['بوبا', 'التعاونية'], biography: 'استشاري طب أسرة بخبرة 15 سنة في الأمراض الشائعة والمزمنة.', tags: ['family', 'general'], clinic_location: { city: 'الرياض', name: 'مجمع نبض الطبي', lat: 24.7136, lng: 46.6753 } },
  { name_ar: 'د. سارة المطيري', name_en: 'Dr. Sara Al-Mutairi', specialty: 'pediatrics', specialty_ar: 'أطفال', gender: 'female', languages: ['ar', 'en'], consultation_fee: 120, video_consultation_fee: 90, home_visit_enabled: false, video_enabled: true, voice_enabled: true, rating: 4.9, reviews_count: 256, insurance_supported: ['بوبا', 'ميدغلف', 'التعاونية'], biography: 'استشارية أطفال وحديثي الولادة.', tags: ['kids', 'newborn'], clinic_location: { city: 'الرياض', name: 'مستشفى الأطفال' } },
  { name_ar: 'د. خالد الزهراني', name_en: 'Dr. Khalid Al-Zahrani', specialty: 'cardiology', specialty_ar: 'قلب', gender: 'male', languages: ['ar'], consultation_fee: 200, home_visit_fee: 350, home_visit_enabled: true, video_enabled: false, voice_enabled: false, rating: 4.8, reviews_count: 89, insurance_supported: ['التعاونية'], biography: 'استشاري قلب وقسطرة.', tags: ['heart'], clinic_location: { city: 'جدة', name: 'مركز القلب' } },
  { name_ar: 'د. ليلى السبيعي', name_en: 'Dr. Layla Al-Subaie', specialty: 'dermatology', specialty_ar: 'جلدية', gender: 'female', languages: ['ar', 'en'], consultation_fee: 150, video_consultation_fee: 100, home_visit_enabled: false, video_enabled: true, voice_enabled: false, rating: 4.6, reviews_count: 312, insurance_supported: ['بوبا', 'ميدغلف'], biography: 'استشارية جلدية وتجميل غير جراحي.', tags: ['skin', 'cosmetics'], clinic_location: { city: 'الرياض' } },
  { name_ar: 'د. عبدالعزيز الفهد', name_en: 'Dr. Abdulaziz Al-Fahad', specialty: 'orthopedics', specialty_ar: 'عظام', gender: 'male', languages: ['ar'], consultation_fee: 180, home_visit_enabled: false, video_enabled: false, voice_enabled: true, rating: 4.5, reviews_count: 76, insurance_supported: ['التعاونية', 'سند'], biography: 'استشاري عظام ومفاصل.', tags: ['ortho'], clinic_location: { city: 'الدمام' } },
  { name_ar: 'د. نور القحطاني', name_en: 'Dr. Noor Al-Qahtani', specialty: 'gynecology', specialty_ar: 'نسائية وتوليد', gender: 'female', languages: ['ar', 'en'], consultation_fee: 160, video_consultation_fee: 110, home_visit_enabled: false, video_enabled: true, voice_enabled: true, rating: 4.9, reviews_count: 421, insurance_supported: ['بوبا', 'ميدغلف', 'التعاونية'], biography: 'استشارية نسائية وتوليد.', tags: ['women'], clinic_location: { city: 'الرياض' } },
];

const DEFAULT_SCHEDULE = {
  sun: [{ start: '09:00', end: '17:00', breaks: [{ start: '12:00', end: '13:00' }] }],
  mon: [{ start: '09:00', end: '17:00', breaks: [{ start: '12:00', end: '13:00' }] }],
  tue: [{ start: '09:00', end: '17:00', breaks: [{ start: '12:00', end: '13:00' }] }],
  wed: [{ start: '09:00', end: '17:00', breaks: [{ start: '12:00', end: '13:00' }] }],
  thu: [{ start: '09:00', end: '14:00' }],
};


@Injectable()
export class DoctorsService implements OnModuleInit {
  constructor(
    @InjectModel('Doctor') private doctors: Model<Doctor>,
    @InjectModel('DoctorAppointment') private appts: Model<DoctorAppointment>,
    @InjectModel('DoctorChatMessage') private msgs: Model<DoctorChatMessage>,
    @InjectModel('ConsultationNote') private notes: Model<ConsultationNote>,
    @InjectModel('NotificationItem') private notifs: Model<NotificationItem>,
    private bus: EventBusService,
    @Optional() private readonly killSwitches?: KillSwitchesService,
    @Optional() private readonly purgeBus?: PurgeBus,
  ) {}

  async onModuleInit() {
    // Demo doctors are seeded ONLY when explicitly enabled — never in production.
    // Run in background so boot is never blocked; use $setOnInsert to honor admin edits.
    if (process.env.SEED_DEMO_DATA !== 'true') return;
    setImmediate(() =>
      this.seedDemoDoctors().catch(() => null),
    );
  }

  private async seedDemoDoctors() {
    const count = await this.doctors.countDocuments();
    if (count === 0) {
      for (const d of SEED_DOCTORS) {
        await this.doctors
          .updateOne(
            { name_en: (d as any).name_en, specialty: (d as any).specialty },
            { $setOnInsert: { ...d, weekly_schedule: DEFAULT_SCHEDULE } },
            { upsert: true },
          )
          .catch(() => null);
      }
    }
  }

  async pushNotification(recipient_account_id: string, recipient_role: string, type: string, title: string, body?: string, entity_type?: string, entity_id?: string, deep_link?: string) {
    try { await this.notifs.create({ recipient_account_id, recipient_role, type, title, body, entity_type, entity_id, deep_link }); } catch {}
  }

  async listDoctors(filter: any) {
    const q: any = { is_accepting: true, is_deleted: { $ne: true }, status: 'published' };
    // query values are coerced to strings and matched with $eq, so a crafted object (e.g. {"$ne": ""}) can never become an operator
    if (filter.specialty) q.specialty = { $eq: String(filter.specialty) };
    if (filter.gender) q.gender = { $eq: String(filter.gender) };
    if (filter.home === '1') q.home_visit_enabled = true;
    if (filter.video === '1') q.video_enabled = true;
    if (filter.insurance) q.insurance_supported = { $eq: String(filter.insurance) };
    if (filter.insurance_company) q.insurance_supported = { $regex: new RegExp(escapeRegex(String(filter.insurance_company)), 'i') };
    if (filter.search) {
      const s = escapeRegex(String(filter.search));
      q.$or = [{ name_ar: { $regex: s, $options: 'i' } }, { name_en: { $regex: s, $options: 'i' } }, { specialty_ar: { $regex: s, $options: 'i' } }];
    }
    return this.doctors.find(scopedDoctorFilter(q), { _id: 0, __v: 0 }).sort({ rating: -1, reviews_count: -1 }).limit(100).lean();
  }

  async doctorDetail(id: string) {
    const d = await this.doctors.findOne(scopedDoctorFilter({ id: { $eq: id }, is_deleted: { $ne: true }, status: 'published' }), { _id: 0, __v: 0 }).lean();
    if (!d) throw new NotFoundException();
    return d;
  }

  async specialties() {
    const list = await this.doctors.distinct('specialty', scopedDoctorFilter({}));
    const out: any[] = [];
    for (const sp of list) {
      const sample: any = await this.doctors.findOne(scopedDoctorFilter({ specialty: sp }), { specialty_ar: 1 }).lean();
      const count = await this.doctors.countDocuments(scopedDoctorFilter({ specialty: sp }));
      out.push({ key: sp, label_ar: sample?.specialty_ar || sp, count });
    }
    return out;
  }

  async availableSlots(doctorId: string, date: string) {
    const doctor: any = await this.doctors.findOne(scopedDoctorFilter({ id: { $eq: doctorId } })).lean();
    if (!doctor) throw new NotFoundException();
    if (doctor.blocked_dates?.includes(date)) return [];
    const schedule = (doctor.weekly_schedule || DEFAULT_SCHEDULE)[marketWeekdayKey(date)] || [];
    const dur = doctor.default_slot_minutes || 30;
    const slots: { time: string; available: boolean }[] = [];
    for (const block of schedule) {
      let cursor = marketTime(date, block.start);
      const end = marketTime(date, block.end);
      while (cursor < end) {
        const next = new Date(cursor.getTime() + dur * 60_000);
        if (next > end) break;
        const hm = marketClock(cursor);
        const inBreak = (block.breaks || []).some((br: any) => hm >= br.start && hm < br.end);
        if (!inBreak && cursor.getTime() > Date.now()) slots.push({ time: cursor.toISOString(), available: true });
        cursor = next;
      }
    }
    // Mark booked
    const existing = await this.appts.find({ doctor_id: doctorId, scheduled_at: { $gte: marketDayStart(date), $lt: new Date(marketDayStart(date).getTime() + 86_400_000) }, state: { $nin: ['cancelled', 'no_show'] } }).lean();
    const bookedMap: Record<string, number> = {};
    for (const a of existing) bookedMap[a.scheduled_at.toISOString()] = (bookedMap[a.scheduled_at.toISOString()] || 0) + 1;
    return slots.map(s => ({ ...s, available: (bookedMap[s.time] || 0) < (doctor.max_bookings_per_slot || 1) }));
  }

  async myAppointments(user: any) {
    return this.appts.find({ patient_id: user.id }, { _id: 0, __v: 0 }).sort({ scheduled_at: -1 }).limit(100).lean();
  }

  async doctorInbox(user: any, status?: string) {
    if (!['provider', 'doctor', 'admin'].includes(user.role)) throw new ForbiddenException();
    const doctorIds = (await this.doctors.find({ account_id: user.id }, { id: 1 }).lean()).map((d: any) => d.id);
    const q: any = user.role === 'admin' ? {} : { doctor_id: { $in: doctorIds } };
    if (status) q.state = status;
    return this.appts.find(q, { _id: 0, __v: 0 }).sort({ scheduled_at: 1 }).limit(200).lean();
  }

  /**
   * S4-2: appointment ownership for this legacy surface, mirroring the
   * governed care/appointments rules. Admin is excepted; a patient may only
   * touch their own appointment; every other role must own the appointment's
   * doctor profile (resolved exactly like doctorInbox does). Before this
   * check existed, any non-patient account could read, message and
   * transition any doctor's appointment.
   */
  private async assertAppointmentAccess(user: any, a: any) {
    if (user.role === 'admin') return;
    if (user.role === 'patient') {
      if (a.patient_id !== user.id) throw new ForbiddenException();
      return;
    }
    const doctorIds = (await this.doctors.find({ account_id: user.id }, { id: 1 }).lean()).map((d: any) => d.id);
    if (!doctorIds.includes(a.doctor_id)) throw new ForbiddenException();
  }

  async transition(user: any, id: string, to: AppointmentState) {
    const a = await this.appts.findOne({ id });
    if (!a) throw new NotFoundException();
    await this.assertAppointmentAccess(user, a);
    a.state_history.push({ from: a.state, to, by: user.id, at: new Date() });
    a.state = to;
    await a.save();
    this.bus.emit({ type: `doctor_appointment.${to}`, entity_type: 'doctor_appointment', entity_id: a.id, actor_account_id: user.id, actor_role: user.role, patient_account_id: a.patient_id, meta: { doctor_id: a.doctor_id } }).catch(() => null);
    if (to === 'cancelled') await this.pushNotification(a.patient_id, 'patient', 'doctor.cancelled', 'تم إلغاء الموعد', a.patient_name);
    if (to === 'confirmed') await this.pushNotification(a.patient_id, 'patient', 'doctor.confirmed', 'تم تأكيد الموعد', a.patient_name);
    return a.toObject();
  }

  async appointmentDetail(user: any, id: string) {
    const a: any = await this.appts.findOne({ id: { $eq: id } }, { _id: 0, __v: 0 }).lean();
    if (!a) throw new NotFoundException();
    await this.assertAppointmentAccess(user, a);
    const doctor = await this.doctors.findOne({ id: { $eq: a.doctor_id } }, { _id: 0, __v: 0 }).lean();
    const note = await this.notes.findOne({ appointment_id: { $eq: id } }, { _id: 0, __v: 0 }).lean();
    return { ...a, doctor, consultation_note: note };
  }

  // ===== CHAT =====
  async listMessages(user: any, appointment_id: string) {
    const a: any = await this.appts.findOne({ id: { $eq: appointment_id } }).lean();
    if (!a) throw new NotFoundException();
    await this.assertAppointmentAccess(user, a);
    return this.msgs.find({ appointment_id }, { _id: 0, __v: 0 }).sort({ createdAt: 1 }).lean();
  }

  async postMessage(user: any, appointment_id: string, text: string) {
    await this.killSwitches?.assertOn('chat_enabled');
    if (!text?.trim()) throw new BadRequestException('empty');
    if (/\b\d{8,}\b/.test(text) || /https?:\/\//i.test(text) || /(whatsapp|telegram|واتساب|تيلي)/i.test(text)) throw new BadRequestException('content_blocked');
    const a: any = await this.appts.findOne({ id: { $eq: appointment_id } }).lean();
    if (!a) throw new NotFoundException();
    await this.assertAppointmentAccess(user, a);
    return this.msgs.create({ appointment_id, sender_account_id: user.id, sender_role: user.role, text });
  }

  // ===== CONSULTATION NOTE =====
  async upsertNote(user: any, appointment_id: string, body: any) {
    if (!['provider', 'doctor', 'admin'].includes(user.role)) throw new ForbiddenException();
    const a: any = await this.appts.findOne({ id: { $eq: appointment_id } });
    if (!a) throw new NotFoundException();
    await this.assertAppointmentAccess(user, a);
    const exists = await this.notes.findOne({ appointment_id });
    if (exists) {
      Object.assign(exists, body);
      await exists.save();
    } else {
      await this.notes.create({ appointment_id, doctor_id: a.doctor_id, patient_id: a.patient_id, ...body });
    }
    await this.pushNotification(a.patient_id, 'patient', 'doctor.prescription_ready', 'تم إصدار التقرير والوصفة', '', 'doctor_appointment', a.id, `/doctors/appointment/${a.id}`);
    return this.notes.findOne({ appointment_id }).lean();
  }

  // ===== NOTIFICATIONS =====
  async listNotifications(user: any) {
    return this.notifs.find({ recipient_account_id: user.id }, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(100).lean();
  }

  async unreadCount(user: any) {
    const c = await this.notifs.countDocuments({ recipient_account_id: user.id, read: false });
    return { count: c };
  }

  async markRead(user: any, id: string) {
    await this.notifs.findOneAndUpdate({ id, recipient_account_id: user.id }, { $set: { read: true } });
    return { ok: true };
  }

  async markAllRead(user: any) {
    await this.notifs.updateMany({ recipient_account_id: user.id, read: false }, { $set: { read: true } });
    return { ok: true };
  }

  // ===== PROVIDER AVAILABILITY =====
  async setAvailability(user: any, data: { is_online?: boolean; is_accepting?: boolean }) {
    if (!['provider', 'doctor'].includes(user.role)) throw new ForbiddenException();
    const $set: any = {};
    if (typeof data.is_online === 'boolean') $set.is_online = data.is_online;
    if (typeof data.is_accepting === 'boolean') $set.is_accepting = data.is_accepting;
    const r = await this.doctors.updateMany({ account_id: user.id }, { $set });
    this.purgeBus?.purge(['doctors']).catch(() => null);   // the edge copy of the doctor lists and pages
    this.bus.emit({ type: 'provider.availability_changed', entity_type: 'provider', entity_id: user.id, actor_account_id: user.id, actor_role: user.role, meta: $set }).catch(() => null);
    return { ok: true, updated: r.modifiedCount };
  }
}

@Controller('doctors')
@UseGuards(JwtAuthGuard)
export class DoctorsController {
  constructor(private svc: DoctorsService) {}

  // 2026-10-27 (edge cache): the public doctor reads are shared-cacheable (no user is read).
  // The body now depends on the resolved market (market-scoped doctor reads), so every
  // route varies by market — a shared copy must never answer another market's request.
  // Online/accepting flags and the lists are at most a minute old, the specialties five; the slots only 20 s (a booking is checked again on the server).
  @PublicCache(60, ['doctors'], { varyMarket: true })
  @Public() @Get('')
  list(@Query() q: any) { return this.svc.listDoctors(q); }

  @PublicCache(300, ['doctors'], { varyMarket: true })
  @Public() @Get('specialties')
  specs() { return this.svc.specialties(); }

  @PublicCache(120, ['doctors'], { varyMarket: true })
  @Public() @Get(':id')
  detail(@Param('id') id: string) { return this.svc.doctorDetail(id); }

  @PublicCache(20, ['doctor-slots'], { varyMarket: true, cacheControl: 'public, s-maxage=20' })
  @Public() @Get(':id/slots')
  slots(@Param('id') id: string, @Query('date') date: string) { return this.svc.availableSlots(id, date); }

  @Get('appointments/mine') mine(@CurrentUser() user: any) { return this.svc.myAppointments(user); }
  @Get('appointments/inbox') inbox(@Query('status') s: string | undefined, @CurrentUser() user: any) { return this.svc.doctorInbox(user, s); }
  @Get('appointments/:id') ap(@Param('id') id: string, @CurrentUser() user: any) { return this.svc.appointmentDetail(user, id); }
  // B14: own-appointment writes (assertAppointmentAccess in the service); declared so WriteGuard lets them run.
  @SelfService()
  @Patch('appointments/:id/state') tr(@Param('id') id: string, @Body() body: TrDto, @CurrentUser() user: any) { return this.svc.transition(user, id, body.state); }

  @Get('appointments/:id/messages') msgs(@Param('id') id: string, @CurrentUser() user: any) { return this.svc.listMessages(user, id); }
  @SelfService()
  @Post('appointments/:id/messages') postMsg(@Param('id') id: string, @Body() body: PostMsgDto, @CurrentUser() user: any) { return this.svc.postMessage(user, id, body.text); }
  // Consultation note is doctor/admin only (service role check); declare it at the route too.
  @Roles(UserRole.DOCTOR, UserRole.ADMIN)
  @Post('appointments/:id/note') note(@Param('id') id: string, @Body() body: ConsultationNoteDto, @CurrentUser() user: any) { return this.svc.upsertNote(user, id, body); }

  // Availability is the doctor's own switch (service rejects non-doctor roles).
  @Roles(UserRole.DOCTOR)
  @Patch('availability') avail(@Body() body: AvailDto, @CurrentUser() user: any) { return this.svc.setAvailability(user, body); }
}

@Controller('notifications')
@SelfService()
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private svc: DoctorsService) {}
  // SEC-6 (DS-03) duplicate-route dedupe: GET notifications/unread-count is served by NotificationsModule (registered first); the copy here never answered and is removed.
  @Patch(':id/read') mr(@Param('id') id: string, @CurrentUser() user: any) { return this.svc.markRead(user, id); }
  @Post('mark-all-read') mar(@CurrentUser() user: any) { return this.svc.markAllRead(user); }
}

@Module({
  imports: [MongooseModule.forFeature([
    { name: 'Doctor', schema: DoctorSchema },
    { name: 'DoctorAppointment', schema: DoctorAppointmentSchema },
    { name: 'DoctorChatMessage', schema: DoctorChatMessageSchema },
    { name: 'ConsultationNote', schema: ConsultationNoteSchema },
    { name: 'NotificationItem', schema: NotificationItemSchema },
  ])],
  controllers: [DoctorsController, NotificationsController],
  providers: [DoctorsService],
  exports: [DoctorsService],
})
export class DoctorsModule {}
