import { ForbiddenException } from '@nestjs/common';
import { LabsService } from './labs.service';

/**
 * S4-4 (audit4 SECURITY / audit5 BACKEND-1 CATALOGUE F1): assignTechnician, uploadReport
 * and reassign used a permissive inline predicate — `b.provider_account_id && b.provider_account_id !== user.id` —
 * so a booking whose provider_account_id was unset passed for ANY lab/hospital caller.
 * They now go through assertBookingOwner like every other booking write in the file:
 * unset or foreign owner fails closed.
 */
function svcFor(booking: any) {
  const svc: any = Object.create(LabsService.prototype);
  svc.bkgModel = { findOne: jest.fn(async () => booking) };
  svc.storage = { providerReportObject: jest.fn(async () => ({ id: 'so-1', mime: 'application/pdf' })) };
  svc.events = { emit: jest.fn() };
  svc.listTechnicians = jest.fn(async () => []);
  return svc as LabsService & any;
}

const labCaller = { id: 'lab-1', role: 'lab' };
const otherLab = { id: 'lab-2', role: 'lab' };

describe('S4-4: labs booking writes fail closed on unassigned/foreign bookings', () => {
  it('assignTechnician refuses a booking with no provider_account_id', async () => {
    const svc = svcFor({ id: 'b1', state: 'CONFIRMED', save: jest.fn() });
    await expect(svc.assignTechnician('b1', labCaller, { technician_id: 'lab-1' }))
      .rejects.toThrow(new ForbiddenException('lab_booking_not_owned'));
  });

  it('assignTechnician refuses another lab’s booking', async () => {
    const svc = svcFor({ id: 'b1', provider_account_id: 'lab-2', state: 'CONFIRMED', save: jest.fn() });
    await expect(svc.assignTechnician('b1', labCaller, { technician_id: 'lab-1' }))
      .rejects.toThrow(new ForbiddenException('lab_booking_not_owned'));
  });

  it('uploadReport refuses a booking with no provider_account_id before touching storage', async () => {
    const svc = svcFor({ id: 'b1', state: 'RESULT_UPLOADED', reports: [], save: jest.fn() });
    await expect(svc.uploadReport('b1', labCaller, { report_storage_object_id: 'so-1' }))
      .rejects.toThrow(new ForbiddenException('lab_booking_not_owned'));
    expect(svc.storage.providerReportObject).not.toHaveBeenCalled();
  });

  it('uploadReport refuses another lab’s booking', async () => {
    const svc = svcFor({ id: 'b1', provider_account_id: 'lab-2', state: 'RESULT_UPLOADED', reports: [], save: jest.fn() });
    await expect(svc.uploadReport('b1', labCaller, { report_storage_object_id: 'so-1' }))
      .rejects.toThrow(new ForbiddenException('lab_booking_not_owned'));
  });

  it('reassign refuses a booking with no provider_account_id', async () => {
    const svc = svcFor({ id: 'b1', state: 'CONFIRMED', state_history: [], save: jest.fn() });
    await expect(svc.reassign('b1', labCaller))
      .rejects.toThrow(new ForbiddenException('lab_booking_not_owned'));
  });

  it('the owning lab can still reassign its own booking', async () => {
    const booking: any = { id: 'b1', provider_account_id: 'lab-1', state: 'CONFIRMED', technician_id: 'tech-1', state_history: [], save: jest.fn(async () => booking), toObject: () => ({ ...booking }) };
    const svc = svcFor(booking);
    const out: any = await svc.reassign('b1', labCaller);
    expect(out.state).toBe('CONFIRMED');
    expect(booking.technician_id).toBeUndefined();
    expect(otherLab.id).toBe('lab-2');
  });

  it('an admin caller is unaffected by the ownership assertion', async () => {
    const booking: any = { id: 'b1', state: 'CONFIRMED', state_history: [], save: jest.fn(async () => booking), toObject: () => ({ ...booking }) };
    const svc = svcFor(booking);
    await expect(svc.reassign('b1', { id: 'admin-1', role: 'admin' })).resolves.toBeTruthy();
  });
});
