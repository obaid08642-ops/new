import { HomeService } from './home.service';
import { runWithMarketContext } from '../markets/market-context';

// Home market isolation: GET /home/offers (public) and GET /home/search read
// market-stamped collections (promotioncampaigns, provider_profiles,
// insurance_companies) and catalogue concepts (medicines, lab/radiology
// services, offered per market via catalogue_registrations) with no market
// clause at all — an Egypt-stamped doctor/offer/insurer answered on the Saudi
// surface and vice versa. The fake db really applies the filters, so these
// tests fail behaviourally on the unscoped service.

function matches(row: any, filter: any): boolean {
  for (const [key, cond] of Object.entries<any>(filter)) {
    if (key === '$and') { if (!cond.every((f: any) => matches(row, f))) return false; continue; }
    if (key === '$or') { if (!cond.some((f: any) => matches(row, f))) return false; continue; }
    const val = key.split('.').reduce((o: any, k) => o?.[k], row);
    if (cond instanceof RegExp) { if (!cond.test(String(val ?? ''))) return false; continue; }
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('$ne' in cond && val === cond.$ne) return false;
      if ('$in' in cond && !cond.$in.map(String).includes(String(val))) return false;
      if ('$exists' in cond && (val !== undefined) !== cond.$exists) return false;
      if ('$lte' in cond && !(val <= cond.$lte)) return false;
      continue;
    }
    if (val !== cond) return false;
  }
  return true;
}

const doctor = (id: string, market_id?: string) => ({
  id, type: 'doctor', status: 'active', public_eligibility: true,
  medical_review_status: 'approved', name_ar: `Care ${id}`, name_en: `Care ${id}`,
  specialty: 'Care', ...(market_id ? { market_id } : {}),
});
const campaign = (id: string, market_id?: string) => ({
  id, _id: id, status: 'active', title_ar: `Care ${id}`, title_en: `Care ${id}`,
  original_price: 100, discounted_price: 80, provider_id: `prov-${id}`,
  ...(market_id ? { market_id } : {}),
});
const concept = (id: string) => ({
  id, name_ar: `Care ${id}`, name_en: `Care ${id}`, active_ingredient: 'Care',
  short_code: 'CARE', body_part: 'Care', is_deleted: false, is_active: true,
  active: true, public_eligibility: true, medical_review_status: 'approved', price: 10,
});
const insurer = (id: string, market_id?: string) => ({
  id, is_active: true, name_ar: `Care ${id}`, name_en: `Care ${id}`, code: 'CARE',
  ...(market_id ? { market_id } : {}),
});
const reg = (kind: string, concept_id: string, market_id: string) => ({
  kind, concept_id, market_id, status: 'active', effective_from: new Date(0),
});

function makeService(registrations: any[] = defaultRegs()) {
  const collections: Record<string, any[]> = {
    provider_profiles: [doctor('doc-sa', 'SA'), doctor('doc-eg', 'EG'), doctor('doc-legacy')],
    medicines: [concept('med-sa'), concept('med-eg'), concept('med-both')],
    lab_services: [concept('lab-sa'), concept('lab-eg')],
    radiology_services: [concept('rad-sa'), concept('rad-eg')],
    articles: [{ slug: 'care-article', status: 'PUBLISHED', title_ar: 'Care article', title_en: 'Care article', category: 'Care' }],
    insurance_companies: [insurer('ins-sa', 'SA'), insurer('ins-eg', 'EG'), insurer('ins-legacy')],
    family_groups: [],
    catalogue_registrations: registrations,
  };
  const cursor = (rows: any[]) => ({
    limit: (n: number) => cursor(rows.slice(0, n)),
    toArray: async () => rows,
    lean: async () => rows,
    exec: async () => rows,
  });
  const db = {
    collection: (name: string) => ({
      find: (filter: any) => cursor((collections[name] ?? []).filter((r) => matches(r, filter))),
      findOne: async (filter: any) => (collections[name] ?? []).find((r) => matches(r, filter)) ?? null,
    }),
  };
  const campaigns = [campaign('off-sa', 'SA'), campaign('off-eg', 'EG'), campaign('off-legacy')];
  const promoModel: any = {
    find: (filter: any) => cursor(campaigns.filter((r) => matches(r, filter))),
    db,
  };
  return new HomeService(promoModel, {} as any, { user: { id: 'pat-1' } });
}

function defaultRegs() {
  return [
    reg('medicine', 'med-sa', 'SA'), reg('medicine', 'med-both', 'SA'),
    reg('medicine', 'med-eg', 'EG'), reg('medicine', 'med-both', 'EG'),
    reg('lab_test', 'lab-sa', 'SA'), reg('lab_test', 'lab-eg', 'EG'),
    reg('radiology_service', 'rad-sa', 'SA'), reg('radiology_service', 'rad-eg', 'EG'),
  ];
}

const inMarket = (market_id: string, fn: () => Promise<any>) =>
  runWithMarketContext({ market_id } as any, fn);
const ids = (rows: any[]) => rows.map((r) => r.id).sort();

describe('home offers/search market scope', () => {
  // The unstamped care-article is launch-market legacy content (slice W): EG
  // search must not surface it; SA search below keeps it.
  it('EG search answers only EG doctors/offers/insurers and EG-offered catalogue rows', async () => {
    const rows = await inMarket('EG', () => makeService().globalSearch('care'));
    expect(ids(rows)).toEqual(
      ['doc-eg', 'ins-eg', 'lab-eg', 'med-both', 'med-eg', 'off-eg', 'rad-eg'].sort(),
    );
  });

  it('SA search keeps SA + unstamped legacy rows, never EG rows', async () => {
    const rows = await inMarket('SA', () => makeService().globalSearch('care'));
    expect(ids(rows)).toEqual(
      ['doc-legacy', 'doc-sa', 'ins-legacy', 'ins-sa', 'lab-sa', 'med-both', 'med-sa',
       'off-legacy', 'off-sa', 'rad-sa', 'care-article'].sort(),
    );
  });

  it('offers are scoped the same way in both markets', async () => {
    expect(ids(await inMarket('EG', () => makeService().getOffers()))).toEqual(['off-eg']);
    expect(ids(await inMarket('SA', () => makeService().getOffers()))).toEqual(['off-legacy', 'off-sa']);
  });

  it('EG with no catalogue registrations offers no catalogue rows but still its own doctors', async () => {
    const rows = await inMarket('EG', () => makeService([]).globalSearch('care'));
    expect(ids(rows)).toEqual(['doc-eg', 'ins-eg', 'off-eg']);
  });

  it('no request context keeps the global read exactly as before', async () => {
    const rows = await makeService().globalSearch('care');
    expect(ids(rows)).toContain('doc-eg');
    expect(ids(rows)).toContain('doc-sa');
    expect(ids(await makeService().getOffers())).toEqual(['off-eg', 'off-legacy', 'off-sa']);
  });
});
