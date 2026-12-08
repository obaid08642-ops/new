import { RadiologyReminderCron } from './radiology-reminder.cron';

// B5-M12: the prep-reminder cron injected the CENTRE store and queried it for the OPS store's
// fields (state / scheduled_at / service_id populate), so it matched nothing forever. It now
// scans the ops store the booking flow writes. The fake model below HONOURS the query
// (state + scheduled_at window) and returns plain rows with no .populate — the old code
// would crash or match nothing against it.
function fakeModel(bookings: any[]) {
  const queries: any[] = [];
  return {
    queries,
    find: jest.fn(async (q: any) => {
      queries.push(q);
      return bookings.filter((b) => b.state === q.state && b.scheduled_at > q.scheduled_at.$gt && b.scheduled_at < q.scheduled_at.$lt);
    }),
  };
}

const at = (hours: number) => new Date(Date.now() + hours * 3600_000);

describe('RadiologyReminderCron (B5-M12)', () => {
  it('emits prep reminders at 24h / 12h / 2h for CONFIRMED ops-store bookings', async () => {
    const model = fakeModel([
      { id: 'b24', patient_id: 'p1', state: 'CONFIRMED', scheduled_at: at(23.6) },
      { id: 'b12', patient_id: 'p2', state: 'CONFIRMED', scheduled_at: at(11.6) },
      { id: 'b2', patient_id: 'p3', state: 'CONFIRMED', scheduled_at: at(1.6) },
      { id: 'b5', patient_id: 'p4', state: 'CONFIRMED', scheduled_at: at(5) }, // not a reminder point
      { id: 'bP', patient_id: 'p5', state: 'PENDING', scheduled_at: at(1.6) }, // not confirmed
    ]);
    const events = { emit: jest.fn() };
    const cron = new RadiologyReminderCron(model as never, events as never);
    await cron.handlePreparationReminders();

    // the query targets the real ops-store fields
    expect(model.queries).toHaveLength(1);
    expect(model.queries[0].state).toBe('CONFIRMED');
    expect(model.queries[0].scheduled_at.$gt).toBeInstanceOf(Date);
    expect(model.queries[0].scheduled_at.$lt.getTime() - model.queries[0].scheduled_at.$gt.getTime()).toBe(25 * 3600_000);

    const emitted = events.emit.mock.calls.filter((c: any[]) => c[0] === 'radiology.prep_reminder').map((c: any[]) => c[1]);
    expect(emitted).toEqual(expect.arrayContaining([
      { patient_id: 'p1', booking_id: 'b24', hours: 24 },
      { patient_id: 'p2', booking_id: 'b12', hours: 12 },
      { patient_id: 'p3', booking_id: 'b2', hours: 2 },
    ]));
    expect(emitted).toHaveLength(3);
  });

  it('a centre-store-shaped row (status vocabulary, no schedule) can never produce a reminder', async () => {
    const model = fakeModel([{ id: 'c1', patient_id: 'p9', status: 'CONFIRMED' }]); // radiologycenterbookings shape
    const events = { emit: jest.fn() };
    const cron = new RadiologyReminderCron(model as never, events as never);
    await cron.handlePreparationReminders();
    expect(events.emit).not.toHaveBeenCalled();
  });
});
