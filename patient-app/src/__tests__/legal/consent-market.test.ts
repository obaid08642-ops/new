import { currentConsents, registerPatient, type AuthApi } from '../../auth/patientAuth';
import { applyRemoteConfig } from '../../core/config';

/**
 * A-48 (patient-app sign-up half): the legal screens refuse another market's
 * text (#3066); sign-up consent versions must follow the same stamp. With an
 * explicit Egypt choice, Saudi-stamped (or unstamped) terms/privacy rows are
 * never recorded as consent — registration fails honestly instead. No choice
 * and own-market rows keep today's behaviour byte-for-byte.
 */

const rows = (market: string | undefined) => [
  { key: 'patient_terms', version: '3', ...(market ? { market_id: market } : {}) },
  { key: 'privacy_policy', version: '2', ...(market ? { market_id: market } : {}) },
];
const apiReturning = (data: unknown): AuthApi => jest.fn(async () => data) as unknown as AuthApi;

afterEach(() => {
  applyRemoteConfig({ marketChoice: null });
  jest.clearAllMocks();
});

describe('currentConsents market stamp (A-48)', () => {
  it('no explicit choice: stamped rows stand, as before', async () => {
    await expect(currentConsents(apiReturning(rows('SA')))).resolves.toEqual([
      { policy_id: 'patient_terms', version: '3' },
      { policy_id: 'privacy_policy', version: '2' },
    ]);
  });

  it('explicit choice: own-market rows are consented at their versions', async () => {
    applyRemoteConfig({ marketChoice: 'EG' });
    await expect(currentConsents(apiReturning(rows('EG')))).resolves.toEqual([
      { policy_id: 'patient_terms', version: '3' },
      { policy_id: 'privacy_policy', version: '2' },
    ]);
  });

  it('explicit Egypt choice never consents to Saudi-stamped versions', async () => {
    applyRemoteConfig({ marketChoice: 'EG' });
    await expect(currentConsents(apiReturning(rows('SA')))).resolves.toBeNull();
  });

  it('explicit choice refuses unstamped rows and a mixed-market pair', async () => {
    applyRemoteConfig({ marketChoice: 'EG' });
    await expect(currentConsents(apiReturning(rows(undefined)))).resolves.toBeNull();
    const mixed = [
      { key: 'patient_terms', version: '3', market_id: 'EG' },
      { key: 'privacy_policy', version: '2', market_id: 'SA' },
    ];
    await expect(currentConsents(apiReturning(mixed))).resolves.toBeNull();
  });

  it('registration with a wrong-market answer fails before any register call', async () => {
    applyRemoteConfig({ marketChoice: 'EG' });
    const api = apiReturning(rows('SA'));
    await expect(registerPatient(api, { name: 'Test', identifier: 'test@example.com', password: 'secret', locale: 'en' }))
      .rejects.toThrow('registration_policy_configuration_missing');
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith('/legal/policies', { skipAuth: true });
  });

  it('no policy configured keeps the v1 fallback', async () => {
    await expect(currentConsents(apiReturning([]))).resolves.toEqual([
      { policy_id: 'patient_terms', version: 'v1' },
      { policy_id: 'privacy_policy', version: 'v1' },
    ]);
  });
});
