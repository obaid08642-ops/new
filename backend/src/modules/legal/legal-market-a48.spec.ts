import { createHash } from 'crypto';
import { LegalService } from './legal.module';
import { runWithMarketContext, MarketContext } from '../markets/market-context';
import { SA_CONFIG_V1 } from '../markets/sa-market.seed';

/**
 * A-48 (finding F-5, backend half): legal policies carry a market dimension. Resolution is by the
 * request market; rows written before the dimension existed (no market_id) are the launch market's
 * rows; a non-launch request NEVER receives the launch text. The per-market TEXTS are E-10 (owner/legal).
 */

const matches = (doc: any, q: any): boolean => Object.entries(q ?? {}).every(([k, v]: any) => {
  if (k === '$or') return (v as any[]).some((sub) => matches(doc, sub));
  if (v && typeof v === 'object' && '$exists' in v) return (k in doc && doc[k] !== undefined) === v.$exists;
  if (v && typeof v === 'object' && '$nin' in v) return !v.$nin.includes(doc[k]);
  return doc[k] === v;
});

const project = (doc: any, projection: any): any => {
  if (!projection) return { ...doc };
  const out: any = {};
  for (const [k, on] of Object.entries(projection)) if (on && k in doc) out[k] = doc[k];
  if (projection._id !== 0 && '_id' in doc) out._id = doc._id;
  return out;
};

class FakeCollection {
  docs: any[] = [];
  private seq = 0;
  constructor(seed: any[] = []) { this.docs = seed.map((d) => ({ _id: `id-${++this.seq}`, ...d })); }
  find(q: any = {}, opts: any = {}) {
    const rows = this.docs.filter((d) => matches(d, q)).map((d) => project(d, opts?.projection));
    return {
      sort: (spec: any) => ({
        toArray: async () => [...rows].sort((a, b) => String(a[Object.keys(spec)[0]]).localeCompare(String(b[Object.keys(spec)[0]]))),
      }),
      toArray: async () => rows,
    };
  }
  async findOne(q: any = {}, opts: any = {}) {
    const doc = this.docs.find((d) => matches(d, q));
    return doc ? project(doc, opts?.projection) : null;
  }
  async insertOne(doc: any) { const stored = { _id: `id-${++this.seq}`, ...doc }; this.docs.push(stored); return { insertedId: stored._id }; }
  async updateOne(filter: any, update: any, opts: any = {}) {
    const doc = this.docs.find((d) => matches(d, filter));
    if (doc) {
      if (update.$set) Object.assign(doc, update.$set);
      if (update.$push) for (const [k, v] of Object.entries(update.$push)) (doc[k] = doc[k] ?? []).push(v);
      return { matchedCount: 1 };
    }
    if (opts?.upsert && update.$setOnInsert) { await this.insertOne({ ...update.$setOnInsert }); return { upsertedCount: 1 }; }
    return { matchedCount: 0 };
  }
}

function serviceFor(seed: { policies?: any[] } = {}) {
  const cols: Record<string, FakeCollection> = {
    legal_policies: new FakeCollection(seed.policies ?? []),
    legal_acceptances: new FakeCollection(),
    legal_policy_snapshots: new FakeCollection(),
    finance_config: new FakeCollection(),
  };
  const service: any = Object.create(LegalService.prototype);
  service.conn = { collection: (name: string) => cols[name] ?? new FakeCollection() };
  service.enterprise = {
    recordAudit: jest.fn(async () => undefined),
    snapshotAcceptance: jest.fn(async () => ({ archive_id: 'arch-1', sha256: 'x'.repeat(64) })),
  };
  return { service: service as LegalService, cols };
}

const ctx = (market_id: string): MarketContext => ({
  market_id, country: market_id, operator_id: `op-${market_id.toLowerCase()}-test`,
  currency: market_id === 'BH' ? 'BHD' : 'SAR', timezone: market_id === 'BH' ? 'Asia/Bahrain' : 'Asia/Riyadh',
  config_version: 1, source: 'header', config: SA_CONFIG_V1,
});
const SA = ctx('SA'); const BH = ctx('BH');

const saTerms = { key: 'patient_terms', market_id: 'SA', version: '1.0', title_ar: 'شروط سعودية', title_en: 'SA terms', content_ar: 'نص سعودي', content_en: 'SA text', requires_acceptance: true, applies_to: ['patient'] };
const bhTerms = { key: 'patient_terms', market_id: 'BH', version: '2.0', title_ar: 'شروط بحرينية', title_en: 'BH terms', content_ar: 'نص بحريني', content_en: 'BH text', requires_acceptance: true, applies_to: ['patient'] };
const legacyPrivacy = { key: 'privacy_policy', version: '1.0', title_ar: 'خصوصية', title_en: 'Privacy', content_ar: 'نص الخصوصية', content_en: 'Privacy text', requires_acceptance: true, applies_to: ['all'] };

