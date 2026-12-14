import { InsuranceService } from './insurance.module';
import { runWithMarketContext } from '../markets/market-context';

// Public insurance directory market isolation: GET /insurance/companies,
// GET /insurance/companies/:companyId/networks and
// GET /insurance/networks/:networkId/rules read market-stamped collections
// (insurance_companies / insurance_networks / insurance_coverage_rules) with
// no market clause — an Egypt-stamped insurer/tier/rule answered on the Saudi
// surface and vice versa. The fake models really apply the filters, so these
// tests fail behaviourally on the unscoped service.

function matches(row: any, filter: any): boolean {
  for (const [key, cond] of Object.entries<any>(filter)) {
    if (key === '$and') { if (!cond.every((f: any) => matches(row, f))) return false; continue; }
    if (key === '$or') { if (!cond.some((f: any) => matches(row, f))) return false; continue; }
    const val = row[key];
    if (cond !== null && typeof cond === 'object') {
      if ('$ne' in cond && val === cond.$ne) return false;
      if ('$eq' in cond && val !== cond.$eq) return false;
      if ('$exists' in cond && (val !== undefined) !== cond.$exists) return false;
      continue;
    }
    if (val !== cond) return false;
  }
  return true;
}

const company = (id: string, market_id?: string) => ({
  id, code: id, name_ar: id, name_en: id, is_active: true,
  ...(market_id ? { market_id } : {}),
});
const network = (id: string, company_id: string, market_id?: string) => ({
  id, company_id, code: id, name_ar: id, name_en: id, tier_level: 1,
  ...(market_id ? { market_id } : {}),
});
const rule = (id: string, network_id: string, market_id?: string) => ({
  id, network_id, service_type: 'consultation',
  ...(market_id ? { market_id } : {}),
});

function makeService() {
  const companies = [company('ins-sa', 'SA'), company('ins-eg', 'EG'), company('ins-legacy')];
  const networks = [
    network('net-sa', 'ins-sa', 'SA'), network('net-eg', 'ins-eg', 'EG'),
    network('net-legacy', 'ins-legacy'), network('net-eg-on-sa', 'ins-sa', 'EG'),
  ];
  const rules = [
    rule('rule-sa', 'net-sa', 'SA'), rule('rule-eg', 'net-eg', 'EG'),
    rule('rule-legacy', 'net-legacy'), rule('rule-eg-on-sa-net', 'net-sa', 'EG'),
  ];
  const model = (rows: any[]) => ({
    find: (filter: any) => ({ lean: async () => rows.filter((r) => matches(r, filter)) }),
    findOne: (filter: any) => ({ lean: async () => rows.find((r) => matches(r, filter)) ?? null }),
  });
  const svc: any = Object.create(InsuranceService.prototype);
  svc.companyModel = model(companies);
  svc.networkModel = model(networks);
  svc.ruleModel = model(rules);
  return svc as InsuranceService;
}

const inMarket = (market_id: string, fn: () => Promise<any>) =>
  runWithMarketContext({ market_id } as any, fn);
const ids = (rows: any[]) => rows.map((r) => r.id).sort();

describe('public insurance directory market scope', () => {
  it('EG companies list answers only EG insurers with only EG plan tiers', async () => {
    const rows = await inMarket('EG', () => makeService().listCompanies());
    expect(ids(rows)).toEqual(['ins-eg']);
    expect(ids(rows[0].plans)).toEqual(['net-eg']);
  });

  it('SA companies list keeps SA + unstamped legacy insurers/tiers, never EG rows', async () => {
    const rows = await inMarket('SA', () => makeService().listCompanies());
    expect(ids(rows)).toEqual(['ins-legacy', 'ins-sa']);
    const sa = rows.find((r: any) => r.id === 'ins-sa');
    expect(ids(sa.plans)).toEqual(['net-sa']);
    const legacy = rows.find((r: any) => r.id === 'ins-legacy');
    expect(ids(legacy.plans)).toEqual(['net-legacy']);
  });

  it('networks of another market\'s company answer empty; own-market networks answer', async () => {
    expect(await inMarket('EG', () => makeService().listNetworks('ins-sa'))).toEqual([]);
    expect(ids(await inMarket('EG', () => makeService().listNetworks('ins-eg')))).toEqual(['net-eg']);
    expect(ids(await inMarket('SA', () => makeService().listNetworks('ins-legacy')))).toEqual(['net-legacy']);
    expect(await inMarket('SA', () => makeService().listNetworks('ins-eg'))).toEqual([]);
  });

  it('rules of another market\'s network answer empty; own-market rules answer', async () => {
    expect(await inMarket('EG', () => makeService().listRules('net-sa'))).toEqual([]);
    expect(ids(await inMarket('EG', () => makeService().listRules('net-eg')))).toEqual(['rule-eg']);
    expect(ids(await inMarket('SA', () => makeService().listRules('net-sa')))).toEqual(['rule-sa']);
    expect(ids(await inMarket('SA', () => makeService().listRules('net-legacy')))).toEqual(['rule-legacy']);
  });

  it('no request context keeps the global read exactly as before', async () => {
    expect(ids(await makeService().listCompanies())).toEqual(['ins-eg', 'ins-legacy', 'ins-sa']);
    expect(ids(await makeService().listRules('net-sa'))).toEqual(['rule-eg-on-sa-net', 'rule-sa']);
  });
});
