import { normalizeProviderType, ProviderType, REQUIRED_DOCS_BY_PROVIDER_TYPE } from './provider.enums';
import { ProviderProfileService } from './services/provider-profile.service';

/**
 * X-2/U-32c: pre-enum legacy accounts can carry provider_type 'lab'. The REQUIRED_DOCS
 * readers must resolve the laboratory doc set for them instead of crashing on
 * `undefined.filter`. Current creation paths validate the enum, so this is read-time
 * defence for legacy rows only.
 */
describe('normalizeProviderType (U-32c)', () => {
  it('passes canonical values through', () => {
    expect(normalizeProviderType('laboratory')).toBe(ProviderType.LABORATORY);
    expect(normalizeProviderType('doctor')).toBe(ProviderType.DOCTOR);
  });

  it("maps the legacy 'lab' spelling to laboratory", () => {
    expect(normalizeProviderType('lab')).toBe(ProviderType.LABORATORY);
  });

  it('returns undefined for unknown or non-string values', () => {
    expect(normalizeProviderType('xray')).toBeUndefined();
    expect(normalizeProviderType(undefined)).toBeUndefined();
    expect(normalizeProviderType(null)).toBeUndefined();
    expect(normalizeProviderType(42)).toBeUndefined();
  });
});

describe('ProviderProfileService.listDocuments with a legacy lab account (U-32c)', () => {
  it('returns the laboratory required set instead of throwing', async () => {
    const docsModel: any = { find: jest.fn().mockReturnValue({ sort: jest.fn().mockResolvedValue([]) }) };
    const accountsModel: any = { findOne: jest.fn().mockResolvedValue({ id: 'acc-lab', provider_type: 'lab' }) };
    const svc = new ProviderProfileService(
      accountsModel, {} as any, docsModel, {} as any, {} as any, {} as any, {} as any, {} as any,
    );
    const res: any = await svc.listDocuments({ id: 'acc-lab' });
    expect(res.required).toEqual(REQUIRED_DOCS_BY_PROVIDER_TYPE[ProviderType.LABORATORY]);
    expect(res.missing).toEqual(REQUIRED_DOCS_BY_PROVIDER_TYPE[ProviderType.LABORATORY]);
    expect(res.documents).toEqual([]);
  });
});
