import { Injectable, Inject } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Appointment, AppointmentDocument } from '../../schemas/appointment.schema';
import { LeaveRequest, LeaveRequestDocument } from '../../schemas/leave-request.schema';
import { ProviderProfileDocument } from '../../schemas/provider-profile.schema';
import { AppointmentRepository } from "./repositories/appointment.repository";

/**
 * Slot generation engine.
 * Doctor's `working_hours` is reused: [{ day, open, close, closed }]
 *  day ∈ sat..fri | 'all'
 *  open/close = 'HH:MM'
 * We chunk each day into 30-minute slots, exclude already-booked slots and slots in the past.
 */
import { BOOKING_BLOCKING_STATUSES, slotConflictsWithBooking } from './slot-overlap';

const FULL_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
// Q37: the blocking-status list lives in slot-overlap.ts, shared with the booking check.
// RESCHEDULED is deliberately absent: rescheduling creates a new confirmed appointment and
// vacates the old row's slot, so the old row must not block the list (it did before, while
// the booking check allowed the slot — list and booking disagreed).
const ACTIVE_BOOKING = BOOKING_BLOCKING_STATUSES;

/**
 * P14.3: what slotsForDate would read for one day, loaded once for a range of days (nextAvailable). Each field, when
 * present, replaces that day's query; the slot rules are the same code either way.
 */
export interface SlotPreload {
  approved?: any[];                                  // provider_schedule_slots rows of the doctor, every weekday
  leaves?: { start_date: Date; end_date: Date }[];   // approved leave overlapping the range
  booked?: Date[];                                   // slot_start of active bookings in the range
}

@Injectable()
export class SlotService {
  constructor(
    @Inject('AppointmentRepository') private apptModel: AppointmentRepository,
    @InjectModel(LeaveRequest.name) private leaves: Model<LeaveRequestDocument>,
  ) {}

  /**
   * The status history of a doctor's latest completed clinic appointments, for the average waiting time. Only that field is read,
   * through the appointment model (no raw collection access), newest first.
   */
  async completedClinicHistories(doctorId: string, limit = 200): Promise<Array<{ state_history?: unknown }>> {
    return await this.apptModel.find({ doctor_id: doctorId, status: 'COMPLETED', service_type: 'clinic' }, { _id: 0, state_history: 1 }).sort({ completed_at: -1 }).limit(limit).lean() as any;
  }

  // Day-of-week mapping used in seed data
  private readonly DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

  /**
   * Returns slots for a given doctor on a given date (ISO YYYY-MM-DD).
   */
  async slotsForDate(doctor: ProviderProfileDocument, dateStr: string, service_type: 'clinic' | 'video' | 'home', duration_minutes = 30, pre?: SlotPreload) {
    // 1. Service type must be enabled for this doctor.
    if (!doctor.consultation_modes?.includes(service_type)) {
      return { date: dateStr, service_type, slots: [], reason: 'service_not_supported' };
    }

    // 2. Opening windows for that day (see hoursFor).
    const date = new Date(dateStr + 'T00:00:00Z');
    if (isNaN(date.getTime())) return { date: dateStr, service_type, slots: [], reason: 'invalid_date' };
    const windows = await this.hoursFor(doctor, date.getUTCDay(), service_type, pre?.approved);
    if (!windows.length) {
      return { date: dateStr, service_type, slots: [], reason: 'closed' };
    }

    // 2b. R12: approved leave blocks the whole day (account link, user fallback).
    const dayStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const dayEnd = new Date(dayStart.getTime() + 24 * 3600_000);
    const ids = [doctor.account_id, doctor.user_id].filter(Boolean);
    if (pre?.leaves) {
      if (pre.leaves.some((l) => new Date(l.start_date) < dayEnd && new Date(l.end_date) >= dayStart)) {
        return { date: dateStr, service_type, slots: [], reason: 'on_leave' };
      }
    } else if (ids.length > 0) {
      const leave = await this.leaves.findOne({
        provider_account_id: { $in: ids },
        status: 'approved',
        start_date: { $lt: dayEnd },
        end_date: { $gte: dayStart },
      }).select({ _id: 0, id: 1 }).lean().catch(() => null);
      if (leave) return { date: dateStr, service_type, slots: [], reason: 'on_leave' };
    }

    // 3. Generate raw slot starts every {duration} minutes inside each window.
    const baseDate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const slots: { id: string; start: string; end: string; label: string; available: boolean }[] = [];
    const seen = new Set<string>();
    const now = Date.now();
    for (const w of windows) {
      const [oh, om] = w.open.split(':').map(Number);
      const [ch, cm] = w.close.split(':').map(Number);
      const openTs = new Date(baseDate.getTime() + oh * 3600_000 + om * 60_000);
      let closeTs = new Date(baseDate.getTime() + ch * 3600_000 + cm * 60_000);
      if (closeTs.getTime() <= openTs.getTime()) closeTs = new Date(closeTs.getTime() + 24 * 3600_000); // overnight
      for (let t = openTs.getTime(); t + duration_minutes * 60_000 <= closeTs.getTime(); t += duration_minutes * 60_000) {
        const start = new Date(t);
        const end = new Date(t + duration_minutes * 60_000);
        if (start.getTime() < now + 15 * 60_000) continue; // ≥15 min lead time
        const slotId = start.toISOString();
        if (seen.has(slotId)) continue;
        seen.add(slotId);
        slots.push({
          // The canonical server-generated start timestamp is the published slot id.
          // Keeping it equal to `start` prevents accepting an opaque client-made id.
          id: slotId,
          start: slotId,
          end: end.toISOString(),
          label: slotId.substring(11, 16),
          available: true,
        });
      }
    }
    slots.sort((x, y) => x.start.localeCompare(y.start));
    if (slots.length === 0) return { date: dateStr, service_type, slots: [], reason: 'no_slots' };

    // 4. Mark booked slots as unavailable.
    const startOfDay = new Date(baseDate.getTime());
    const endOfDay = new Date(baseDate.getTime() + 24 * 3600_000);
    const booked: any[] = pre?.booked ? pre.booked.map((slot_start) => ({ slot_start })) : await this.apptModel.find({
      doctor_id: doctor.id,
      slot_start: { $gte: startOfDay, $lt: endOfDay },
      status: { $in: ACTIVE_BOOKING as never },
    }).select({ slot_start: 1, slot_end: 1 }).lean();
    // The same rule the booking applies (AppointmentsService.create), via the shared
    // slotConflictsWithBooking (slot-overlap.ts): a slot plus the 5-minute buffer must not
    // overlap an active booking, so the slot right before a booked one is not offered
    // either (Q37). The booking's REAL slot_end is used when the row carries one; the
    // preloaded path (nextAvailable) passes starts only, so there the booking length is
    // taken as the slot length.
    const bookedRanges = booked.map((b: any) => {
      const bs = new Date(b.slot_start).getTime();
      const be = b.slot_end ? new Date(b.slot_end).getTime() : bs + duration_minutes * 60_000;
      return { bs, be };
    });
    for (const s of slots) {
      const a = new Date(s.start).getTime();
      const e = new Date(s.end).getTime();
      if (bookedRanges.some(({ bs, be }) => slotConflictsWithBooking(a, e, bs, be))) s.available = false;
    }
    return { date: dateStr, service_type, slots };
  }

