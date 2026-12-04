/**
 * Q95: POST /medical-reports must not let a provider write into a stranger's record.
 * A doctor with no care relationship to the patient gets 403; the treating provider
 * (linked visit/booking, or any existing appointment/booking with the patient) passes.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MedicalReportsService } from './medical-reports.service';

type Rows = Record<string, any[]>;

function build(rows: Rows) {
  const seen: any = { created: null };
  const model: any = {
    create: async (p: any) => { seen.created = p; return { id: 'r1', critical: false, tracking_id: 'T', toObject: () => p }; },
  };
  const findIn = (collection: string, filter: any) => {
    const all = rows[collection] || [];
    return all.find((r) => {
      if (filter?.id?.$eq && r.id !== filter.id.$eq) return false;
      if (filter?.patient_id?.$eq && r.patient_id !== filter.patient_id.$eq) return false;
      if (filter?.$or) {
        const idLists = filter.$or.flatMap((clause: any) => Object.values(clause).flatMap((c: any) => c?.$in || []));
        const fields = ['doctor_id', 'provider_id', 'provider_account_id'];
        if (!fields.some((f) => idLists.includes(r[f]))) return false;
      }
      return true;
    }) || null;
  };
  const connection: any = {
    collection: (name: string) => ({
      findOne: async (filter: any) => {
        if (name === 'provider_profiles') return { id: 'prof-1' };
        return findIn(name, filter);
      },
      find: (filter: any) => ({
        limit: () => ({
          toArray: async () => (rows[name] || []).filter((r) => {
            if (filter?.patient_id?.$eq && r.patient_id !== filter.patient_id.$eq) return false;
            if (Array.isArray(filter?.state?.$nin) && filter.state.$nin.includes(r.state)) return false;
            return true;
          }),
        }),
      }),
    }),
  };
  const svc = new MedicalReportsService(model, { emit: () => undefined } as any, connection, { record: async () => undefined, recordMany: async () => undefined } as any);
  return { svc, seen };
}

const doctor = { id: 'doc-user', role: 'doctor' };
const body = { patient_id: 'p1', title_ar: 't', critical: true };

describe('Q95 care relationship on POST /medical-reports', () => {
  it('a doctor with no relation to the patient is refused 403 and nothing is stored', async () => {
    const { svc, seen } = build({ appointments: [], lab_bookings: [], radiology_bookings: [] });
    await expect(svc.create(doctor, { ...body })).rejects.toBeInstanceOf(ForbiddenException);
    expect(seen.created).toBeNull();
  });

  it('the treating doctor (an appointment with the patient) may write', async () => {
    const { svc, seen } = build({ appointments: [{ id: 'a1', patient_id: 'p1', doctor_id: 'prof-1', status: 'COMPLETED' }] });
    await svc.create(doctor, { ...body });
    expect(seen.created.patient_id).toBe('p1');
  });

  it('a report on the doctor\'s own visit passes; on another doctor\'s visit it is 403', async () => {
    const own = build({ appointments: [{ id: 'a1', patient_id: 'p1', doctor_id: 'prof-1' }] });
    await own.svc.create(doctor, { ...body, appointment_id: 'a1' });
    expect(own.seen.created.appointment_id).toBe('a1');
    const other = build({ appointments: [{ id: 'a2', patient_id: 'p1', doctor_id: 'someone-else' }] });
    await expect(other.svc.create(doctor, { ...body, appointment_id: 'a2' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(other.seen.created).toBeNull();
  });

  it('a visit of a different patient stays a BadRequest (previous behaviour)', async () => {
    const { svc } = build({ appointments: [{ id: 'a3', patient_id: 'p2', doctor_id: 'prof-1' }] });
    await expect(svc.create(doctor, { ...body, appointment_id: 'a3' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a lab report on the lab\'s own booking passes; on another lab\'s booking it is 403', async () => {
    const lab = { id: 'lab-user', role: 'lab' };
    const own = build({ lab_bookings: [{ id: 'lb1', patient_id: 'p1', lab_id: 'prof-1' }] });
    await own.svc.create(lab, { ...body, lab_booking_id: 'lb1' });
    expect(own.seen.created.lab_booking_id).toBe('lb1');
    const other = build({ lab_bookings: [{ id: 'lb2', patient_id: 'p1', lab_id: 'other-lab' }] });
    await expect(other.svc.create(lab, { ...body, lab_booking_id: 'lb2' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a cancelled lab booking alone does NOT establish a relationship via the fallback (LOW fix)', async () => {
    const lab = { id: 'lab-user', role: 'lab' };
    const { svc, seen } = build({ lab_bookings: [{ id: 'lb3', patient_id: 'p1', lab_id: 'prof-1', state: 'CANCELLED' }] });
    await expect(svc.create(lab, { ...body })).rejects.toBeInstanceOf(ForbiddenException);
    expect(seen.created).toBeNull();
  });

  it('a cancelled radiology booking alone does NOT establish a relationship via the fallback (LOW fix)', async () => {
    const rad = { id: 'rad-user', role: 'radiology' };
    const { svc, seen } = build({ radiology_bookings: [{ id: 'rb1', patient_id: 'p1', radiology_id: 'prof-1', state: 'CANCELLED' }] });
    await expect(svc.create(rad, { ...body })).rejects.toBeInstanceOf(ForbiddenException);
    expect(seen.created).toBeNull();
  });

  it('a live (non-cancelled) lab booking still establishes a relationship via the fallback', async () => {
    const lab = { id: 'lab-user', role: 'lab' };
    const { svc, seen } = build({ lab_bookings: [{ id: 'lb4', patient_id: 'p1', lab_id: 'prof-1', state: 'REPORTED' }] });
    await svc.create(lab, { ...body });
    expect(seen.created.patient_id).toBe('p1');
  });

  it('admin is exempt (platform-issued reports)', async () => {
    const { svc, seen } = build({ appointments: [] });
    await svc.create({ id: 'root', role: 'admin' }, { ...body });
    expect(seen.created.patient_id).toBe('p1');
  });
});
