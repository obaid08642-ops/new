import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AdminCrmController } from './admin-crm.controller';

// FP-A-36 (E-9 part 2): tag assign/remove write path on patient_crm_tags
// (provider_id = acting admin id, tags live in custom_tags via $addToSet/$pull).
function make(userExists = true) {
  const state: any = { row: null as any, updates: [] as any[] };
  const conn: any = {
    collection: (name: string) => ({
      findOne: jest.fn(async (q: any) => {
        if (name === 'users') return userExists ? { _id: 'u' } : null;
        if (name === 'patient_crm_tags') return state.row;
        return null;
      }),
      updateOne: jest.fn(async (q: any, u: any) => {
        state.updates.push({ q, u });
        if (!state.row) state.row = { provider_id: q.provider_id, patient_id: q.patient_id, custom_tags: [] };
        if (u.$addToSet?.custom_tags && !state.row.custom_tags.includes(u.$addToSet.custom_tags)) state.row.custom_tags.push(u.$addToSet.custom_tags);
        if (u.$pull?.custom_tags) state.row.custom_tags = state.row.custom_tags.filter((x: string) => x !== u.$pull.custom_tags);
        return { acknowledged: true };
      }),
    }),
  };
  const audit: any = { write: jest.fn() };
  return { ctl: new AdminCrmController(conn, audit, { providerStatement: jest.fn(async () => ({})) } as any), state, audit };
}
const me = { id: 'admin-1' };

describe('FP-A-36 CRM patient tags', () => {
  it('assign writes $addToSet on patient_crm_tags scoped to the acting admin and returns the tag', async () => {
    const { ctl, state, audit } = make();
    const r: any = await ctl.addPatientTag('pat-1', { tag: '  متابعة خاصة  ' } as any, me);
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].q).toEqual({ provider_id: 'admin-1', patient_id: 'pat-1' });
    expect(state.updates[0].u.$addToSet).toEqual({ custom_tags: 'متابعة خاصة' });
    expect(state.updates[0].u.$setOnInsert.provider_id).toBe('admin-1');
    expect(r.tags).toContain('متابعة خاصة');
    expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'crm_patient_tag_add' }));
  });

  it('assigning the same tag twice keeps one copy', async () => {
    const { ctl } = make();
    await ctl.addPatientTag('pat-1', { tag: 'VIP' } as any, me);
    const r: any = await ctl.addPatientTag('pat-1', { tag: 'VIP' } as any, me);
    expect(r.tags.filter((x: string) => x === 'VIP')).toHaveLength(1);
  });

  it('remove writes $pull and returns the remaining tags', async () => {
    const { ctl, state, audit } = make();
    await ctl.addPatientTag('pat-1', { tag: 'VIP' } as any, me);
    await ctl.addPatientTag('pat-1', { tag: 'مزمن' } as any, me);
    const r: any = await ctl.removePatientTag('pat-1', 'VIP', me);
    expect(state.updates[state.updates.length - 1].u.$pull).toEqual({ custom_tags: 'VIP' });
    expect(r.tags).toEqual(['مزمن']);
    expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'crm_patient_tag_remove' }));
  });

  it('an empty tag is refused and an unknown patient is 404 — nothing is written', async () => {
    const { ctl, state } = make();
    await expect(ctl.addPatientTag('pat-1', { tag: '   ' } as any, me)).rejects.toBeInstanceOf(BadRequestException);
    const missing = make(false);
    await expect(missing.ctl.addPatientTag('ghost', { tag: 'VIP' } as any, me)).rejects.toBeInstanceOf(NotFoundException);
    expect(state.updates).toHaveLength(0);
    expect(missing.state.updates).toHaveLength(0);
  });

  it('patientTags returns [] when no tag row exists yet', async () => {
    const { ctl } = make();
    await expect(ctl.patientTags('pat-1', me)).resolves.toEqual({ patient_id: 'pat-1', tags: [] });
  });
});
