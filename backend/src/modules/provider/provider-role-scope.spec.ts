import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from '../../common/auth.guard';
import { ProviderCapabilitiesController, ProviderRequestsController } from './provider.controllers';
import { ProviderFacilityController } from './provider-facility.controller';
import { ServiceCapabilityService } from './services/service-capability.service';
import { RadiologyController } from '../radiology/radiology.controller';
import { LabsController } from '../labs/labs.controller';
import { ReturnsController } from '../returns/returns.controller';
import { LiveKitController } from '../livekit/livekit.controller';
import { ProviderOpsController } from '../provider-ops/provider-ops.module';

/**
 * Owner rule 2026-12-11: each provider role sees and does ONLY its own functions —
 * doctor: consults/Rx/lab+radiology orders for patients; lab: lab orders+reports;
 * radiology: imaging orders+reports; pharmacy: Rx dispensing; nursing: home visits;
 * hospital/clinic: its own facility scope (incl. its departments).
 * Runs the real JwtAuthGuard against the real @Roles metadata of each handler, with a
 * provider-scope token per provider_type, exactly as provider login mints it.
 */
describe('provider role scope: no role reaches another role\'s functions', () => {
  const OLD_SECRET = process.env.JWT_SECRET;
  beforeAll(() => { process.env.JWT_SECRET = 'unit-test-secret-min-32-chars-0123456789abcdef'; });
  afterAll(() => {
    if (OLD_SECRET === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = OLD_SECRET;
  });

  function guardFor(payload: Record<string, unknown>) {
    const jwt: any = { verifyAsync: jest.fn().mockResolvedValue(payload) };
    const conn: any = {
      collection: jest.fn(() => ({
        findOne: jest.fn().mockResolvedValue({ status: 'approved', token_version: 0, active: true }),
        insertOne: jest.fn(),
      })),
    };
    return new JwtAuthGuard(jwt, new Reflector(), conn, { validate: jest.fn() } as any);
  }

  function ctx(cls: any, handler: string, path: string): any {
    const req = { headers: { authorization: 'Bearer unit' }, params: {}, query: {}, body: {}, path, socket: { remoteAddress: '127.0.0.1' } };
    return { switchToHttp: () => ({ getRequest: () => req }), getHandler: () => cls.prototype[handler], getClass: () => cls };
  }

  const as = (provider_type: string) => ({ id: `${provider_type}-1`, role: 'provider', provider_type, scope: 'provider', tv: 0 });
  const doctor = as('doctor');
  const lab = as('laboratory');
  const radiology = as('radiology');
  const pharmacy = as('pharmacy');
  const nursing = as('nursing');
  const homeCare = as('home_care');
  const hospital = as('hospital');
  const clinic = as('clinic');
  const ALL = [doctor, lab, radiology, pharmacy, nursing, homeCare];

  async function expectScope(cls: any, handler: string, path: string, allowed: any[], denied: any[]) {
    for (const u of allowed) {
      await expect(guardFor(u).canActivate(ctx(cls, handler, path))).resolves.toBe(true);
    }
    for (const u of denied) {
      await expect(guardFor(u).canActivate(ctx(cls, handler, path))).rejects.toBeInstanceOf(ForbiddenException);
    }
  }
  const others = (allowed: any[]) => ALL.filter((u) => !allowed.includes(u));

  it('capability catalogues: each role manages only its own (hospital/clinic run their departments)', async () => {
    await expectScope(ProviderCapabilitiesController, 'upsertPharma', '/api/v1/provider/capabilities/pharmacy', [pharmacy, hospital, clinic], others([pharmacy]));
    await expectScope(ProviderCapabilitiesController, 'listPharma', '/api/v1/provider/capabilities/pharmacy', [pharmacy, hospital], others([pharmacy]));
    await expectScope(ProviderCapabilitiesController, 'upsertLab', '/api/v1/provider/capabilities/lab', [lab, hospital], others([lab]));
    await expectScope(ProviderCapabilitiesController, 'upsertRad', '/api/v1/provider/capabilities/radiology', [radiology, hospital], others([radiology]));
    await expectScope(ProviderCapabilitiesController, 'upsertDoc', '/api/v1/provider/capabilities/doctor-sessions', [doctor, hospital], others([doctor]));
    await expectScope(ProviderCapabilitiesController, 'upsertHc', '/api/v1/provider/capabilities/home-care', [nursing, homeCare, hospital], others([nursing, homeCare]));
    await expectScope(ProviderCapabilitiesController, 'delLab', '/api/v1/provider/capabilities/lab/x', [lab, hospital], others([lab]));
  });

  it('ending a consultation / sick leave / medical report are doctor functions', async () => {
    for (const h of ['endConsultation', 'issueSickLeave', 'issueMedicalReport']) {
      await expectScope(ProviderRequestsController, h, '/api/v1/provider/requests/r1/end', [doctor, hospital, clinic], others([doctor]));
    }
    // ...while acting on its OWN request stays open to every provider role.
    await expectScope(ProviderRequestsController, 'accept', '/api/v1/provider/requests/r1/accept', ALL, []);
  });

  it('facility management is the facility scope only (staff of another role get 403)', async () => {
    for (const h of ['auditLogs', 'calendar', 'activePatients', 'subaccounts', 'shifts']) {
      await expectScope(ProviderFacilityController, h, '/api/v1/provider/facility/audit-logs', [hospital, clinic], ALL);
    }
  });

  it('lab and radiology inboxes belong to their own role only', async () => {
    await expectScope(LabsController, 'providerInbox', '/api/v1/labs/provider/inbox', [lab, hospital], others([lab]));
    await expectScope(RadiologyController, 'providerInbox', '/api/v1/radiology/provider/inbox', [radiology, hospital], others([radiology]));
  });

  it('pharmacy returns are the pharmacy scope only', async () => {
    await expectScope(ReturnsController, 'providerList', '/api/v1/pharmacy/returns/provider/list', [pharmacy], others([pharmacy]));
    await expectScope(ReturnsController, 'providerDetail', '/api/v1/pharmacy/returns/provider/r1', [pharmacy], others([pharmacy]));
    await expectScope(ReturnsController, 'providerRespond', '/api/v1/pharmacy/returns/provider/r1/respond', [pharmacy], others([pharmacy]));
  });

  it('consultation waiting room and no-show are doctor functions', async () => {
    await expectScope(LiveKitController, 'getWaitingRoom', '/api/v1/calls/provider/waiting-room', [doctor, hospital], others([doctor]));
    await expectScope(LiveKitController, 'markNoShow', '/api/v1/calls/provider/no-show', [doctor, hospital], others([doctor]));
  });

  it('doctor ops lists (leave/templates/diagnoses/blacklist/CRM) are doctor scope only', async () => {
    for (const h of ['leaves', 'templates', 'diagnoses', 'blacklist', 'getCrm']) {
      await expectScope(ProviderOpsController, h, '/api/v1/provider/ops/doctor/leave', [doctor], others([doctor]));
    }
  });

  it('the capability service itself refuses another role\'s catalogue (not only the route)', async () => {
    const repo: any = { find: jest.fn(() => ({ sort: () => ({ lean: async () => [] }) })), findOne: jest.fn(() => ({ lean: async () => null })) };
    const svc = new ServiceCapabilityService(repo, repo, repo, repo, repo, repo, { requestChange: jest.fn() } as any);
    await expect(svc.listPharmacy(doctor)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.upsertLab(pharmacy, { code: 'CBC', name_ar: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.listDoctorSessions(lab)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.listHomeCare(radiology)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.listPharmacy(pharmacy)).resolves.toEqual([]);
    await expect(svc.listLab(lab)).resolves.toEqual([]);
    await expect(svc.listRadiology(hospital)).resolves.toEqual([]);
    await expect(svc.listDoctorSessions(clinic)).resolves.toEqual([]);
  });
});
