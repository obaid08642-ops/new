import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection } from 'mongoose';
import { InstantConsultationService } from './instant-consultation.service';

// Starting the in-memory MongoDB can take longer than the 5 s default hook timeout on a busy machine.
jest.setTimeout(120_000);

// U-38 (audit3 J6-N1 = audit5 PATIENT F-03): the instant-consult expiry fallback stops being a stub.
// The earliest slot + alternatives are computed from the booking path's slot engine (SlotService is
// stubbed here with fixed per-doctor answers — the engine's own rules have their own specs), the
// expired view carries them, and POST .../fallback books the offered slot / records the refund choice.
describe('instant consultation: expiry fallback (U-38)', () => {
  let server: MongoMemoryServer;
  let conn: Connection;
  let svc: InstantConsultationService;
  let svcNoSlots: InstantConsultationService;

  const SLOT_A = new Date(Date.now() + 2 * 3600_000).toISOString();
  const SLOT_B = new Date(Date.now() + 3 * 3600_000).toISOString();
  const slot = (start: string) => ({ id: start, start, end: new Date(new Date(start).getTime() + 30 * 60_000).toISOString(), label: start.substring(11, 16), available: true });
  const slotsStub = {
    slotsForDate: async (doctor: any, dateStr: string) => {
      const starts: Record<string, string> = { 'doc-a': SLOT_A, 'doc-b': SLOT_B };
      const s = starts[doctor.id as string];
      // Only "today" (the first day the service asks about) carries the slot, like a real diary would.
      const isFirstDay = dateStr === new Date().toISOString().substring(0, 10);
      return { date: dateStr, service_type: 'video' as const, slots: s && isFirstDay ? [slot(s)] : [] };
    },
  };
  const emptyStub = { slotsForDate: async (_doctor: any, dateStr: string) => ({ date: dateStr, service_type: 'video' as const, slots: [] as any[] }) };

  const seedExpired = async (id: string, patient: string) => {
    await conn.collection('instant_consultations').insertOne({
      id, patient_id: patient, family_member_id: null, specialty: 'cardiology', mode: 'video',
      status: 'broadcasting', expires_at: new Date(Date.now() - 60_000), created_at: new Date(Date.now() - 240_000),
      notified_doctor_ids: [], declined_by: [],
    });
  };

  beforeAll(async () => {
    server = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(server.getUri(), { dbName: 'instant_fallback' }).asPromise();
    // Eligible = the licensed/approved gate isEligible enforces (active, publicly eligible, medical
    // review approved, verified unlapsed licence); a bare active profile is never offered a fallback slot.
    const eligible = {
      type: 'doctor', status: 'active', public_eligibility: true, medical_review_status: 'approved',
      license_verified: true, license_expiry_date: new Date(Date.now() + 365 * 24 * 3600_000),
    };
    await conn.collection('provider_profiles').insertMany([
      { id: 'doc-a', specialty: 'cardiology', price_video: 100, price_audio: 80, ...eligible },
      { id: 'doc-b', specialty: 'cardiology', price_video: 120, price_audio: 90, ...eligible },
      { id: 'doc-c', specialty: 'cardiology', price_video: 110, price_audio: 85, ...eligible },
      { id: 'doc-derm', specialty: 'dermatology', price_video: 100, price_audio: 80, ...eligible },
    ]);
    svc = new InstantConsultationService(conn, slotsStub as any);
    svcNoSlots = new InstantConsultationService(conn, emptyStub as any);
    await svc.onModuleInit();
  });
  afterAll(async () => {
    await conn?.close();
    await server?.stop();
  });

  it('no online doctors: the conflict carries the real earliest slot and alternatives, not nulls', async () => {
    await expect(svc.create({ id: 'pat-fb-1' }, { specialty: 'cardiology', mode: 'video', refund_policy_accepted: true }))
      .rejects.toMatchObject({ response: { message: 'instant_no_online_doctors', earliest_slot: { doctor_id: 'doc-a', starts_at: SLOT_A }, alternatives: [{ doctor_id: 'doc-b', starts_at: SLOT_B }] } });
    // Nothing was created for the patient.
    expect(await conn.collection('instant_consultations').countDocuments({ patient_id: 'pat-fb-1' })).toBe(0);
  });

  it('an expired request view advertises the computed fallback', async () => {
    await seedExpired('req-fb-view', 'pat-fb-2');
    const v: any = await svc.get({ id: 'pat-fb-2' }, 'req-fb-view');
    expect(v.status).toBe('expired');
    expect(v.fallback).toEqual({
      options: ['earliest_slot', 'refund'],
      earliest_slot: { doctor_id: 'doc-a', starts_at: SLOT_A },
      alternatives: [{ doctor_id: 'doc-b', starts_at: SLOT_B }],
    });
  });

  it('choosing earliest_slot books that slot as a scheduled appointment and closes the request as accepted', async () => {
    await seedExpired('req-fb-book', 'pat-fb-3');
    const v: any = await svc.chooseFallback({ id: 'pat-fb-3' }, 'req-fb-book', 'earliest_slot');
    expect(v.status).toBe('accepted');
    expect(v.accepted_by).toBe('doc-a');
    expect(typeof v.appointment_id).toBe('string');
    const appt = await conn.collection('appointments').findOne({ id: v.appointment_id });
    expect(appt).toMatchObject({
      patient_id: 'pat-fb-3', doctor_user_id: 'doc-a', provider_id: 'doc-a', service_type: 'consultation',
      mode: 'video', specialty: 'cardiology', instant: true, instant_request_id: 'req-fb-book',
      status: 'scheduled', payment_status: 'not_charged', price: 100,
    });
    expect(new Date(appt!.slot_start).toISOString()).toBe(SLOT_A);
    const doc = await conn.collection('instant_consultations').findOne({ id: 'req-fb-book' });
    expect(doc).toMatchObject({ status: 'accepted', fallback_choice: 'earliest_slot' });
    // A second answer is refused — the request is accepted now.
    await expect(svc.chooseFallback({ id: 'pat-fb-3' }, 'req-fb-book', 'refund'))
      .rejects.toMatchObject({ response: { message: 'instant_already_accepted' } });
  });

  it('choosing refund only records the choice (nothing was ever charged) and closes the offer', async () => {
    await seedExpired('req-fb-refund', 'pat-fb-4');
    const v: any = await svc.chooseFallback({ id: 'pat-fb-4' }, 'req-fb-refund', 'refund');
    expect(v.status).toBe('expired');
    expect(v.payment_status).toBe('not_charged');
    expect(v.fallback.choice).toBe('refund');
    expect(await conn.collection('appointments').countDocuments({ instant_request_id: 'req-fb-refund' })).toBe(0);
    await expect(svc.chooseFallback({ id: 'pat-fb-4' }, 'req-fb-refund', 'earliest_slot'))
      .rejects.toMatchObject({ response: { message: 'instant_fallback_already_chosen' } });
  });

  it('a still-broadcasting request has no fallback to answer', async () => {
    await conn.collection('instant_consultations').insertOne({
      id: 'req-fb-open', patient_id: 'pat-fb-5', family_member_id: null, specialty: 'cardiology', mode: 'video',
      status: 'broadcasting', expires_at: new Date(Date.now() + 120_000), created_at: new Date(),
      notified_doctor_ids: [], declined_by: [],
    });
    await expect(svc.chooseFallback({ id: 'pat-fb-5' }, 'req-fb-open', 'earliest_slot'))
      .rejects.toMatchObject({ response: { message: 'instant_fallback_not_offered' } });
  });

  it('when no doctor of the specialty has any slot, the offer is honestly empty and choosing it is refused', async () => {
    await seedExpired('req-fb-none', 'pat-fb-6');
    const v: any = await svcNoSlots.get({ id: 'pat-fb-6' }, 'req-fb-none');
    expect(v.fallback.earliest_slot).toBeNull();
    expect(v.fallback.alternatives).toEqual([]);
    await expect(svcNoSlots.chooseFallback({ id: 'pat-fb-6' }, 'req-fb-none', 'earliest_slot'))
      .rejects.toMatchObject({ response: { message: 'instant_fallback_unavailable' } });
  });

  it("another patient's request is not found, fallback included", async () => {
    await seedExpired('req-fb-foreign', 'pat-fb-7');
    await expect(svc.chooseFallback({ id: 'pat-fb-8' }, 'req-fb-foreign', 'refund'))
      .rejects.toMatchObject({ response: { message: 'instant_request_not_found' } });
  });
});
