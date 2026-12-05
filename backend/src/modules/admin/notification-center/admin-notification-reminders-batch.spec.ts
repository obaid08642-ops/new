import { AdminNotificationCenterService } from './admin-notification-center.module';

/**
 * A-28 (D-8): the hourly appointment-reminder cron reads the batch's doctor
 * names in ONE provider_profiles query and writes the sent flags in ONE
 * bulkWrite — it used to run a findOne + an updateOne per appointment.
 */
describe('AdminNotificationCenterService.appointmentReminders batching (A-28)', () => {
  const appts: any[] = [
    { _id: 'a1', id: 'appt-1', patient_id: 'p1', doctor_id: 'd1' },
    { _id: 'a2', id: 'appt-2', patient_id: 'p2', doctor_id: 'd1' },
    { _id: 'a3', id: 'appt-3', patient_account_id: 'p3', doctor_user_id: 'u9' },
    { _id: 'a4', id: 'appt-4', doctor_id: 'd1' }, // no patient id: skipped, never marked
    { _id: 'a5', id: 'appt-5', patient_id: 'p4', doctor_id: 'dX', doctor_user_id: 'u9' }, // doctor_id unmatched: the $or's user_id arm resolves it
  ];
  const profiles: any[] = [
    { id: 'd1', user_id: 'u1', name: 'Dr One', name_ar: 'Doctor One (ar)' },
    { id: 'd9', user_id: 'u9', name: 'Dr Nine', name_ar: '' },
  ];

  function makeService() {
    const appointmentsCol: any = {
      find: jest.fn(() => ({ limit: jest.fn(() => ({ toArray: async () => appts })) })),
      bulkWrite: jest.fn(async () => ({})),
      updateOne: jest.fn(async () => ({})),
    };
    const profilesCol: any = {
      find: jest.fn(() => ({ toArray: async () => profiles })),
      findOne: jest.fn(async () => null),
    };
    const conn: any = {
      collection: jest.fn((n: string) => (n === 'appointments' ? appointmentsCol : profilesCol)),
    };
    const push: any = { queueTemplated: jest.fn(async () => undefined) };
    const svc = new AdminNotificationCenterService(conn, push);
    return { svc, appointmentsCol, profilesCol, push };
  }

  it('one profile read and one bulkWrite serve the whole batch', async () => {
    const { svc, appointmentsCol, profilesCol, push } = makeService();
    await svc.appointmentReminders();

    expect(profilesCol.find).toHaveBeenCalledTimes(1);
    expect(profilesCol.findOne).not.toHaveBeenCalled();
    expect(appointmentsCol.updateOne).not.toHaveBeenCalled();

    // four sendable appointments, each queued with its resolved doctor name
    expect(push.queueTemplated).toHaveBeenCalledTimes(4);
    const byPatient = new Map(push.queueTemplated.mock.calls.map((c: any[]) => [c[0], c[4]]));
    expect(byPatient.get('p1')).toEqual({ doctor: 'Doctor One (ar)' }); // name_ar preferred
    expect(byPatient.get('p2')).toEqual({ doctor: 'Doctor One (ar)' }); // same doctor, read once
    // p3's appointment carries doctor_user_id only: the ORIGINAL per-row code
    // resolved a name only when doctor_id was present (its $or's user_id arm
    // was a fallback for an unmatched doctor_id, never a standalone join), so
    // the batched code faithfully keeps '' here — A-28 changes the query
    // shape, never the semantics.
    expect(byPatient.get('p3')).toEqual({ doctor: '' });
    expect(byPatient.get('p4')).toEqual({ doctor: 'Dr Nine' }); // doctor_id 'dX' unmatched → user_id 'u9' arm; name_ar empty → name

    // the sent flags land in a single bulkWrite of updateOne ops, a4 excluded
    expect(appointmentsCol.bulkWrite).toHaveBeenCalledTimes(1);
    const ops = appointmentsCol.bulkWrite.mock.calls[0][0];
    expect(ops.map((o: any) => o.updateOne.filter._id)).toEqual(['a1', 'a2', 'a3', 'a5']);
    expect(ops[0].updateOne.update).toEqual({ $set: { reminder_24h_sent: true } });
  });

  it('an empty window performs no profile read and no write', async () => {
    const { svc, appointmentsCol, profilesCol } = makeService();
    appointmentsCol.find.mockImplementation(() => ({ limit: jest.fn(() => ({ toArray: async () => [] })) }));
    await svc.appointmentReminders();
    expect(profilesCol.find).not.toHaveBeenCalled();
    expect(appointmentsCol.bulkWrite).not.toHaveBeenCalled();
  });
});
