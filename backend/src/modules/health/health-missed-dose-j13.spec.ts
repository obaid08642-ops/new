import { HealthService } from './health.service';

// J13-N1: an unlogged dose whose time has passed today derives as 'missed' (it used to stay
// 'pending' forever, so the patient + family missed-dose alert could never fire). The alert
// fires exactly once per (day, time): the marker claim is atomic in the service; here the
// repository double reproduces that claim semantics.
function serviceFor(doc: any) {
  const service: any = Object.create(HealthService.prototype);
  service.reminders = {
    find: jest.fn().mockReturnValue({ sort: jest.fn().mockResolvedValue([doc]) }),
    findOneAndUpdate: jest.fn().mockImplementation(async (q: any, u: any) => {
      const key = q?.missed_notified?.$ne;
      if (!key || (doc.missed_notified || []).includes(key)) return null;
      doc.missed_notified = [...(doc.missed_notified || []), ...(u?.$addToSet?.missed_notified ? [u.$addToSet.missed_notified] : [])];
      return doc;
    }),
  };
  const emit = jest.fn();
  service.events = { emit };
  return { service, emit };
}

const baseDoc = () => ({
  id: 'rem-1', patient_id: 'pat-1', medicine_name_ar: 'دواء', dose: '1',
  time_zone: 'UTC', active: true, log: [], missed_notified: [],
  start_date: new Date(Date.now() - 86400_000),
  createdAt: new Date(Date.now() - 86400_000),
  toObject() { return { ...this }; },
});

describe('J13-N1 missed-dose derivation', () => {
  it('an overdue unlogged dose derives as missed and fires the alert once', async () => {
    const doc: any = { ...baseDoc(), times: ['00:01'] };
    const { service, emit } = serviceFor(doc);
    const rows: any[] = await (service as any).listReminders({ id: 'pat-1' });
    expect(rows[0].today_doses[0].status).toBe('missed');
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('medication.missed', { patient_id: 'pat-1', reminder_id: 'rem-1', time_key: '00:01' });
    const again: any[] = await (service as any).listReminders({ id: 'pat-1' });
    expect(again[0].today_doses[0].status).toBe('missed');
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('a dose still ahead today stays pending and fires nothing', async () => {
    const now = new Date();
    const ahead = new Date(now.getTime() + 2 * 3600_000);
    const sameDay = ahead.getUTCDate() === now.getUTCDate();
    const timeKey = sameDay
      ? `${String(ahead.getUTCHours()).padStart(2, '0')}:${String(ahead.getUTCMinutes()).padStart(2, '0')}`
      : '23:59';
    if (!sameDay && `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}` >= timeKey) return; // last minute of the day: nothing is ahead
    const doc: any = { ...baseDoc(), times: [timeKey] };
    const { service, emit } = serviceFor(doc);
    const rows: any[] = await (service as any).listReminders({ id: 'pat-1' });
    expect(rows[0].today_doses[0].status).toBe('pending');
    expect(emit).not.toHaveBeenCalled();
  });

  it('a logged dose keeps its logged status and fires nothing', async () => {
    const doc: any = { ...baseDoc(), times: ['00:01'], log: [{ at: new Date(), status: 'taken', time_key: '00:01' }] };
    const { service, emit } = serviceFor(doc);
    const rows: any[] = await (service as any).listReminders({ id: 'pat-1' });
    expect(rows[0].today_doses[0].status).toBe('taken');
    expect(emit).not.toHaveBeenCalled();
  });

  it('a reminder whose window has not started does not derive missed', async () => {
    const doc: any = { ...baseDoc(), times: ['00:01'], start_date: new Date(Date.now() + 86400_000) };
    const { service, emit } = serviceFor(doc);
    const rows: any[] = await (service as any).listReminders({ id: 'pat-1' });
    expect(rows[0].today_doses[0].status).toBe('pending');
    expect(emit).not.toHaveBeenCalled();
  });

  it('a dose whose time predates the reminder creation stays pending and fires nothing', async () => {
    // The populated-lists live journey creates a Riyadh reminder after 08:00 and reads both
    // doses as pending: the 08:00 dose was never actionable, so it must not derive missed.
    const now = new Date();
    const past = new Date(now.getTime() - 3600_000);
    if (past.getUTCDate() !== now.getUTCDate()) return; // just after midnight UTC: no past dose today
    const timeKey = `${String(past.getUTCHours()).padStart(2, '0')}:${String(past.getUTCMinutes()).padStart(2, '0')}`;
    const doc: any = { ...baseDoc(), times: [timeKey], createdAt: new Date(now.getTime() - 600_000) };
    const { service, emit } = serviceFor(doc);
    const rows: any[] = await (service as any).listReminders({ id: 'pat-1' });
    expect(rows[0].today_doses[0].status).toBe('pending');
    expect(emit).not.toHaveBeenCalled();
  });
});
