import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MedicinesService } from './medicines.service';

/** Q59 residual: the change-request review flow gains a needs_info state.
 *  Admin asks the reporter for clarification (with a message); the reporter
 *  answers with corrected fields and the request returns to pending. */
function svc(seed: any) {
  const doc = { ...seed };
  const notifications: any[] = [];
  const s: any = Object.create(MedicinesService.prototype);
  s.audit = () => undefined;
  s.notifyAdmin = async () => undefined;
  Object.defineProperty(s, 'changeRequests', {
    value: {
      findOne: async () => doc,
      updateOne: async (_f: any, u: any) => { Object.assign(doc, u.$set); return { modifiedCount: 1 }; },
    },
  });
  Object.defineProperty(s, 'notifications', { value: { insertOne: async (d: any) => { notifications.push(d); } } });
  return { s: s as MedicinesService, doc, notifications };
}

const base = {
  id: 'ccr_1', type: 'new_item', medicine_id: null, medicine_name: 'دواء',
  changes: { name_ar: 'دواء', name_en: 'Drug' }, current_values: {},
  reporter_id: 'u1', reporter_role: 'patient', status: 'pending',
};

describe('change-request needs_info flow (Q59)', () => {
  it('admin request-info moves pending -> needs_info, stores the message and notifies the reporter', async () => {
    const { s, doc, notifications } = svc(base);
    const out = await s.requestChangeInfo('ccr_1', 'admin1', 'ما هي الشركة المصنعة؟');
    expect(out).toEqual({ ok: true, status: 'needs_info' });
    expect(doc.status).toBe('needs_info');
    expect(doc.info_request.message).toContain('المصنعة');
    expect(doc.info_request.by).toBe('admin1');
    expect(notifications).toHaveLength(1);
    expect(notifications[0].user_id).toBe('u1');
    expect(notifications[0].body_key).toContain('المصنعة');
  });

  it('an empty admin message is refused and nothing changes', async () => {
    const { s, doc } = svc(base);
    await expect(s.requestChangeInfo('ccr_1', 'admin1', '   ')).rejects.toBeInstanceOf(BadRequestException);
    expect(doc.status).toBe('pending');
  });

  it('a guest suggestion can be put in needs_info but no notification is attempted', async () => {
    const { s, doc, notifications } = svc({ ...base, reporter_id: 'guest', reporter_role: 'guest' });
    await s.requestChangeInfo('ccr_1', 'admin1', 'أي تفاصيل إضافية؟');
    expect(doc.status).toBe('needs_info');
    expect(notifications).toHaveLength(0);
  });

  it('the reporter answer merges corrected fields and returns the request to pending', async () => {
    const { s, doc } = svc({ ...base, status: 'needs_info', info_request: { message: 'm', by: 'a', at: new Date() } });
    const out = await s.respondToChangeRequest('ccr_1', { id: 'u1', role: 'patient' }, { changes: { manufacturer: 'Acme' }, note: 'أضفت الشركة' });
    expect(out).toEqual({ ok: true, status: 'pending' });
    expect(doc.status).toBe('pending');
    expect(doc.changes.manufacturer).toBe('Acme');
    expect(doc.changes.name_ar).toBe('دواء');
    expect(doc.info_response.note).toBe('أضفت الشركة');
  });

  it('a stranger cannot answer someone else\'s request', async () => {
    const { s, doc } = svc({ ...base, status: 'needs_info' });
    await expect(s.respondToChangeRequest('ccr_1', { id: 'u2', role: 'patient' }, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(doc.status).toBe('needs_info');
  });

  it('a guest cannot answer (no account to own the request)', async () => {
    const { s } = svc({ ...base, status: 'needs_info', reporter_id: 'guest', reporter_role: 'guest' });
    await expect(s.respondToChangeRequest('ccr_1', { id: 'guest', role: 'guest' }, {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('answering a request that is not in needs_info is refused', async () => {
    const { s } = svc(base);
    await expect(s.respondToChangeRequest('ccr_1', { id: 'u1', role: 'patient' }, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('an answer may not strip the item name away', async () => {
    const { s } = svc({ ...base, status: 'needs_info' });
    await expect(s.respondToChangeRequest('ccr_1', { id: 'u1', role: 'patient' }, { changes: { name_ar: '', name_en: '' } })).rejects.toBeInstanceOf(BadRequestException);
  });
});
