import { SupportService } from './support.service';

// FP-A-33 follow-up (lead review on #2899): internal_notes, sla_due_at and
// first_response_at are staff-only. Every non-admin read path (mine, getOne,
// listTickets, reply) must strip them; admin reads keep full visibility.
// The strip is response-only — the stored document keeps the fields.
const STAFF_FIELDS = ['internal_notes', 'sla_due_at', 'first_response_at'];

function ticketDoc(over: any = {}) {
  return {
    id: 'sup-1', user_id: 'pat-1', subject: 'help', status: 'OPEN', priority: 'high',
    thread: [{ by: 'pat-1', role: 'patient', message: 'hi', at: new Date() }],
    internal_notes: [{ by: 'admin-9', message: 'staff only note', at: new Date() }],
    sla_due_at: new Date('2026-01-01T08:00:00Z'),
    first_response_at: new Date('2026-01-01T02:00:00Z'),
    save: jest.fn(async function (this: any) { return this; }),
    toObject: jest.fn(function (this: any) { const { save, toObject, ...rest } = this; return { ...rest }; }),
    ...over,
  };
}

function serviceFor(doc: any) {
  const service: any = Object.create(SupportService.prototype);
  service.req = {
    findOne: jest.fn(async () => doc),
    find: jest.fn().mockReturnValue({
      sort: jest.fn().mockReturnValue({ limit: jest.fn().mockResolvedValue([doc]) }),
    }),
  };
  service.conn = { collection: jest.fn() };
  return service as SupportService;
}

function expectStripped(out: any) {
  for (const f of STAFF_FIELDS) expect(out).not.toHaveProperty(f);
  expect(out.id).toBe('sup-1');
  expect(out.subject).toBe('help');
}

describe('FP-A-33 staff-only fields never reach non-admin readers (#2899 review)', () => {
  it('mine(): the patient list carries no staff fields', async () => {
    const svc: any = serviceFor(ticketDoc());
    const rows: any[] = await svc.mine({ id: 'pat-1', role: 'patient' });
    expect(rows).toHaveLength(1);
    expectStripped(rows[0]);
  });

  it('getOne(): a non-admin owner is stripped; an admin keeps full visibility', async () => {
    const svc: any = serviceFor(ticketDoc());
    expectStripped(await svc.getOne({ id: 'pat-1', role: 'patient' }, 'sup-1'));
    const adminView: any = await svc.getOne({ id: 'admin-9', role: 'admin' }, 'sup-1');
    expect(adminView.internal_notes).toHaveLength(1);
    expect(adminView.sla_due_at).toBeInstanceOf(Date);
    expect(adminView.first_response_at).toBeInstanceOf(Date);
  });

  it('listTickets(): the tickets list carries no staff fields', async () => {
    const svc: any = serviceFor(ticketDoc());
    const rows: any[] = await svc.listTickets('pat-1');
    expect(rows).toHaveLength(1);
    expectStripped(rows[0]);
  });

  it('reply(): a patient reply response is stripped, the stored doc keeps the fields', async () => {
    const doc = ticketDoc();
    const svc: any = serviceFor(doc);
    const out: any = await svc.reply({ id: 'pat-1', role: 'patient' }, 'sup-1', 'more info');
    expectStripped(out);
    expect(doc.internal_notes).toHaveLength(1);
    expect(doc.sla_due_at).toBeInstanceOf(Date);
  });

  it('reply(): an admin reply response keeps the staff fields', async () => {
    const doc = ticketDoc();
    const svc: any = serviceFor(doc);
    const out: any = await svc.reply({ id: 'admin-9', role: 'admin' }, 'sup-1', 'we are on it');
    expect(out.internal_notes).toHaveLength(1);
    expect(out.sla_due_at).toBeInstanceOf(Date);
    expect(out.first_response_at).toBeInstanceOf(Date);
  });
});
