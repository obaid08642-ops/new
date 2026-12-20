/**
 * Q37: the ONE availability rule shared by the slot list and the booking check.
 *
 * A candidate slot [candStart, candEnd) conflicts with an existing booking
 * [bookStart, bookEnd) when the booking starts before the candidate ends plus
 * the buffer, and the booking ends after the candidate starts:
 *
 *     bookStart < candEnd + SLOT_BUFFER_MS && bookEnd > candStart
 *
 * AppointmentsService.create/reschedule express the same rule as a Mongo
 * query (slot_start < paddedEnd, slot_end > slotStart, paddedEnd built from
 * SLOT_BUFFER_MS below); SlotService.slotsForDate marks slots with
 * slotConflictsWithBooking. The two must never drift apart again — the review
 * failure behind Q37 was four copies of this rule disagreeing.
 *
 * Which bookings block: BOOKING_BLOCKING_STATUSES. RESCHEDULED is NOT in the
 * list on purpose: rescheduling creates a NEW confirmed appointment and marks
 * the old row RESCHEDULED with its old slot kept for history — that slot is
 * vacated. (The slot list previously included RESCHEDULED, so a vacated slot
 * stayed unbookable in the list while the booking check allowed it.)
 */
export const SLOT_BUFFER_MS = 5 * 60_000;

export const BOOKING_BLOCKING_STATUSES: string[] = ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'];

export function slotConflictsWithBooking(
  candStart: number,
  candEnd: number,
  bookStart: number,
  bookEnd: number,
  bufferMs: number = SLOT_BUFFER_MS,
): boolean {
  return bookStart < candEnd + bufferMs && bookEnd > candStart;
}
