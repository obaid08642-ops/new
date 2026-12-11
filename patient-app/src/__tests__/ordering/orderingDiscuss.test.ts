const mockApiFetch = jest.fn();
jest.mock('../../utils/api', () => ({ apiFetch: (...a: unknown[]) => mockApiFetch(...a) }));

import { clock, discussErrorKey, fetchAvailableDoctors, parseAvailableDoctors, parseDraft, parseInstant, secondsLeft, startInstant } from '../../utils/orderingDiscuss';
import { MORE_SERVICES } from '../../features/services/catalog';

describe('parseDraft', () => {
  it('needs the draft flag, its id and the attached result', () => {
    expect(parseDraft({ consultation_draft: true, draft_id: 'cd_1', attached_result_id: 'r1' })).toEqual({ draftId: 'cd_1', attachedResultId: 'r1' });
    expect(parseDraft({ consultation_draft: true, draft_id: 'cd_1' })).toBeNull();
    expect(parseDraft(null)).toBeNull();
  });
});

describe('parseInstant', () => {
  it('reads the server fields and the fallback options', () => {
    const r = parseInstant({ id: 'i1', status: 'expired', expires_at: '2026-10-22T10:00:00Z', seconds_left: 0, payment_status: 'not_charged', fallback: { options: ['earliest_slot', 'refund', 'x'], earliest_slot: null } });
    expect(r).toMatchObject({ id: 'i1', status: 'expired', paymentStatus: 'not_charged', acceptedBy: null, appointmentId: null });
    expect(r?.fallback?.options).toEqual(['earliest_slot', 'refund']);
  });
  it('keeps accepted_by and appointment_id, rejects unknown status or missing id', () => {
    expect(parseInstant({ id: 'i1', status: 'accepted', accepted_by: 'd1', appointment_id: 'a1' })).toMatchObject({ acceptedBy: 'd1', appointmentId: 'a1' });
    expect(parseInstant({ id: 'i1', status: 'weird' })).toBeNull();
    expect(parseInstant({ status: 'broadcasting' })).toBeNull();
  });
  it('parses the fallback earliest-slot object and a recorded choice (U-38)', () => {
    const r = parseInstant({ id: 'i1', status: 'expired', fallback: { options: ['earliest_slot', 'refund'], earliest_slot: { doctor_id: 'd9', starts_at: '2026-10-22T12:30:00.000Z' }, choice: 'refund' } });
    expect(r?.fallback?.earliestSlot).toEqual({ doctorId: 'd9', startsAt: '2026-10-22T12:30:00.000Z' });
    expect(r?.fallback?.choice).toBe('refund');
    // A malformed slot object degrades to null, never a half-parsed offer.
    const bad = parseInstant({ id: 'i1', status: 'expired', fallback: { options: ['earliest_slot'], earliest_slot: { doctor_id: 'd9' } } });
    expect(bad?.fallback?.earliestSlot).toBeNull();
    expect(bad?.fallback?.choice).toBeNull();
  });
});

describe('secondsLeft / clock', () => {
  const now = Date.parse('2026-10-22T10:00:00Z');
  it('counts down from expires_at and never goes negative', () => {
    expect(secondsLeft({ expiresAt: '2026-10-22T10:02:05Z', secondsLeft: 999 }, now)).toBe(125);
    expect(secondsLeft({ expiresAt: '2026-10-22T09:00:00Z', secondsLeft: null }, now)).toBe(0);
    expect(secondsLeft({ expiresAt: null, secondsLeft: 30 }, now)).toBe(30);
  });
  it('formats m:ss', () => {
    expect(clock(125)).toBe('2:05');
    expect(clock(-3)).toBe('0:00');
  });
});

describe('discussErrorKey', () => {
  it('maps the stable codes', () => {
    expect(discussErrorKey(new Error('instant_no_online_doctors'))).toBe('ordering.res.errNoDoctors');
    expect(discussErrorKey(new Error('{"message":"instant_request_open"}'))).toBe('ordering.res.errOpen');
    expect(discussErrorKey(new Error('results_not_ready'))).toBe('ordering.res.errNotReady');
    expect(discussErrorKey(new Error('instant_fallback_unavailable'))).toBe('ordering.res.errFallbackGone');
    expect(discussErrorKey(new Error('instant_fallback_already_chosen'))).toBe('ordering.res.errAccepted');
    expect(discussErrorKey(new Error('instant_doctor_unavailable'))).toBe('instant.errDoctorGone');
    expect(discussErrorKey(new Error('boom'))).toBe('ordering.res.errGeneric');
  });
});

describe('available-now doctors (consult now)', () => {
  beforeEach(() => mockApiFetch.mockReset());
  it('parses the list and drops rows without a doctor id', () => {
    const list = parseAvailableDoctors({ doctors: [
      { doctor_id: 'd1', name_ar: 'د. أ', name_en: 'Dr A', degree: 'MBBS', rating_avg: 4.8, rating_count: 12, price: 200, currency: 'SAR' },
      { name_en: 'No id' }, null, 'x',
    ] });
    expect(list).toEqual([{ doctorId: 'd1', nameAr: 'د. أ', nameEn: 'Dr A', degree: 'MBBS', yearsExperience: null, ratingAvg: 4.8, ratingCount: 12, price: 200, currency: 'SAR' }]);
    expect(parseAvailableDoctors(null)).toEqual([]);
    expect(parseAvailableDoctors({ doctors: [] })).toEqual([]);
  });
  it('fetches available doctors for the specialty and mode', async () => {
    mockApiFetch.mockResolvedValue({ doctors: [{ doctor_id: 'd2', price: 150, currency: 'EGP' }] });
    const list = await fetchAvailableDoctors('internal medicine', 'audio');
    expect(mockApiFetch).toHaveBeenCalledWith('/consultations/instant/available?specialty=internal%20medicine&mode=audio');
    expect(list[0]).toMatchObject({ doctorId: 'd2', price: 150, currency: 'EGP' });
  });
  it('starts with the chosen doctor only (doctor_id in the body)', async () => {
    mockApiFetch.mockResolvedValue({ id: 'i9', status: 'broadcasting', payment_status: 'not_charged', doctors_notified: 1 });
    const r = await startInstant({ specialty: 'cardiology', mode: 'video', doctor_id: 'd1', refund_policy_accepted: true });
    expect(r).toMatchObject({ id: 'i9', doctorsNotified: 1 });
    expect(JSON.parse(mockApiFetch.mock.calls[0][1].body)).toEqual({ specialty: 'cardiology', mode: 'video', doctor_id: 'd1', refund_policy_accepted: true });
  });
  it('the services catalogue carries the consult-now entry first', () => {
    expect(MORE_SERVICES[0]).toMatchObject({ title: 'instant.title', route: '/consultations/instant' });
  });
});
