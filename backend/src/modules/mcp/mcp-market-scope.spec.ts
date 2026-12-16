import { McpService, mcpMedicineView } from './mcp.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * MCP discovery market isolation: an Egypt-surface agent must never get the
 * Saudi catalogue/doctors, SAR price claims, SFDA notices or nabd.plus
 * canonicals; launch/no-context behaviour stays byte-identical.
 */
describe('McpService discovery market scope', () => {
  const med = { id: 'med-1', slug: 'panadol', name_ar: 'بانادول', name_en: 'Panadol', price: 15.5, requires_prescription: false };
  const finds: Array<{ col: string; filter: any }> = [];
  let registrations: any[] = [];
  const connection: any = {
    collection: jest.fn((col: string) => ({
      find: jest.fn((filter: any) => {
        finds.push({ col, filter });
        const rows = col === 'catalogue_registrations' ? registrations
          : col === 'medicines' ? [med]
          : col === 'provider_profiles' ? [{ id: 'doc-1', slug: 'dr-a', name_ar: 'د', type: 'doctor' }]
          : [];
        return { limit: () => ({ toArray: async () => rows }), toArray: async () => rows };
      }),
      findOne: jest.fn(async (filter: any) => { finds.push({ col, filter }); return med; }),
    })),
  };
  const intent = { extractIntent: jest.fn(async () => ({ entity_type: 'all', specialty: null, canonical_path: '/x', location: null })) } as any;
  const graph = {
    explore: jest.fn(async () => ({ doctors: [], facilities: [] })),
    getRelated: jest.fn(async () => ({ entity: { id: 'med-1', slug: 'panadol' }, relationships: {} })),
  } as any;
  const service = new McpService(intent, graph, {} as any, connection);
  const inMarket = (market: string, fn: () => Promise<any>) =>
    runWithMarketContext({ market_id: market } as any, fn);

  beforeEach(() => { finds.length = 0; registrations = []; graph.explore.mockClear(); });

  it('EG search_medicines is registration-scoped (empty EG set = offers nothing)', async () => {
    await inMarket('EG', () => service.executeTool('search_medicines', { query: 'panadol' }));
    const f = finds.find((x) => x.col === 'medicines');
    expect(f.filter.id).toEqual({ $in: [] });
  });

  it('EG medicine view: eg origin, EGP, no relabelled launch price', () => {
    const view: any = runWithMarketContext({ market_id: 'EG' } as any, () => mcpMedicineView(med as any, 'ar'));
    expect(view.canonical_url).toBe('https://eg.nabd.plus/ar/p/panadol');
    expect(view.currency).toBe('EGP');
    expect(view.price).toBeNull();
  });

  it('no-context medicine view is byte-identical launch behaviour', () => {
    const view: any = mcpMedicineView(med as any, 'ar');
    expect(view.canonical_url).toBe('https://nabd.plus/ar/p/panadol');
    expect(view.price).toBe(15.5);
  });

  it('EG search_doctors is stamp-scoped with eg canonical', async () => {
    const out: any = await inMarket('EG', () => service.executeTool('search_doctors', {}));
    const f = finds.find((x) => x.col === 'provider_profiles');
    expect(JSON.stringify(f.filter)).toContain('"market_id":"EG"');
    expect(out.items[0].canonical_url).toBe('https://eg.nabd.plus/ar/doctor/dr-a');
  });

  it('SA search_doctors keeps unstamped legacy rows in scope', async () => {
    await inMarket('SA', () => service.executeTool('search_doctors', {}));
    const f = finds.find((x) => x.col === 'provider_profiles');
    expect(JSON.stringify(f.filter)).toContain('$exists');
  });

  it('EG check_prescription_required is registration-scoped and carries no SFDA notice', async () => {
    registrations = [{ concept_id: 'med-1' }];
    const out: any = await inMarket('EG', () =>
      service.executeTool('check_prescription_required', { medicine_slug_or_id: 'panadol' }));
    const f = finds.find((x) => x.col === 'medicines');
    expect(f.filter.id).toEqual({ $in: ['med-1'] });
    expect(out.regulation_notice).not.toContain('SFDA');
  });

  it('EG search_entities does not default the city to Riyadh', async () => {
    await inMarket('EG', () => service.executeTool('search_entities', { query: 'x', entity_type: 'doctor' }));
    expect(graph.explore).toHaveBeenCalledWith(expect.objectContaining({ city: undefined }));
  });

  it('launch search_entities still defaults the city to Riyadh', async () => {
    await service.executeTool('search_entities', { query: 'x', entity_type: 'doctor' });
    expect(graph.explore).toHaveBeenCalledWith(expect.objectContaining({ city: 'الرياض' }));
  });
});
