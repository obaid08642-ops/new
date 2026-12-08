import fs from 'node:fs';
import path from 'node:path';
import { UnauthorizedException } from '@nestjs/common';
import { LoyaltyController } from './loyalty.controller';

// The patient handlers used `req.user?.id ?? 'guest'`: every caller whose
// token carried no id silently shared ONE loyalty account ('guest') — points,
// transactions and claims pooled across strangers. The module now follows the
// maternity/mental-health pattern: no id → 401, never a shared bucket.
describe('LoyaltyController identity handling', () => {
  function makeController() {
    const service: any = {
      getAccount: jest.fn().mockResolvedValue({}),
      getTransactions: jest.fn().mockResolvedValue({}),
      getActiveChallenges: jest.fn().mockResolvedValue([]),
      joinChallenge: jest.fn().mockResolvedValue({}),
      claimReward: jest.fn().mockResolvedValue({}),
      getClaimedRewards: jest.fn().mockResolvedValue([]),
    };
    return { controller: new LoyaltyController(service), service };
  }

  const idLessRequests: Array<[string, any]> = [
    ['no user at all', {}],
    ['user without id', { user: {} }],
    ['blank id', { user: { id: '  ' } }],
    ['non-string id', { user: { id: 42 } }],
  ];

  it.each(idLessRequests)('account/transactions/challenges/claims reject a request with %s', (_label, req) => {
    const { controller, service } = makeController();
    expect(() => controller.getAccount(req)).toThrow(UnauthorizedException);
    expect(() => controller.getTransactions(req, '1')).toThrow(UnauthorizedException);
    expect(() => controller.getChallenges(req)).toThrow(UnauthorizedException);
    expect(() => controller.joinChallenge(req, 'ch-1')).toThrow(UnauthorizedException);
    expect(() => controller.claimReward(req, 'rw-1')).toThrow(UnauthorizedException);
    expect(() => controller.getClaimedRewards(req)).toThrow(UnauthorizedException);
    expect(service.getAccount).not.toHaveBeenCalled();
    expect(service.getTransactions).not.toHaveBeenCalled();
    expect(service.getActiveChallenges).not.toHaveBeenCalled();
    expect(service.joinChallenge).not.toHaveBeenCalled();
    expect(service.claimReward).not.toHaveBeenCalled();
    expect(service.getClaimedRewards).not.toHaveBeenCalled();
  });

  it('an identified caller reaches the service under their own id — never the shared guest bucket', async () => {
    const { controller, service } = makeController();
    const req = { user: { id: 'patient-7' } };
    await controller.getAccount(req);
    await controller.getTransactions(req, '2');
    await controller.getChallenges(req);
    await controller.joinChallenge(req, 'ch-1');
    await controller.claimReward(req, 'rw-1');
    await controller.getClaimedRewards(req);
    expect(service.getAccount).toHaveBeenCalledWith('patient-7');
    expect(service.getTransactions).toHaveBeenCalledWith('patient-7', 2);
    expect(service.getActiveChallenges).toHaveBeenCalledWith('patient-7');
    expect(service.joinChallenge).toHaveBeenCalledWith('patient-7', 'ch-1');
    expect(service.claimReward).toHaveBeenCalledWith('patient-7', 'rw-1');
    expect(service.getClaimedRewards).toHaveBeenCalledWith('patient-7');
  });

  it('no guest fallback remains in the controller source', () => {
    const source = fs.readFileSync(path.resolve(__dirname, 'loyalty.controller.ts'), 'utf8');
    expect(source).not.toContain("?? 'guest'");
    expect(source).not.toContain('?? "guest"');
  });
});
