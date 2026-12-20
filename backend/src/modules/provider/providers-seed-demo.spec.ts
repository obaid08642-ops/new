import 'reflect-metadata';
import { ProvidersService } from './providers.service';
import { ProvidersSeedController } from './providers.controller';
import { PERMISSIONS_KEY, Permission } from '../../common/permissions';
import { STEP_UP_KEY } from '../../common/step-up.guard';

/**
 * S4-6: POST /providers/admin/seed-demo fabricates ACTIVE, licence-verified providers.
 * Two guarantees are pinned here:
 *  1. The handler carries the platform's admin standard for a state-fabricating route —
 *     @RequirePermissions(settings.edit) AND @StepUp() — on top of the F17
 *     test-mode-only controller registration.
 *  2. seedDemoProviders returns its inserted/skipped lists (it previously answered
 *     `undefined`, so a caller could not tell what had been created).
 */
describe('seed-demo hardening (S4-6)', () => {
  it('handler requires settings.edit permission and step-up', () => {
    const handler = ProvidersSeedController.prototype.seedDemo;
    expect(Reflect.getMetadata(STEP_UP_KEY, handler)).toBe(true);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([Permission.SETTINGS_EDIT]);
  });

  function serviceWith(providerModel: any) {
    return new ProvidersService(
      null as any, providerModel, null as any, null as any, null as any, null as any, null as any,
    );
  }

  it('returns inserted rows when nothing exists yet', async () => {
    const created: any[] = [];
    const svc = serviceWith({
      findOne: async () => null,
      create: async (doc: any) => { created.push(doc); return { id: `id-${created.length}`, ...doc }; },
    });
    const res: any = await svc.seedDemoProviders();
    expect(res).toBeDefined();
    expect(res.inserted.length).toBe(16); // 5 lab + 5 radiology + 3 home_care + 3 hospital
    expect(res.skipped).toEqual([]);
    expect(created.every((d) => d.license_verified === true)).toBe(true);
  });

  it('returns skipped rows and inserts nothing when all already exist', async () => {
    let creates = 0;
    const svc = serviceWith({
      findOne: async () => ({ id: 'existing' }),
      create: async () => { creates++; return { id: 'x' }; },
    });
    const res: any = await svc.seedDemoProviders();
    expect(res.inserted).toEqual([]);
    expect(res.skipped.length).toBe(16);
    expect(creates).toBe(0);
  });
});
