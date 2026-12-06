import { SupportService, supportSlaDueAt, SUPPORT_SLA_HOURS, isSlaBreached } from './support.service';

// FP-A-33 (E-5): SLA set on assign, first response stamped exactly once, internal
// notes never stamp it and never enter the patient-visible thread.
function serviceFor(doc: any) {
  const service: any = Object.create(SupportService.prototype);
  service.req = {
    findOne: jest.fn(async () => doc),
    create: jest.fn(async (d: any) => ({ ...d, toObject: () => ({ ...d }) })),
  };
  service.conn = { collection: jest.fn() };
  return service as SupportService;
}
function ticket(over: any = {}) {
  return {
    id: 'sup-1', user_id: 'pat-1', priority: 'high', status: 'OPEN',
    thread: [], internal_notes: [], sla_due_at: undefined, first_response_at: undefined,
    save: jest.fn(async function (this: any) { return this; }),
    toObject: jest.fn(function (this: any) { return { ...this }; }),
    ...over,
  };
}

describe('FP-A-33 support SLA + first response', () => {
  it('supportSlaDueAt uses the single SUPPORT_SLA_HOURS table (high = 8h, unknown = medium)', () => {
    const from = new Date('2026-01-01T00:00:00Z');
    expect(supportSlaDueAt('high', from).getTime() - from.getTime()).toBe(SUPPORT_SLA_HOURS.high * 3_600_000);
    expect(supportSlaDueAt('nonsense', from).getTime() - from.getTime()).toBe(SUPPORT_SLA_HOURS.medium * 3_600_000);
  });

  it('create() sets sla_due_at from the ticket priority', async () => {
    const svc: any = serviceFor(null);
    svc.ownBooking = jest.fn(async () => null);
    const before = Date.now();
    const r: any = await svc.create({ id: 'pat-1', full_name: 'P', phone: '1', role: 'patient' }, { subject: 's', message: 'm', priority: 'high' });
    expect(r.sla_due_at).toBeInstanceOf(Date);
    expect(r.sla_due_at.getTime()).toBeGreaterThanOrEqual(before + SUPPORT_SLA_HOURS.high * 3_600_000 - 1000);
  });

  it('SLA is set on assign for a ticket that has none (pre-SLA ticket)', async () => {
    const doc = ticket();
    const svc: any = serviceFor(doc);
    const before = Date.now();
    const r: any = await svc.adminUpdateStatus('sup-1', undefined, 'admin-9');
    expect(r.assigned_to).toBe('admin-9');
    expect(r.sla_due_at).toBeInstanceOf(Date);
    expect(r.sla_due_at.getTime()).toBeGreaterThanOrEqual(before + SUPPORT_SLA_HOURS.high * 3_600_000 - 1000);
  });

  it('assign does NOT move an existing sla_due_at', async () => {
    const existing = new Date('2026-01-02T00:00:00Z');
    const doc = ticket({ sla_due_at: existing });
    const svc: any = serviceFor(doc);
    const r: any = await svc.adminUpdateStatus('sup-1', undefined, 'admin-9');
    expect(r.sla_due_at).toBe(existing);
  });

  it('first admin reply stamps first_response_at; the second reply does not move it', async () => {
    const doc = ticket();
    const svc: any = serviceFor(doc);
    const admin = { id: 'admin-9', role: 'admin' };
    await svc.reply(admin, 'sup-1', 'first');
    const stamp = doc.first_response_at;
    expect(stamp).toBeInstanceOf(Date);
    await svc.reply(admin, 'sup-1', 'second');
    expect(doc.first_response_at).toBe(stamp);
    expect(doc.thread).toHaveLength(2);
  });

  it('a patient reply never stamps first_response_at', async () => {
    const doc = ticket();
    const svc: any = serviceFor(doc);
    await svc.reply({ id: 'pat-1', role: 'patient' }, 'sup-1', 'more info');
    expect(doc.first_response_at).toBeUndefined();
  });

  it('an internal note goes to internal_notes only: no thread entry, no first-response stamp', async () => {
    const doc = ticket();
    const svc: any = serviceFor(doc);
    await svc.reply({ id: 'admin-9', role: 'admin' }, 'sup-1', 'note to self', { internal: true });
    expect(doc.internal_notes).toHaveLength(1);
    expect(doc.internal_notes[0].message).toBe('note to self');
    expect(doc.thread).toHaveLength(0);
    expect(doc.first_response_at).toBeUndefined();
  });

  it('isSlaBreached: past due + open = breached; resolved or no deadline = not breached', () => {
    const past = new Date(Date.now() - 1000);
    expect(isSlaBreached({ sla_due_at: past, status: 'OPEN' })).toBe(true);
    expect(isSlaBreached({ sla_due_at: past, status: 'RESOLVED' })).toBe(false);
    expect(isSlaBreached({ status: 'OPEN' })).toBe(false);
  });
});
