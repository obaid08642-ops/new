import { LegalEnterpriseController } from './legal-enterprise.controller';
import { runWithMarketContext, type MarketContext } from '../markets/market-context';

/**
 * Market scope for the public policy PDF (GET legal/policy/:key/pdf).
 * legal_policies rows belong to one market (A-48); LegalService reads
 * resolve by the request market, but the PDF door read by key alone, so
 * a non-launch surface received the launch market's legal text — or,
 * once both markets hold the same key, whichever row Mongo returned
 * first. The PDF must mirror findPolicy: non-launch = own stamp only
 * (absent = 404 fail-closed), launch = stamped + unstamped legacy,
 * no context = launch.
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

const row = (market_id: string | undefined, title: string) => ({
  key: 'privacy_policy',
  ...(market_id ? { market_id } : {}),
  title_ar: title,
  title_en: title,
  version: '1.0',
  effective_date: new Date('2026-01-01'),
  last_updated: new Date('2026-01-01'),
  content_en: title,
  content_ar: title,
});

function matches(doc: any, filter: any): boolean {
  return Object.entries(filter).every(([k, v]: [string, any]) => {
    if (k === '$or') return v.some((sub: any) => matches(doc, sub));
    if (v && typeof v === 'object' && '$exists' in v) return (k in doc) === v.$exists;
    return doc[k] === v;
  });
}

function controller(rows: any[]) {
  const svc: any = { buildPdf: jest.fn(async (title: string) => Buffer.from(title)) };
  const conn: any = {
    collection: () => ({
      findOne: async (filter: any) => rows.find((r) => matches(r, filter)) ?? null,
    }),
  };
  return new LegalEnterpriseController(svc, conn);
}

async function pdfTitle(c: LegalEnterpriseController): Promise<string> {
  const sent: any[] = [];
  const res: any = { setHeader: jest.fn(), send: (b: any) => sent.push(b) };
  await c.policyPdf('privacy_policy', res);
  return String(sent[0]);
}

describe('legal policy PDF market scope', () => {
  const sa = row('SA', 'SA policy');
  const eg = row('EG', 'EG policy');
  const legacy = row(undefined, 'legacy policy');

  it('Egypt surface gets the Egypt row, never the Saudi text listed first', async () => {
    await runWithMarketContext(ctx('EG'), async () => {
      await expect(pdfTitle(controller([sa, eg]))).resolves.toContain('EG policy');
    });
  });

  it('Egypt surface with only a Saudi row fails closed (404), no Saudi legal text', async () => {
    await runWithMarketContext(ctx('EG'), async () => {
      await expect(pdfTitle(controller([sa]))).rejects.toBeTruthy();
    });
  });

  it('Egypt surface never falls back to an unstamped legacy row', async () => {
    await runWithMarketContext(ctx('EG'), async () => {
      await expect(pdfTitle(controller([legacy]))).rejects.toBeTruthy();
    });
  });

  it('launch surface keeps its stamped row and excludes the Egypt row', async () => {
    await runWithMarketContext(ctx('SA'), async () => {
      await expect(pdfTitle(controller([eg, sa]))).resolves.toContain('SA policy');
    });
  });

  it('launch surface still serves unstamped legacy rows (correct-market never hidden)', async () => {
    await runWithMarketContext(ctx('SA'), async () => {
      await expect(pdfTitle(controller([legacy]))).resolves.toContain('legacy policy');
    });
  });

  it('no request context resolves to the launch market, as LegalService does', async () => {
    await expect(pdfTitle(controller([eg, sa]))).resolves.toContain('SA policy');
    await expect(pdfTitle(controller([legacy]))).resolves.toContain('legacy policy');
  });
});
