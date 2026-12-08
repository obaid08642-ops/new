import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ProviderJobsService } from './provider-jobs.module';

// B5-M4: POST /provider/jobs/:type/:id/insurance let the owning provider stamp
// insurance_details.approvalStatus='APPROVED' with approvedBy=self — a coverage decision
// with no decision reference, bypassing the governed decision paths. The route now records
// the provider's submission only; decisions are refused and never stamped here.
function setup(entity: any) {
  const appts: any = {
    findOne: jest.fn(async (q: any) => {
      if (!entity || entity.id !== q.id) return null;
      const wanted = q.$or?.[0]?.doctor_user_id;
      return entity.doctor_user_id === wanted ? entity : null;
    }),
  };
  const svc = new ProviderJobsService(
    {} as never, {} as never, {} as never, {} as never, appts, {} as never, {} as never, {} as never, {} as never,
  );
  return svc;
}

function job() {
  return {
    id: 'a1', patient_id: 'p-1', doctor_user_id: 'dr-1', status: 'CONFIRMED',
    insurance_details: { policy_number: 'POL-1' },
    save: jest.fn(async function (this: any) { return this; }),
    markModified: jest.fn(),
    toObject: function (this: any) { return { ...this, save: undefined, markModified: undefined, toObject: undefined }; },
  };
}

const doctor = { id: 'dr-1', role: 'doctor' };

describe('jobs insurance submission (B5-M4)', () => {
  it('an APPROVED self-stamp is refused and nothing is saved', async () => {
    const entity = job();
    const svc = setup(entity);
    await expect(svc.updateInsurance(doctor, 'consultation', 'a1', { approvalStatus: 'APPROVED', approval_code: 'X1' }))
      .rejects.toThrow(BadRequestException);
    expect(entity.save).not.toHaveBeenCalled();
    expect(entity.insurance_details).toEqual({ policy_number: 'POL-1' });
  });

  it('PARTIAL and REJECTED decisions are refused the same way', async () => {
    for (const approvalStatus of ['PARTIAL', 'REJECTED', 'approved']) {
      const entity = job();
      const svc = setup(entity);
      await expect(svc.updateInsurance(doctor, 'consultation', 'a1', { approvalStatus })).rejects.toThrow('insurance_decision_requires_coverage_decision');
      expect(entity.save).not.toHaveBeenCalled();
    }
  });

  it('a PENDING submission is recorded — with submitter stamps and NO approval stamps, even if the caller smuggles them in', async () => {
    const entity = job();
    const svc = setup(entity);
    const out: any = await svc.updateInsurance(doctor, 'consultation', 'a1', {
      approvalStatus: 'PENDING', copay: 50, approvedBy: 'dr-1', approvalDate: new Date(),
    });
    expect(entity.save).toHaveBeenCalled();
    expect(out.insurance_details.approvalStatus).toBe('PENDING');
    expect(out.insurance_details.submittedBy).toBe('dr-1');
    expect(out.insurance_details.submittedAt).toBeInstanceOf(Date);
    expect(out.insurance_details).not.toHaveProperty('approvedBy');
    expect(out.insurance_details).not.toHaveProperty('approvalDate');
    expect(out.insurance_details.policy_number).toBe('POL-1'); // prior details preserved
  });

  it('SUBMITTED is a submission state and is recorded', async () => {
    const entity = job();
    const svc = setup(entity);
    const out: any = await svc.updateInsurance(doctor, 'consultation', 'a1', { approvalStatus: 'SUBMITTED' });
    expect(out.insurance_details.approvalStatus).toBe('SUBMITTED');
  });

  it("another provider's job is not found (ownership via findEntity is unchanged)", async () => {
    const entity = job();
    const svc = setup(entity);
    await expect(svc.updateInsurance({ id: 'dr-2', role: 'doctor' }, 'consultation', 'a1', { approvalStatus: 'PENDING' }))
      .rejects.toThrow(NotFoundException);
  });
});