  /**
   * Opening windows ('HH:MM' open/close) for a weekday (0=Sunday) and consultation mode, from the first source
   * the doctor has:
   *  1. weekly slots approved by admin (provider_schedule_slots, DoctorDashboard "schedule" screen),
   *  2. the per-mode schedule entered at registration (schedule_clinic / schedule_video / schedule_home),
   *  3. legacy working_hours.
   * Day keys are accepted as 'sun', 'sunday', a 0-6 number or 'all'.
   */
  private async hoursFor(doctor: any, dow: number, mode: 'clinic' | 'video' | 'home', preApproved?: any[]): Promise<{ open: string; close: string }[]> {
    const HHMM = /^\d{2}:\d{2}$/;
    const slotsCol = (this.leaves as any).db?.collection('provider_schedule_slots');
    const approved = preApproved
      ? preApproved.filter((x) => Number(x.day_of_week) === dow && x.active !== false && [mode, 'all'].includes(x.service_type))
      : doctor.account_id && slotsCol ? await slotsCol.find({
        provider_account_id: doctor.account_id, day_of_week: dow, active: { $ne: false }, service_type: { $in: [mode, 'all'] },
      }).toArray().catch(() => []) : [];
    const fromApproved = (approved as any[]).filter((x) => HHMM.test(x.start_time) && HHMM.test(x.end_time)).map((x) => ({ open: x.start_time, close: x.end_time }));
    if (fromApproved.length) return fromApproved;
    const dayMatches = (d: any) => {
      const v = String(d ?? '').toLowerCase();
      return v === 'all' || v === String(dow) || v === this.DAY_KEYS[dow] || v === FULL_DAYS[dow];
    };
    const fromEntries = (rows: any[]) => (rows || []).filter((w) => w && !w.closed && dayMatches(w.day)).flatMap((w) => [
      ...(HHMM.test(w.open || '') && HHMM.test(w.close || '') ? [{ open: w.open, close: w.close }] : []),
      ...(HHMM.test(w.open_evening || '') && HHMM.test(w.close_evening || '') ? [{ open: w.open_evening, close: w.close_evening }] : []),
    ]);
    const perMode = fromEntries(doctor[`schedule_${mode}`]);
    if (perMode.length) return perMode;
    return fromEntries(doctor.working_hours);
  }

  /**
   * "Available today" check — quick scan: does the doctor have at least one bookable slot today?
   */
  async hasSlotsToday(doctor: ProviderProfileDocument): Promise<boolean> {
    const today = new Date().toISOString().substring(0, 10);
    // try the first supported mode
    const mode = (doctor.consultation_modes && doctor.consultation_modes[0]) as any;
    if (!mode) return false;
    const r = await this.slotsForDate(doctor, today, mode);
    return r.slots.some((s) => s.available);
  }

