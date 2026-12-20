import { McpService, MCP_TOOLS, strictContraindications } from './mcp.service';

/**
 * Visibility slice S3: the anonymous MCP medicine surface. search_entities really returns
 * medicines, search_medicines/get_entity_detail speak all six locales, leaflet text is strict
 * per language (present only where the record has it, else null — never translated), and the
 * canonical URL is the real product page /{locale}/p/{slug}.
 */
describe('McpService medicine tools (S3)', () => {
  const rich = {
    id: 'med-1', slug: 'panadol-extra', sku: 12345,
    name_ar: 'بانادول اكسترا', name_en: 'Panadol Extra',
    translations: { ur: { name: 'پیناڈول ایکسٹرا' } },
    price: 15.5, requires_prescription: false, active_ingredient: 'Paracetamol',
    form: 'Tablets', strength: '500mg', image: 'https://cdn.example/panadol.png',
    indications_ar: ['تخفيف الألم والحمى'], indications_en: ['Relief of pain and fever'],
    warnings_ar: ['لا تتجاوز الجرعة الموصى بها'], warnings_en: ['Do not exceed the recommended dose'],
    side_effects_ar: ['غثيان'], side_effects_en: ['Nausea'],
    contraindications_ar: ['فرط الحساسية للباراسيتامول'], contraindications_en: ['Hypersensitivity to paracetamol'],
    last_reviewed: '2026-11-01T00:00:00.000Z',
  };
  const bare = { id: 'med-2', slug: 'bare-med', name_ar: 'دواء', name_en: 'Bare Med', requires_prescription: true };

  const finds: Array<{ col: string; filter: any }> = [];
  let rows: any[] = [rich];
  const connection: any = {
    collection: jest.fn((col: string) => ({
      find: jest.fn((filter: any) => {
        finds.push({ col, filter });
        return { limit: () => ({ toArray: async () => (col === 'medicines' ? rows : []) }) };
      }),
      findOne: jest.fn(async () => rich),
    })),
  };
  const intent = {
    extractIntent: jest.fn(async () => ({ entity_type: 'medicine', specialty: null, canonical_path: '/x', location: null })),
  } as any;
  const graph = {
    explore: jest.fn(async () => ({ doctors: [], facilities: [] })),
    getRelated: jest.fn(async () => ({
      entity_type: 'medicine', entity_id: 'panadol-extra',
      entity: { id: 'med-1', slug: 'panadol-extra', name_ar: rich.name_ar, name_en: rich.name_en, price: 15.5 },
      relationships: { active_ingredient: 'Paracetamol', alternatives: [] },
    })),
  } as any;
  const service = new McpService(intent, graph, {} as any, connection);

  beforeEach(() => { finds.length = 0; rows = [rich]; graph.explore.mockClear(); });

  it('search_entities entity_type=medicine returns medicines only, under the search_medicines governance gate', async () => {
    const out: any = await service.executeTool('search_entities', { query: 'panadol', entity_type: 'medicine', locale: 'en' });
    expect(graph.explore).not.toHaveBeenCalled();
    expect(out.results).toHaveLength(1);
    expect(out.results[0]).toMatchObject({
      entity_type: 'medicine', name: 'Panadol Extra', image: rich.image,
      indications: ['Relief of pain and fever'], uses: ['Relief of pain and fever'],
      warnings: ['Do not exceed the recommended dose'], side_effects: ['Nausea'],
      contraindications: ['Hypersensitivity to paracetamol'],
      canonical_url: 'https://nabd.plus/en/p/panadol-extra',
    });
    expect(out.results[0].last_reviewed).toContain('2026-11-01');
    const medFind = finds.find((f) => f.col === 'medicines');
    expect(medFind.filter).toMatchObject({
      public_eligibility: true, indexing_eligibility: true, medical_review_status: 'approved',
      is_deleted: { $ne: true }, active: { $ne: false },
    });
  });

  it('search_entities unfiltered includes medicines alongside the other kinds', async () => {
    const out: any = await service.executeTool('search_entities', { query: 'panadol', locale: 'ar' });
    expect(out.results.map((r: any) => r.entity_type)).toContain('medicine');
    expect(out.results.find((r: any) => r.entity_type === 'medicine').canonical_url)
      .toBe('https://nabd.plus/ar/p/panadol-extra');
  });

  it('search_medicines locale=ur: Urdu name and /ur/ canonical, leaflet null where no Urdu text exists', async () => {
    const out: any = await service.executeTool('search_medicines', { query: 'panadol', locale: 'ur' });
    expect(out.locale).toBe('ur');
    expect(out.items[0].name).toBe('پیناڈول ایکسٹرا');
    expect(out.items[0].canonical_url).toBe('https://nabd.plus/ur/p/panadol-extra');
    // Arabic/English leaflets exist, Urdu does not: strict absence, never a borrowed translation.
    expect(out.items[0].indications).toBeNull();
    expect(out.items[0].warnings).toBeNull();
    expect(out.items[0].side_effects).toBeNull();
    expect(out.items[0].contraindications).toBeNull();
    expect(out.items[0].image).toBe(rich.image);
  });

  it('search_medicines without locale keeps the historical Arabic name and /ar/ canonical', async () => {
    const out: any = await service.executeTool('search_medicines', { query: 'panadol' });
    expect(out.locale).toBe('ar');
    expect(out.items[0].name).toBe('بانادول اكسترا');
    expect(out.items[0].canonical_url).toBe('https://nabd.plus/ar/p/panadol-extra');
    expect(out.items[0].contraindications).toEqual(['فرط الحساسية للباراسيتامول']);
  });

  it('get_entity_detail medicine: /p/ canonical in the requested locale, never /medicine/', async () => {
    const out: any = await service.executeTool('get_entity_detail', {
      entity_type: 'medicine', slug_or_id: 'panadol-extra', locale: 'hi',
    });
    expect(out.canonical_url).toBe('https://nabd.plus/hi/p/panadol-extra');
    expect(out.canonical_url).not.toContain('/medicine/');
    expect(out.deep_link).toBe('nabdplus://p/panadol-extra');
    // No Hindi name on the record: English name, marked as a fallback; leaflet strictly absent.
    expect(out.entity.name).toBe('Panadol Extra');
    expect(out.entity.fallback_langs?.name).toBe('en');
    expect(out.entity.indications).toBeNull();
    expect(out.entity.contraindications).toBeNull();
    expect(out.entity.image).toBe(rich.image);
  });

  it('absent data stays absent: no image, price, leaflet or review date is invented', async () => {
    rows = [bare];
    const out: any = await service.executeTool('search_medicines', { query: 'bare', locale: 'en' });
    expect(out.items[0]).toMatchObject({
      image: null, price: null, indications: null, warnings: null,
      side_effects: null, contraindications: null, last_reviewed: null,
      requires_prescription: true,
    });
  });

  it('contraindications are letter-checked: a leaflet filed in the wrong-language column is not passed off', () => {
    const misfiled = { contraindications_ar: ['Hypersensitivity to paracetamol'], contraindications_en: ['فرط الحساسية للباراسيتامول'] };
    expect(strictContraindications(misfiled, 'ar')).toBeNull();
    expect(strictContraindications(misfiled, 'en')).toBeNull();
    expect(strictContraindications(rich, 'fil')).toBeNull();
    expect(strictContraindications({ translations: { tl: { contraindications: ['Bawal sa may allergy'] } } }, 'fil'))
      .toEqual(['Bawal sa may allergy']);
  });

  it('tool schemas advertise all six locales for the medicine tools', () => {
    for (const name of ['search_entities', 'search_medicines', 'get_entity_detail', 'find_alternatives']) {
      const tool = MCP_TOOLS.find((t) => t.name === name);
      expect(tool?.inputSchema.properties.locale.enum).toEqual(['ar', 'en', 'ur', 'hi', 'bn', 'fil']);
    }
  });
});
