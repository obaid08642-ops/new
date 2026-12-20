import { ForbiddenException } from '@nestjs/common';
import { DoctorsService } from './doctors.module';

/**
 * S4-2: the legacy doctors surface must enforce appointment ownership for
 * every role — a patient only their own appointment, a provider only
 * appointments of doctor profiles they own, admin excepted. Before the fix,
 * transition/appointmentDetail/listMessages checked only the patient case
 * and postMessage checked nothing at all.
 */
describe('DoctorsService appointment ownership (S4-2)', () => {
  const APPT: any = { id: 'appt-1', patient_id: 'patient-1', doctor_id: 'doc-1', patient_name: 'Sara', state: 'scheduled', state_history: [] };

  function queryOf(value: any) {
    return {
      lean: jest.fn().mockResolvedValue(value),
      then: (res: any, rej: any) => Promise.resolve(value).then(res, rej),
    };
  }

  function makeService() {
    const apptDoc: any = {
      ...APPT,
      state_history: [] as any[],
      save: jest.fn().mockResolvedValue(undefined),
      toObject: jest.fn().mockReturnValue({ ...APPT }),
    };
    const doctors: any = {
      // account-1 owns doc-1; account-2 owns doc-2; patient-1 owns none.
      find: jest.fn((filter: any) => queryOf(filter?.account_id === 'account-1' ? [{ id: 'doc-1' }] : filter?.account_id === 'account-2' ? [{ id: 'doc-2' }] : [])),
      findOne: jest.fn(() => queryOf({ id: 'doc-1' })),
    };
    const appts: any = { findOne: jest.fn(() => queryOf(apptDoc)) };
    const msgs: any = {
      find: jest.fn(() => ({ sort: jest.fn().mockReturnValue(queryOf([])) })),
      create: jest.fn().mockResolvedValue({ id: 'm1' }),
    };
    const notes: any = { findOne: jest.fn(() => queryOf(null)), create: jest.fn().mockResolvedValue({}) };
    const notifs: any = { create: jest.fn().mockResolvedValue({}) };
    const bus: any = { emit: jest.fn().mockResolvedValue(undefined) };
    const svc = new DoctorsService(doctors, appts, msgs, notes, notifs, bus);
    return { svc, apptDoc, msgs };
  }

  const owner = { id: 'account-1', role: 'provider' };
  const strangerDoctor = { id: 'account-2', role: 'provider' };
  const pharmacy = { id: 'account-9', role: 'pharmacy' };
  const patient = { id: 'patient-1', role: 'patient' };
  const otherPatient = { id: 'patient-2', role: 'patient' };
  const admin = { id: 'admin-1', role: 'admin' };

  it('transition: cross-doctor and unrelated roles are denied; owner, patient and admin pass', async () => {
    const { svc, apptDoc } = makeService();
    await expect(svc.transition(strangerDoctor, 'appt-1', 'confirmed')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.transition(pharmacy, 'appt-1', 'confirmed')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.transition(otherPatient, 'appt-1', 'confirmed')).rejects.toBeInstanceOf(ForbiddenException);
    expect(apptDoc.save).not.toHaveBeenCalled();
    await expect(svc.transition(owner, 'appt-1', 'confirmed')).resolves.toBeDefined();
    await expect(svc.transition(patient, 'appt-1', 'cancelled')).resolves.toBeDefined();
    await expect(svc.transition(admin, 'appt-1', 'completed')).resolves.toBeDefined();
  });

  it('appointmentDetail: cross-doctor denied, owner allowed', async () => {
    const { svc } = makeService();
    await expect(svc.appointmentDetail(strangerDoctor, 'appt-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.appointmentDetail(owner, 'appt-1')).resolves.toBeDefined();
  });

  it('listMessages: cross-doctor and unrelated patient denied', async () => {
    const { svc } = makeService();
    await expect(svc.listMessages(strangerDoctor, 'appt-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.listMessages(otherPatient, 'appt-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.listMessages(owner, 'appt-1')).resolves.toEqual([]);
  });

  it('postMessage: previously unchecked — unrelated patient and cross-doctor now denied', async () => {
    const { svc, msgs } = makeService();
    await expect(svc.postMessage(otherPatient, 'appt-1', 'hello')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.postMessage(strangerDoctor, 'appt-1', 'hello')).rejects.toBeInstanceOf(ForbiddenException);
    expect(msgs.create).not.toHaveBeenCalled();
    await expect(svc.postMessage(patient, 'appt-1', 'hello')).resolves.toBeDefined();
    await expect(svc.postMessage(owner, 'appt-1', 'hello')).resolves.toBeDefined();
  });

  it('upsertNote: cross-doctor denied even though the role gate passes', async () => {
    const { svc } = makeService();
    await expect(svc.upsertNote(strangerDoctor, 'appt-1', { diagnosis: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.upsertNote(owner, 'appt-1', { diagnosis: 'x' })).resolves.toBeDefined();
    await expect(svc.upsertNote(admin, 'appt-1', { diagnosis: 'x' })).resolves.toBeDefined();
  });
});
