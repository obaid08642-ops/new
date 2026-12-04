import { SlotService } from './slot.service';
import { BOOKING_BLOCKING_STATUSES, SLOT_BUFFER_MS, slotConflictsWithBooking } from './slot-overlap';

// Q37 remainder: the slot list and the booking check must be ONE rule. The buffer part was
// fixed earlier (slot-buffer.spec.ts); what remained was (a) the list blocking on
// RESCHEDULED rows — a rescheduled appointment vacates its old slot (a new CONFIRMED row
// replaces it), while AppointmentsService.create never blocked on RESCHEDULED, so list and
// booking disagreed — and (b) the list approximating a booking's length with the candidate
// slot's duration instead of the booking's real slot_end.
describe('Q37 shared slot rule', () => {
  const T = (hhmm: string) => new Date(`2030-01-06T${hhmm}:00.000Z`).getTime(); // a Monday

  it('the shared formula is the booking formula (buffer after the candidate, real ends)', () => {
    // candidate 09:30-10:00, booking 10:00-10:30: buffer reaches into the booking -> conflict
    expect(slotConflictsWithBooking(T('09:30'), T('10:00'), T('10:00'), T('10:30'))).toBe(true);
    // candidate back-to-back AFTER a booking (10:30-11:00 vs 10:00-10:30): booking allows it
    expect(slotConflictsWithBooking(T('10:30'), T('11:00'), T('10:00'), T('10:30'))).toBe(false);
    // plain overlap
    expect(slotConflictsWithBooking(T('10:15'), T('10:45'), T('10:00'), T('10:30'))).toBe(true);
    // far away
    expect(slotConflictsWithBooking(T('12:00'), T('12:30'), T('10:00'), T('10:30'))).toBe(false);
    expect(SLOT_BUFFER_MS).toBe(5 * 60_000);
  });

  it('the blocking statuses are exactly the booking check list (no RESCHEDULED)', () => {
    expect(BOOKING_BLOCKING_STATUSES).toEqual(['PENDING', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS']);
    expect(BOOKING_BLOCKING_STATUSES).not.toContain('RESCHEDULED');
  });

  function svcWithRows(rows: any[], capture?: (q: any) => void) {
    const svc: any = Object.create(SlotService.prototype);
    svc.hoursFor = async () => [{ open: '09:00', close: '12:00' }];
    svc.apptModel = {
      find: (q: any) => {
        capture?.(q);
        return { select: () => ({ lean: async () => rows }) };
      },
    };
    svc.leaves = { findOne: () => ({ select: () => ({ lean: async () => null }) }) };
    return svc;
  }

  it('slotsForDate queries with the shared blocking statuses (RESCHEDULED rows never block)', async () => {
    let query: any;
    const svc = svcWithRows([], (q) => (query = q));
    const day = new Date(Date.now() + 3 * 24 * 3600_000).toISOString().slice(0, 10);
    await svc.slotsForDate({ id: 'd1', account_id: 'a1', consultation_modes: ['clinic'] }, day, 'clinic', 30);
    expect(query.status.$in).toEqual(BOOKING_BLOCKING_STATUSES);
  });

  it('slotsForDate uses the booking real slot_end, not the candidate duration', async () => {
    const day = new Date(Date.now() + 3 * 24 * 3600_000).toISOString().slice(0, 10);
    // a 60-minute booking 10:00-11:00 on a 30-minute slot grid
    const rows = [{ slot_start: new Date(`${day}T10:00:00.000Z`), slot_end: new Date(`${day}T11:00:00.000Z`) }];
    const svc = svcWithRows(rows);
    const r = await svc.slotsForDate({ id: 'd1', account_id: 'a1', consultation_modes: ['clinic'] }, day, 'clinic', 30);
    const by = (hhmm: string) => r.slots.find((s: any) => s.label === hhmm)?.available;
    expect(by('10:00')).toBe(false);
    expect(by('10:30')).toBe(false); // inside the real booking; the old approximation offered it
    expect(by('11:00')).toBe(true); // back-to-back after the booking ends: bookable, so listed
    expect(by('09:30')).toBe(false); // buffer before the booking
  });
});