describe('A-48 policy resolution by request market', () => {
  it('serves each market its own text for the same key', async () => {
    const { service } = serviceFor({ policies: [saTerms, bhTerms] });
    await runWithMarketContext(SA, async () => {
      expect(await service.getPolicy('patient_terms', 'en')).toMatchObject({ content: 'SA text', market_id: 'SA', version: '1.0' });
    });
    await runWithMarketContext(BH, async () => {
      expect(await service.getPolicy('patient_terms', 'en')).toMatchObject({ content: 'BH text', market_id: 'BH', version: '2.0' });
    });
  });

  it('a BH request never receives the SA text: no BH row means no policy', async () => {
    const { service } = serviceFor({ policies: [saTerms, legacyPrivacy] });
    await runWithMarketContext(BH, async () => {
      expect(await service.getPolicy('patient_terms', 'en')).toBeNull();
      expect(await service.getPolicy('privacy_policy', 'en')).toBeNull();
    });
  });

  it('legacy rows (no market_id) are the launch market rows: SA reads them, stamped in the answer', async () => {
    const { service } = serviceFor({ policies: [legacyPrivacy] });
    await runWithMarketContext(SA, async () => {
      expect(await service.getPolicy('privacy_policy', 'en')).toMatchObject({ content: 'Privacy text', market_id: 'SA' });
    });
    // and a context-less read (jobs, scripts) keeps the pre-A-48 behaviour: the launch market
    expect(await service.getPolicy('privacy_policy', 'en')).toMatchObject({ content: 'Privacy text', market_id: 'SA' });
  });

  it('lists and pending acceptances are scoped to the request market', async () => {
    const { service } = serviceFor({ policies: [saTerms, bhTerms, legacyPrivacy] });
    await runWithMarketContext(BH, async () => {
      expect((await service.listPolicies()).map((p: any) => `${p.key}@${p.market_id}`)).toEqual(['patient_terms@BH']);
      const pending = await service.pendingAcceptances({ id: 'u-bh', role: 'patient' });
      expect(pending.map((p: any) => p.key)).toEqual(['patient_terms']);
      expect(pending[0].version).toBe('2.0');
    });
    await runWithMarketContext(SA, async () => {
      expect((await service.listPolicies()).map((p: any) => p.key).sort()).toEqual(['patient_terms', 'privacy_policy']);
    });
  });

  it('an acceptance records the version and hashes of the ACCEPTING market text', async () => {
    const { service, cols } = serviceFor({ policies: [saTerms, bhTerms] });
    const req: any = { headers: {}, ip: '127.0.0.1' };
    await runWithMarketContext(BH, async () => {
      const res: any = await service.accept({ id: 'u-bh', role: 'patient' }, 'patient_terms', req);
      expect(res).toMatchObject({ ok: true, version: '2.0' });
    });
    const acc = cols.legal_acceptances.docs[0];
    expect(acc.version).toBe('2.0');
    expect(acc.content_sha256_en).toBe(createHash('sha256').update('BH text').digest('hex'));
  });
});

describe('A-48 admin writes stamp and stay in their market', () => {
  it('a create under a BH context is born BH-stamped; the SA row of the same key is untouched', async () => {
    const { service, cols } = serviceFor({ policies: [saTerms] });
    await runWithMarketContext(BH, async () => {
      expect(await service.upsertPolicy('adm', 'patient_terms', { content_ar: 'نص بحريني', content_en: 'BH text', title_ar: 'ب', title_en: 'B' })).toEqual({ created: true, version: '1.0' });
    });
    const rows = cols.legal_policies.docs.filter((d) => d.key === 'patient_terms');
    expect(rows).toHaveLength(2);
    expect(rows.find((d) => d.market_id === 'BH')).toMatchObject({ content_en: 'BH text', version: '1.0' });
    expect(rows.find((d) => d.market_id === 'SA')).toMatchObject({ content_en: 'SA text', version: '1.0' });
    const snaps = cols.legal_policy_snapshots.docs.filter((d) => d.key === 'patient_terms');
    expect(snaps.some((d) => d.market_id === 'BH')).toBe(true);
  });

  it('an edit of a legacy row stamps it SA (the lazy backfill) and never touches the BH row', async () => {
    const { service, cols } = serviceFor({ policies: [legacyPrivacy, { ...bhTerms, key: 'privacy_policy' }] });
    await runWithMarketContext(SA, async () => {
      expect(await service.upsertPolicy('adm', 'privacy_policy', { content_ar: 'نص جديد' })).toEqual({ updated: true, version: '1.1' });
    });
    const legacy = cols.legal_policies.docs.find((d) => d.key === 'privacy_policy' && (d as any).content_ar === 'نص جديد');
    expect(legacy).toMatchObject({ market_id: 'SA', version: '1.1' });
    const bh = cols.legal_policies.docs.find((d) => d.key === 'privacy_policy' && d.market_id === 'BH');
    expect(bh).toMatchObject({ version: '2.0', content_en: 'BH text' });
  });
});
