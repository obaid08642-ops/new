import { MedicinesService } from './medicines.service';
import { runWithMarketContext, type MarketContext } from '../markets/market-context';

/**
 * Price claim on the static catalogue shard (GET medicines/:locale/:category.json).
 * Rows are registration-scoped, but the shard published the concept
 * (launch-market) price on a non-launch answer — a Saudi price under an
 * Egypt shard. Non-launch rows answer with price: null; launch and
 * no-context keep today's figure.
 */

const ctx = (market_id: string): MarketContext => ({
  market_id,
  country: market_id,
  operator_id: 'op',
  currency: market_id === 'EG' ? 'EGP' : 'SAR',
  timezone: 'Asia/Riyadh',
  config_version: 1,
  source: 'header',
  config: {} as never,
});

function createService() {
  const rows = [{
    id: 'med-1', slug: 'panadol', name_ar: 'بنادول', name_en: 'Panadol', category: 'medications',
    form: 'أقراص', strength: '500mg', price: 15, image: null, requires_prescription: false,
    availability_status: 'none', translations: {},
  }];
  const chain = { sort: jest.fn().mockReturnValue({ maxTimeMS: jest.fn().mockReturnValue({ limit: jest.fn().mockResolvedValue(rows) }) }) };
  const model: any = { find: jest.fn().mockReturnValue(chain) };
  const regs: any = { offeredConceptIds: jest.fn(async () => ['med-1']) };
  const service = new MedicinesService(
    model, { emit: jest.fn() } as never, {} as never,
    { collection: jest.fn() } as never, { refresh: jest.fn() } as never,
    undefined, undefined, undefined, undefined, undefined, regs,
  );
  return service;
}

describe('medicines catalogue fragment price market scope', () => {
  it('Egypt shard row answers with no launch price claim', async () => {
    await runWithMarketContext(ctx('EG'), async () => {
      const out: any[] = await createService().publicCatalogFragment('ar', 'medications');
      expect(out).toHaveLength(1);
      expect(out[0].id).toBe('med-1');
      expect(out[0].price).toBeNull();
    });
  });

  it('launch shard keeps today\'s price', async () => {
    await runWithMarketContext(ctx('SA'), async () => {
      const out: any[] = await createService().publicCatalogFragment('ar', 'medications');
      expect(out[0].price).toBe(15);
    });
  });

  it('no request context keeps today\'s price', async () => {
    const out: any[] = await createService().publicCatalogFragment('ar', 'medications');
    expect(out[0].price).toBe(15);
  });
});

describe('medicines public suggest market scope', () => {
  function suggestService(offered: Record<string, string[]>) {
    const inserted: any[] = [];
    const medRow = {
      id: 'med-1', name_ar: 'بنادول', is_deleted: false,
      public_eligibility: true, medical_review_status: 'approved', active: true,
    };
    const model: any = {
      findOne: async (filter: any) => {
        const ids = filter.id?.$in;
        if (Array.isArray(ids) && !ids.includes('med-1')) return null;
        return medRow;
      },
    };
    const regs: any = { offeredConceptIds: jest.fn(async (_kind: string, market: string) => offered[market] ?? []) };
    const conn: any = {
      collection: () => ({
        countDocuments: async () => 0,
        findOne: async () => null,
        insertOne: async (d: any) => { inserted.push(d); },
      }),
    };
    const service: any = new MedicinesService(
      model, { emit: jest.fn() } as never, {} as never, conn,
      { refresh: jest.fn() } as never, undefined, undefined, undefined, undefined, undefined, regs,
    );
    service.notifyAdmin = async () => undefined;
    service.audit = () => undefined;
    return { service: service as MedicinesService, inserted };
  }

  it('Egypt suggest-change on a Saudi-only medicine is not-found and writes nothing', async () => {
    await runWithMarketContext(ctx('EG'), async () => {
      const { service, inserted } = suggestService({ SA: ['med-1'], EG: [] });
      await expect(service.suggestChange('med-1', { id: 'u1', role: 'patient' }, { type: 'other', note: 'n' })).rejects.toBeTruthy();
      expect(inserted).toHaveLength(0);
    });
  });

  it('Egypt suggest-change on an Egypt-offered medicine stamps market_id EG', async () => {
    await runWithMarketContext(ctx('EG'), async () => {
      const { service, inserted } = suggestService({ EG: ['med-1'] });
      await service.suggestChange('med-1', { id: 'u1', role: 'patient' }, { type: 'other', note: 'n' });
      expect(inserted).toHaveLength(1);
      expect(inserted[0].market_id).toBe('EG');
    });
  });

  it('Egypt suggest-new-item stamps market_id EG; no context stamps launch', async () => {
    await runWithMarketContext(ctx('EG'), async () => {
      const { service, inserted } = suggestService({});
      await service.suggestNewItem({ id: 'u1', role: 'patient' }, { name_ar: 'دواء جديد' });
      expect(inserted[0].market_id).toBe('EG');
    });
    const { service, inserted } = suggestService({});
    await service.suggestNewItem({ id: 'u1', role: 'patient' }, { name_ar: 'دواء جديد' });
    expect(inserted[0].market_id).toBe('SA');
  });
});
