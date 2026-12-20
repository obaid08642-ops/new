import { AiCommerceService } from './ai-commerce.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * The ai-catalog product feed was market-blind: every market got the whole
 * (Saudi) medicine catalogue, priced in SAR, on the launch origin. Medicines
 * are global concepts — what a market offers is the registration layer — so
 * the feed is scoped to the list market's registered medicines, an unserved
 * ?market= selector closes it empty, and a SAR price / launch url is only
 * claimed on the launch market's feed.
 */
describe('AiCommerceService product feed market scope', () => {
  const medicines = [
    { id: 'med-sa', slug: 'sa-med', sku: 1, name_ar: 'دواء سعودي', name_en: 'SA Med', price: 10, requires_prescription: false },
    { id: 'med-eg', slug: 'eg-med', sku: 2, name_ar: 'دواء مصري', name_en: 'EG Med', price: 20, requires_prescription: false },
  ];
  let registrations: Array<{ kind: string; market_id: string; concept_id: string }> = [];
  let marketRows: Record<string, { status: string }> = {};

  const applyIdScope = (filter: any) => {
    const inList = filter?.id?.$in;
    return Array.isArray(inList) ? medicines.filter((m) => inList.includes(m.id)) : medicines;
  };

  const connection = {
    collection: jest.fn().mockImplementation((name: string) => {
      if (name === 'medicines') {
        return {
          countDocuments: jest.fn().mockImplementation(async (f: any) => applyIdScope(f).length),
          find: jest.fn().mockImplementation((f: any) => {
            const rows = applyIdScope(f);
            const cursor: any = { toArray: jest.fn().mockResolvedValue(rows) };
            cursor.skip = jest.fn().mockReturnValue(cursor);
            cursor.limit = jest.fn().mockReturnValue(cursor);
            return cursor;
          }),
        };
      }
      if (name === 'catalogue_registrations') {
        return {
          find: jest.fn().mockImplementation((f: any) => ({
            toArray: jest.fn().mockResolvedValue(
              registrations.filter((r) => r.kind === f.kind && r.market_id === f.market_id),
            ),
          })),
        };
      }
      if (name === 'markets') {
        return { findOne: jest.fn().mockImplementation(async (f: any) => marketRows[f.id] ?? null) };
      }
      return {};
    }),
  } as any;

  const service = new AiCommerceService(connection);
  const ctx = (market_id: string, currency: string) =>
    ({ market_id, country: market_id, operator_id: 'op', currency, timezone: 'UTC', config_version: 1, source: 'default', config: {} }) as any;

  beforeEach(() => {
    registrations = [];
    marketRows = { EG: { status: 'draft' } };
  });

  it('Egypt context serves only Egypt-registered medicines, with no SAR price or launch url claim', async () => {
    registrations = [{ kind: 'medicine', market_id: 'EG', concept_id: 'med-eg' }];
    const feed: any = await runWithMarketContext(ctx('EG', 'EGP'), () => service.getProductFeed({}));
    expect(feed.total_items).toBe(1);
    expect(feed.items.map((i: any) => i.sku)).toEqual(['2']);
    expect(feed.items[0].offers.price).toBeUndefined();
    expect(feed.items[0].offers.priceCurrency).toBeUndefined();
    expect(feed.items[0].url).toBeUndefined();
  });

  it('Egypt context with no Egypt registrations offers nothing — never the Saudi catalogue', async () => {
    const feed: any = await runWithMarketContext(ctx('EG', 'EGP'), () => service.getProductFeed({}));
    expect(feed.total_items).toBe(0);
    expect(feed.items).toEqual([]);
  });

  it('launch context with no launch registrations keeps today\u2019s feed (price, SAR, launch url)', async () => {
    const feed: any = await runWithMarketContext(ctx('SA', 'SAR'), () => service.getProductFeed({}));
    expect(feed.total_items).toBe(2);
    expect(feed.items[0].offers.price).toBe(10);
    expect(feed.items[0].offers.priceCurrency).toBe('SAR');
    expect(feed.items[0].url).toBe('https://nabd.plus/ar/p/sa-med');
  });

  it('launch context scopes to launch registrations once they exist', async () => {
    registrations = [{ kind: 'medicine', market_id: 'SA', concept_id: 'med-sa' }];
    const feed: any = await runWithMarketContext(ctx('SA', 'SAR'), () => service.getProductFeed({}));
    expect(feed.items.map((i: any) => i.sku)).toEqual(['1']);
  });

  it('explicit ?market=EG while Egypt is draft closes the feed empty, registrations or not', async () => {
    registrations = [{ kind: 'medicine', market_id: 'EG', concept_id: 'med-eg' }];
    const feed: any = await service.getProductFeed({ market: 'EG' } as any);
    expect(feed.total_items).toBe(0);
    expect(feed.items).toEqual([]);
  });

  it('explicit unknown selector closes the feed empty', async () => {
    const feed: any = await service.getProductFeed({ market: 'XX' } as any);
    expect(feed.total_items).toBe(0);
    expect(feed.items).toEqual([]);
  });

  it('no context and no selector keeps today\u2019s global launch feed', async () => {
    const feed: any = await service.getProductFeed({});
    expect(feed.total_items).toBe(2);
    expect(feed.items[0].offers.priceCurrency).toBe('SAR');
  });
});
