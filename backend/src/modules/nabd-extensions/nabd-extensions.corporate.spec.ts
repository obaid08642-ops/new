import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { NabdExtensionsService } from './nabd-extensions.service';
import { EnrollCorporateDto } from './nabd-extensions.dto';

// B5-H4: POST /corporate/enroll spent any company's credit for any signed-in caller — the
// caller was never passed, the employee never verified, negative amounts REDUCED usedCredit,
// and the balance moved by read-modify-write. The fake repository below implements the atomic
// conditional update honestly: the cap predicate in the filter decides, then $inc applies.
function svc(corp: any) {
  const state = { corp: corp ? { ...corp } : null, updateCalls: [] as any[] };
  const s = Object.create(NabdExtensionsService.prototype) as any;
  s.corporateModel = {
    findOne: async () => state.corp,
    findOneAndUpdate: async (filter: any, update: any) => {
      state.updateCalls.push([filter, update]);
      if (!state.corp) return null;
      const amount = filter.$expr.$lte[0].$add[1];
      if (state.corp.usedCredit + amount > state.corp.individualCreditLimit) return null;
      state.corp.usedCredit += update.$inc.usedCredit;
      return state.corp;
    },
  };
  return { s: s as NabdExtensionsService, state };
}

const corp = { companyName: 'Acme', usedCredit: 100, individualCreditLimit: 1000 };

describe('verifyCorporateCredit (B5-H4)', () => {
  it('the employee themself draws within the limit, in one atomic update', async () => {
    const { s, state } = svc(corp);
    await expect(s.verifyCorporateCredit('emp-1', 'Acme', 'emp-1', 200)).resolves.toEqual({ approved: true, limitRemaining: 700 });
    expect(state.corp.usedCredit).toBe(300);
    expect(state.updateCalls).toHaveLength(1);
    expect(state.updateCalls[0][1]).toEqual({ $inc: { usedCredit: 200 } }); // no read-modify-write save
  });

  it('nobody can draw as another employee', async () => {
    const { s, state } = svc(corp);
    await expect(s.verifyCorporateCredit('emp-1', 'Acme', 'emp-2', 200)).rejects.toThrow(ForbiddenException);
    await expect(s.verifyCorporateCredit('', 'Acme', 'emp-2', 200)).rejects.toThrow(ForbiddenException);
    expect(state.updateCalls).toHaveLength(0);
    expect(state.corp.usedCredit).toBe(100);
  });

  it('non-positive amounts are refused (a negative draw used to refund the company)', async () => {
    const { s, state } = svc(corp);
    await expect(s.verifyCorporateCredit('emp-1', 'Acme', 'emp-1', -500)).rejects.toThrow(BadRequestException);
    await expect(s.verifyCorporateCredit('emp-1', 'Acme', 'emp-1', 0)).rejects.toThrow(BadRequestException);
    expect(state.updateCalls).toHaveLength(0);
    expect(state.corp.usedCredit).toBe(100);
  });

  it('a draw past the limit is refused with the true remaining figure', async () => {
    const { s, state } = svc(corp);
    await expect(s.verifyCorporateCredit('emp-1', 'Acme', 'emp-1', 950)).resolves.toEqual({ approved: false, limitRemaining: 900 });
    expect(state.corp.usedCredit).toBe(100);
  });

  it('two draws that only together exceed the limit: the second is refused (no race window)', async () => {
    const { s, state } = svc(corp);
    await expect(s.verifyCorporateCredit('emp-1', 'Acme', 'emp-1', 600)).resolves.toMatchObject({ approved: true });
    await expect(s.verifyCorporateCredit('emp-1', 'Acme', 'emp-1', 400)).resolves.toEqual({ approved: false, limitRemaining: 300 });
    expect(state.corp.usedCredit).toBe(700);
  });

  it('an unknown company is a 404', async () => {
    const { s } = svc(null);
    await expect(s.verifyCorporateCredit('emp-1', 'Nope', 'emp-1', 100)).rejects.toThrow(NotFoundException);
  });

  it('the DTO refuses non-positive amounts at the boundary too', async () => {
    const bad = plainToInstance(EnrollCorporateDto, { companyName: 'Acme', employeeId: 'emp-1', requestedAmount: -5 });
    expect((await validate(bad)).length).toBeGreaterThan(0);
    const good = plainToInstance(EnrollCorporateDto, { companyName: 'Acme', employeeId: 'emp-1', requestedAmount: 100 });
    expect(await validate(good)).toHaveLength(0);
  });
});
