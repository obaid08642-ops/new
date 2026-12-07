import { ProviderOnboardingService } from './provider-onboarding.module';

/**
 * A2-3/U-32: submit() turns the profile's TYPED registration uploads into provider_documents
 * KYC rows. Only explicitly typed entries become rows (positional mapping of the untyped
 * license_documents array is unsound); rows are never fabricated for unknown doc types or
 * storage objects the user does not own; resubmission is idempotent.
 */
describe('createKycDocumentRows (U-32)', () => {
  function setup(opts: { storage?: Record<string, any>; existing?: any[] } = {}) {
    const inserted: any[] = [];
    const updated: any[] = [];
    const docsCol = {
      find: jest.fn(() => ({
        sort: jest.fn(() => ({ limit: jest.fn(() => ({ toArray: async () => opts.existing ?? [] })) })),
      })),
      insertOne: jest.fn(async (doc: any) => { inserted.push(doc); return { insertedId: 'x' }; }),
      updateOne: jest.fn(async (filter: any, update: any) => { updated.push({ filter, update }); return { modifiedCount: 1 }; }),
    };
    const storageCol = {
      findOne: jest.fn(async (q: any) => (opts.storage ?? {})[q.id] ?? null),
    };
    const providerModel: any = {
      db: { collection: (name: string) => (name === 'provider_documents' ? docsCol : storageCol) },
    };
    const service = new ProviderOnboardingService(
      {} as any, providerModel, { emit: jest.fn() } as any, {} as any, { recordAtSubmission: async () => undefined } as any,
    );
    return { service, inserted, updated, docsCol };
  }

  const user = { id: 'user-1' };

  it('creates a pending KYC row per typed entry whose storage object the user owns', async () => {
    const { service, inserted } = setup({
      storage: {
        'store-1': { id: 'store-1', owner_id: 'user-1' },
        'store-2': { id: 'store-2', owner_id: 'user-1' },
      },
    });
    const profile = {
      license_documents_typed: [
        { doc_type: 'national_id', storage_id: 'store-1' },
        { doc_type: 'medical_license', storage_id: 'store-2' },
      ],
    };
    await (service as any).createKycDocumentRows(user, profile);
    expect(inserted).toHaveLength(2);
    expect(inserted.map((d) => d.doc_type).sort()).toEqual(['medical_license', 'national_id']);
    for (const d of inserted) {
      expect(d.account_id).toBe('user-1');
      expect(d.review_status).toBe('pending');
      expect(typeof d.id).toBe('string');
    }
  });

  it('skips unknown doc types, missing storage objects and objects owned by someone else', async () => {
    const { service, inserted } = setup({
      storage: {
        'store-x': { id: 'store-x', owner_id: 'user-1' },
        'store-y': { id: 'store-y', owner_id: 'someone-else' },
      },
    });
    const profile = {
      license_documents_typed: [
        { doc_type: 'not_a_real_type', storage_id: 'store-x' },
        { doc_type: 'national_id', storage_id: 'store-missing' },
        { doc_type: 'medical_license', storage_id: 'store-y' },
      ],
    };
    await (service as any).createKycDocumentRows(user, profile);
    expect(inserted).toHaveLength(0);
  });

  it('is idempotent: a live row for the same doc type is kept, not duplicated', async () => {
    const { service, inserted, updated } = setup({
      storage: { 'store-1': { id: 'store-1', owner_id: 'user-1' } },
      existing: [{ id: 'row-1', account_id: 'user-1', doc_type: 'national_id', storage_object_id: 'store-1', review_status: 'approved' }],
    });
    await (service as any).createKycDocumentRows(user, { license_documents_typed: [{ doc_type: 'national_id', storage_id: 'store-1' }] });
    expect(inserted).toHaveLength(0);
    expect(updated).toHaveLength(0);
  });

  it('re-points a pending row when resubmission carries a newer upload of the same type', async () => {
    const { service, inserted, updated } = setup({
      storage: { 'store-2': { id: 'store-2', owner_id: 'user-1' } },
      existing: [{ id: 'row-1', account_id: 'user-1', doc_type: 'national_id', storage_object_id: 'store-1', review_status: 'pending' }],
    });
    await (service as any).createKycDocumentRows(user, { license_documents_typed: [{ doc_type: 'national_id', storage_id: 'store-2' }] });
    expect(inserted).toHaveLength(0);
    expect(updated).toHaveLength(1);
    expect(updated[0].update.$set.storage_object_id).toBe('store-2');
  });

  it('a legacy profile without the typed array is a no-op', async () => {
    const { service, inserted, docsCol } = setup();
    await (service as any).createKycDocumentRows(user, { license_documents: ['store-1'] });
    expect(inserted).toHaveLength(0);
    expect(docsCol.find).not.toHaveBeenCalled();
  });
});