  /**
   * A-29 (D-8): hasSlotsToday for a whole page of doctors at once. The approved
   * weekly slots, the approved leaves and today's active bookings for ALL of
   * them are read in three queries total, then each doctor is judged by the
   * same slotsForDate rules through its own preload slice — the pattern
   * nextAvailable established for one doctor, widened to the page. The result
   * is parallel to the input (false for a missing doctor or one with no mode).
   */
  async hasSlotsTodayMany(doctors: ProviderProfileDocument[]): Promise<boolean[]> {
    const list = doctors || [];
    const today = new Date().toISOString().substring(0, 10);
    const dayStart = new Date(`${today}T00:00:00.000Z`);
    const dayEnd = new Date(dayStart.getTime() + 24 * 3600_000);
    const accounts = [...new Set(list.map((d: any) => d?.account_id).filter(Boolean))];
    const allIds = [...new Set(list.flatMap((d: any) => [d?.account_id, d?.user_id]).filter(Boolean))];
    const doctorIds = [...new Set(list.map((d: any) => d?.id).filter(Boolean))];
    const slotsCol = (this.leaves as any).db?.collection('provider_schedule_slots');
    const [approved, leaves, booked] = await Promise.all([
      accounts.length && slotsCol
        ? slotsCol.find({ provider_account_id: { $in: accounts }, active: { $ne: false } }).toArray().catch(() => [])
        : Promise.resolve([] as any[]),
      allIds.length
        ? this.leaves.find({ provider_account_id: { $in: allIds }, status: 'approved', start_date: { $lt: dayEnd }, end_date: { $gte: dayStart } })
            .select({ _id: 0, provider_account_id: 1, start_date: 1, end_date: 1 }).lean().catch(() => [])
        : Promise.resolve([] as any[]),
      doctorIds.length
        ? this.apptModel.find({ doctor_id: { $in: doctorIds }, slot_start: { $gte: dayStart, $lt: dayEnd }, status: { $in: ACTIVE_BOOKING as never } })
            .select({ doctor_id: 1, slot_start: 1 }).lean()
        : Promise.resolve([] as any[]),
    ]);
    const out: boolean[] = [];
    for (const doctor of list) {
      const mode = (doctor as any)?.consultation_modes?.[0] as any;
      if (!doctor || !mode) { out.push(false); continue; }
      const ids = [(doctor as any).account_id, (doctor as any).user_id].filter(Boolean);
      const pre: SlotPreload = {
        approved: (approved as any[]).filter((x) => x.provider_account_id === (doctor as any).account_id),
        leaves: (leaves as any[]).filter((l) => ids.includes(l.provider_account_id)),
        booked: (booked as any[]).filter((b) => b.doctor_id === (doctor as any).id).map((b) => b.slot_start),
      };
      const r = await this.slotsForDate(doctor, today, mode, 30, pre);
      out.push(r.slots.some((s) => s.available));
    }
    return out;
  }

  /** First available slot across next 14 days (for card preview). */
  async nextAvailable(doctor: ProviderProfileDocument): Promise<string | null> {
    const mode = (doctor.consultation_modes && doctor.consultation_modes[0]) as any;
    if (!mode) return null;
    const today = new Date();
    // P14.3: the doctors list asks this for each doctor on the page; day by day it was up to 3 queries x 14 days.
    // The doctor's weekly hours, leave and bookings for the 14 days are read once here, then each day is computed by
    // slotsForDate from them (same rules).
    const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    const to = new Date(from.getTime() + 15 * 24 * 3600_000);
    const ids = [(doctor as any).account_id, (doctor as any).user_id].filter(Boolean);
    const slotsCol = (this.leaves as any).db?.collection('provider_schedule_slots');
    const [approved, leaves, booked] = await Promise.all([
      (doctor as any).account_id && slotsCol
        ? slotsCol.find({ provider_account_id: (doctor as any).account_id, active: { $ne: false } }).toArray().catch(() => [])
        : Promise.resolve([]),
      ids.length
        ? this.leaves.find({ provider_account_id: { $in: ids }, status: 'approved', start_date: { $lt: to }, end_date: { $gte: from } })
          .select({ _id: 0, start_date: 1, end_date: 1 }).lean().catch(() => [])
        : Promise.resolve([]),
      this.apptModel.find({ doctor_id: doctor.id, slot_start: { $gte: from, $lt: to }, status: { $in: ACTIVE_BOOKING as never } })
        .select({ slot_start: 1 }).lean(),
    ]);
    const pre: SlotPreload = { approved: approved as any[], leaves: leaves as any[], booked: (booked as any[]).map((b) => b.slot_start) };
    for (let i = 0; i < 14; i++) {
      const d = new Date(today.getTime() + i * 24 * 3600_000);
      const dateStr = d.toISOString().substring(0, 10);
      const r = await this.slotsForDate(doctor, dateStr, mode, 30, pre);
      const slot = r.slots.find((s) => s.available);
      if (slot) return slot.start;
    }
    return null;
  }
}
