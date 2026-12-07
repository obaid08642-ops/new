import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ProviderOpsService } from './provider-ops.module';

// B5-H1: the provider-ops nursing surface (checklist / sign / track / escalate) acted on ANY
// homecare booking by id — nursingSign could complete a stranger's visit with a stored patient
// signature. Every op now resolves the booking and requires assignment to the caller (the
// home-care assertProviderMutation rule), with the unassigned pool left open to nursing roles.
function setup(bookings: Record<string, any>, account: any = null) {
  const updates: any[] = [];
  const inserted: any[] = [];
  const conn = {
    collection: (name: string) => {
      if (name === 'homecarebookings') return {
        findOne: async (q: any) => bookings[q.id] ?? null,
        updateOne: async (q: any, u: any) => { updates.push([q, u]); return { matchedCount: 1 }; },
      };
      if (name === 'provider_accounts') return { findOne: async () => account };
      if (name === 'notifications') return { insertOne: async (d: any) => { inserted.push(d); } };
      throw new Error(`unexpected collection ${name}`);
    },
  };
  return { svc: new ProviderOpsService(conn as never, { emit: jest.fn() } as never), updates, inserted };
}

const nurseA = { id: 'nurse-a', role: 'nurse' };
const nurseB = { id: 'nurse-b', role: 'nurse' };
const admin = { id: 'adm-1', role: 'admin' };
const SIG = 'x'.repeat(120);
const mine = { id: 'bk-1', provider_id: 'nurse-a', patient_id: 'p-1', state: 'IN_PROGRESS' };

describe('provider-ops nursing ownership (B5-H1)', () => {
  it('the assigned nurse can run every op; sign completes the visit', async () => {
    const { svc, updates, inserted } = setup({ 'bk-1': { ...mine } });
    await expect(svc.nursingChecklist(nurseA, 'bk-1', 'before', { gloves: true })).resolves.toMatchObject({ ok: true, phase: 'before' });
    await expect(svc.nursingTrack(nurseA, 'bk-1', 24.7, 46.7)).resolves.toEqual({ ok: true });
    await expect(svc.nursingSign(nurseA, 'bk-1', SIG, 'Patient One')).resolves.toMatchObject({ ok: true, state: 'COMPLETED' });
    await expect(svc.nursingEscalate(nurseA, 'bk-1', 'patient fell')).resolves.toEqual({ ok: true, escalated: true });
    const signUpdate = updates.find(([, u]) => u.$set?.patient_signature);
    expect(signUpdate?.[1].$set.state).toBe('COMPLETED');
    expect(inserted).toHaveLength(1); // the escalation alert to admin
  });

  it('another nurse is denied on every op and nothing is written', async () => {
    const { svc, updates, inserted } = setup({ 'bk-1': { ...mine } });
    await expect(svc.nursingChecklist(nurseB, 'bk-1', 'before', { gloves: true })).rejects.toThrow(ForbiddenException);
    await expect(svc.nursingSign(nurseB, 'bk-1', SIG, 'Patient One')).rejects.toThrow(ForbiddenException);
    await expect(svc.nursingTrack(nurseB, 'bk-1', 24.7, 46.7)).rejects.toThrow(ForbiddenException);
    await expect(svc.nursingEscalate(nurseB, 'bk-1', 'patient fell')).rejects.toThrow(ForbiddenException);
    expect(updates).toHaveLength(0);
    expect(inserted).toHaveLength(0);
  });

  it('assignment under nurse_id or provider_account_id also counts', async () => {
    const byNurseId = setup({ 'bk-1': { id: 'bk-1', nurse_id: 'nurse-a', state: 'IN_PROGRESS' } });
    await expect(byNurseId.svc.nursingChecklist(nurseA, 'bk-1', 'after', {})).resolves.toMatchObject({ ok: true });
    const byAccountId = setup({ 'bk-1': { id: 'bk-1', provider_account_id: 'acc-a', state: 'IN_PROGRESS' } });
    await expect(byAccountId.svc.nursingChecklist({ id: 'acc-a', role: 'nursing' }, 'bk-1', 'after', {})).resolves.toMatchObject({ ok: true });
  });

  it('the caller is resolved through their provider_accounts row (user_id → account id)', async () => {
    const { svc } = setup({ 'bk-1': { id: 'bk-1', provider_account_id: 'acc-a', state: 'IN_PROGRESS' } }, { id: 'acc-a', user_id: 'user-a' });
    await expect(svc.nursingSign({ id: 'user-a', role: 'home_care' }, 'bk-1', SIG, 'Patient One')).resolves.toMatchObject({ ok: true });
  });

  it('an unassigned booking is the pool: any nursing-role caller may work it', async () => {
    const { svc } = setup({ 'bk-1': { id: 'bk-1', patient_id: 'p-1', state: 'PROVIDER_ASSIGNED' } });
    await expect(svc.nursingChecklist(nurseB, 'bk-1', 'supplies', { kit: true })).resolves.toMatchObject({ ok: true });
  });

  it('an admin may act on any booking', async () => {
    const { svc } = setup({ 'bk-1': { ...mine } });
    await expect(svc.nursingSign(admin, 'bk-1', SIG, 'Patient One')).resolves.toMatchObject({ ok: true, state: 'COMPLETED' });
  });

  it('an unknown booking is a 404, not a silent success', async () => {
    const { svc, updates } = setup({});
    await expect(svc.nursingChecklist(nurseA, 'nope', 'before', {})).rejects.toThrow(NotFoundException);
    await expect(svc.nursingSign(nurseA, 'nope', SIG, 'Patient One')).rejects.toThrow(NotFoundException);
    expect(updates).toHaveLength(0);
  });
});
