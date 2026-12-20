import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection } from 'mongoose';
import { ProviderOrderingService } from './provider-ordering.service';

// Starting the in-memory MongoDB can take longer than the 5 s default hook timeout on a busy machine.
jest.setTimeout(120_000);

// A-2 (second root cause): the onboarding wizard stores the licence under license_number /
// moh_/scfhs_/sfda_license_number and the photo under profile_photo, while the credential-delta
// flow lands them in medical_license_number / profile_image_id. The completeness reader counts
// either side, so a fully-registered provider is not stuck at photo_licence = 0.
describe('provider ordering completeness: photo_licence counts the registration fields too', () => {
  let server: MongoMemoryServer;
  let conn: Connection;
  let svc: ProviderOrderingService;

  beforeAll(async () => {
    server = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(server.getUri(), { dbName: 'ordering_completeness' }).asPromise();
    svc = new ProviderOrderingService(conn);
    await conn.collection('provider_profiles').insertMany([
      { id: 'wizard', license_number: 'LIC-100', profile_photo: 'photo-1' },
      { id: 'wizard-scfhs', scfhs_license_number: 'SCFHS-9' },
      { id: 'delta', medical_license_number: 'LIC-200', profile_image_id: 'img-2' },
      { id: 'bare' },
    ]);
  });
  afterAll(async () => {
    await conn?.close();
    await server?.stop();
  });

  it('a wizard-shaped profile (license_number + profile_photo only) scores photo_licence = 1', async () => {
    const out = await svc.completeness({ id: 'wizard', role: 'lab', provider_type: 'lab' } as any);
    expect(out.parts.photo_licence).toBe(1);
    expect(out.missing.find((m) => m.part === 'photo_licence')).toBeUndefined();
  });

  it('a registration licence variant alone (scfhs_license_number) scores the licence half', async () => {
    const out = await svc.completeness({ id: 'wizard-scfhs', role: 'lab', provider_type: 'lab' } as any);
    expect(out.parts.photo_licence).toBe(0.5);
  });

  it('the credential-delta fields still score photo_licence = 1', async () => {
    const out = await svc.completeness({ id: 'delta', role: 'lab', provider_type: 'lab' } as any);
    expect(out.parts.photo_licence).toBe(1);
  });

  it('a profile with neither side scores photo_licence = 0', async () => {
    const out = await svc.completeness({ id: 'bare', role: 'lab', provider_type: 'lab' } as any);
    expect(out.parts.photo_licence).toBe(0);
    expect(out.missing.find((m) => m.part === 'photo_licence')?.count).toBe(1);
  });
});
