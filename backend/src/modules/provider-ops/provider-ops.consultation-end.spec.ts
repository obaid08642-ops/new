import 'reflect-metadata';
import { BadRequestException, ForbiddenException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { ProviderCompatController, ProviderOpsService } from './provider-ops.module';
import { ROLES_KEY } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';

// B5-H2: POST /provider/consultation/end wrote `doctor_appointments` — a collection nothing
// reads — with no ownership check, open to every provider role. It now delegates to the
// canonical AppointmentsService.finish over the `appointments` store. The fake below honours
// finish's contract (load → access assert → terminal-state guard → COMPLETED + summary); the
// care module's own specs prove the real implementation against its models.
function fakeAppointments(store: Record<string, any>) {
  return {
    finish: jest.fn(async (id: string, body: any, user: any) => {
      const appt = store[id];
      if (!appt) throw new NotFoundException();
      if (user?.role !== 'admin' && appt.doctor_user_id !== user?.id) throw new ForbiddenException();
      if (appt.status === 'COMPLETED') return { success: true, appointment: appt, already_completed: true };
      if (body?.notes || body?.diagnosis) appt.summary = { notes: body.notes, diagnosis: body.diagnosis };
      appt.status = 'COMPLETED';
      appt.completed_at = new Date();
      return { success: true, appointment: appt };
    }),
  };
}

function setup(store: Record<string, any>) {
  const touched: string[] = [];
  const conn = { collection: (name: string) => { touched.push(name); throw new Error('endConsultation must not write raw collections anymore'); } };
  const appointments = fakeAppointments(store);
  const svc = new ProviderOpsService(conn as never, { emit: jest.fn() } as never, appointments as never);
  return { svc, appointments, touched };
}

const doctor = { id: 'dr-1', role: 'doctor' };

describe('POST /provider/consultation/end (B5-H2)', () => {
  it('the route is doctor/admin only (was: every provider role)', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, ProviderCompatController.prototype.endConsultation);
    expect(roles).toEqual([UserRole.DOCTOR, UserRole.ADMIN]);
  });

  it('the owning doctor ends the visit and the end state lands in `appointments`', async () => {
    const store: Record<string, any> = { a1: { id: 'a1', patient_id: 'p1', doctor_user_id: 'dr-1', status: 'IN_PROGRESS' } };
    const { svc, appointments, touched } = setup(store);
    await expect(svc.endConsultation(doctor, { appointment_id: 'a1', notes: 'S: ok', diagnosis: 'flu' })).resolves.toEqual({ ok: true, state: 'completed' });
    expect(appointments.finish).toHaveBeenCalledWith('a1', expect.objectContaining({ appointment_id: 'a1' }), doctor);
    expect(store.a1.status).toBe('COMPLETED');
    expect(store.a1.summary).toMatchObject({ notes: 'S: ok', diagnosis: 'flu' });
    expect(touched).toEqual([]); // no raw writes — least of all to doctor_appointments
  });

  it('a non-owner doctor is denied and nothing changes', async () => {
    const store = { a1: { id: 'a1', patient_id: 'p1', doctor_user_id: 'dr-2', status: 'IN_PROGRESS' } };
    const { svc } = setup(store);
    await expect(svc.endConsultation(doctor, { appointment_id: 'a1' })).rejects.toThrow(ForbiddenException);
    expect(store.a1.status).toBe('IN_PROGRESS');
  });

  it('an unknown appointment 404s; a missing id is a 400 before any delegation', async () => {
    const { svc, appointments } = setup({});
    await expect(svc.endConsultation(doctor, { appointment_id: 'nope' })).rejects.toThrow(NotFoundException);
    await expect(svc.endConsultation(doctor, {})).rejects.toThrow(BadRequestException);
    expect(appointments.finish).toHaveBeenCalledTimes(1); // only the 404 call reached the delegate
  });

  it('a repeat end reports already_completed instead of rewriting the visit', async () => {
    const store = { a1: { id: 'a1', patient_id: 'p1', doctor_user_id: 'dr-1', status: 'COMPLETED' } };
    const { svc } = setup(store);
    await expect(svc.endConsultation(doctor, { appointment_id: 'a1' })).resolves.toEqual({ ok: true, state: 'completed', already_completed: true });
  });

  it('without the care wiring the endpoint fails honestly instead of writing into the void', async () => {
    const svc = new ProviderOpsService({ collection: () => { throw new Error('must not be called'); } } as never, { emit: jest.fn() } as never);
    await expect(svc.endConsultation(doctor, { appointment_id: 'a1' })).rejects.toThrow(InternalServerErrorException);
  });
});
