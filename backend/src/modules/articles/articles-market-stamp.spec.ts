import 'reflect-metadata';
import { AdminCmsController } from '../admin/enterprise/admin-cms.controller';
import { DoctorArticlesService } from './doctor-articles.controller';
import { ArticlesService } from './articles.module';
import { runWithMarketContext } from '../markets/market-context';
import { MARKET_BACKFILL_COLLECTIONS } from '../markets/market-backfill';

/**
 * Articles raw-writer market stamps (follow-up to #3122's scoped public reads).
 * Public reads are stamped-family: an unstamped row is launch-market (SA)
 * legacy, hidden from every non-launch market. The two raw `collection()`
 * writers (admin CMS upsert, doctor submit) bypass the Mongoose stamping
 * plugin, so a non-SA article was born unstamped — shown in SA, hidden from
 * its own market — and `articles` was absent from MARKET_BACKFILL_COLLECTIONS,
 * so neither plugin stamping nor the backfill covered the family.
 */
const ctx = (market_id: string): any => ({
  market_id, country: market_id, operator_id: `op-${market_id.toLowerCase()}`,
  currency: market_id === 'SA' ? 'SAR' : 'EGP', timezone: 'Asia/Riyadh',
  config_version: 1, source: 'header', config: {},
});

const REASON = 'market stamp regression coverage';

function adminCms(existing: any = null) {
  const inserted: any[] = [];
  const updates: any[] = [];
  const col = {
    findOne: jest.fn(async (q: any) => (q?.id && existing && q.id === existing.id ? existing : inserted[0] ?? existing)),
    insertOne: jest.fn(async (doc: any) => { inserted.push(doc); return { insertedId: doc.id }; }),
    updateOne: jest.fn(async (_q: any, u: any) => { updates.push(u); return { matchedCount: 1 }; }),
  };
  const ctrl: any = Object.create(AdminCmsController.prototype);
  ctrl.conn = { collection: jest.fn(() => col) };
  ctrl.audit = { write: jest.fn(async () => undefined) };
  ctrl.events = { emit: jest.fn() };
  return { ctrl, inserted, updates };
}

const approvedDoctor = {
  id: 'doc-prof-1', user_id: 'doc-1', type: 'doctor', status: 'active',
  medical_review_status: 'approved', license_verified: true,
};

function doctorSvc(profile: any) {
  const stored: any[] = [];
  const profiles = { findOne: jest.fn(async () => profile) };
  const medicines = { find: jest.fn(() => ({ toArray: jest.fn(async () => []) })) };
  const articles = { insertOne: jest.fn(async (doc: any) => { stored.push(doc); return {}; }) };
  const svc: any = Object.create(DoctorArticlesService.prototype);
  svc.conn = { db: { collection: jest.fn((name: string) => ({ provider_profiles: profiles, medicines, articles }[name])) } };
  return { svc, stored };
}

const doctorDto: any = { title_ar: 'النوم الصحي', body_ar: 'نصائح عامة للنوم' };

describe('articles raw writers stamp the market at birth', () => {
  it('admin CMS create stamps the request market + operator', async () => {
    const { ctrl, inserted } = adminCms();
    await runWithMarketContext(ctx('EG'), () => ctrl.upsert({ title_ar: 'مقال', reason: REASON }, { id: 'admin-1' }));
    expect(inserted[0]).toMatchObject({ market_id: 'EG', operator_id: 'op-eg', status: 'DRAFT' });
  });

  it('admin CMS create without a market context stays unstamped (launch legacy, as today)', async () => {
    const { ctrl, inserted } = adminCms();
    await ctrl.upsert({ title_ar: 'مقال', reason: REASON }, { id: 'admin-1' });
    expect(inserted[0].market_id).toBeUndefined();
    expect(inserted[0].operator_id).toBeUndefined();
  });

  it('admin CMS edit stamps an unstamped legacy article once', async () => {
    const { ctrl, updates } = adminCms({ id: 'a1', title_ar: 'قديم', status: 'DRAFT' });
    await runWithMarketContext(ctx('EG'), () => ctrl.upsert({ id: 'a1', title_ar: 'محدّث', reason: REASON }, { id: 'admin-1' }));
    expect(updates[0].$set).toMatchObject({ market_id: 'EG', operator_id: 'op-eg' });
  });

  it('admin CMS edit never re-homes a stamped article', async () => {
    const { ctrl, updates } = adminCms({ id: 'a1', title_ar: 'قديم', status: 'DRAFT', market_id: 'SA', operator_id: 'op-sa' });
    await runWithMarketContext(ctx('EG'), () => ctrl.upsert({ id: 'a1', title_ar: 'محدّث', reason: REASON }, { id: 'admin-1' }));
    expect(updates[0].$set.market_id).toBeUndefined();
    expect(updates[0].$set.operator_id).toBeUndefined();
  });

  it('doctor submit prefers the profile market over the request context (no foreign operator)', async () => {
    const { svc, stored } = doctorSvc({ ...approvedDoctor, market_id: 'EG' });
    await runWithMarketContext(ctx('SA'), () => svc.submit('doc-1', doctorDto));
    expect(stored[0].market_id).toBe('EG');
    expect(stored[0].operator_id).toBeUndefined();
  });

  it('doctor submit carries the profile operator with the profile market', async () => {
    const { svc, stored } = doctorSvc({ ...approvedDoctor, market_id: 'EG', operator_id: 'op-eg-profile' });
    await runWithMarketContext(ctx('SA'), () => svc.submit('doc-1', doctorDto));
    expect(stored[0]).toMatchObject({ market_id: 'EG', operator_id: 'op-eg-profile' });
  });

  it('doctor submit falls back to the request context when the profile has no market', async () => {
    const { svc, stored } = doctorSvc({ ...approvedDoctor });
    await runWithMarketContext(ctx('EG'), () => svc.submit('doc-1', doctorDto));
    expect(stored[0]).toMatchObject({ market_id: 'EG', operator_id: 'op-eg' });
  });

  it('doctor submit without profile market or context stays unstamped (launch legacy)', async () => {
    const { svc, stored } = doctorSvc({ ...approvedDoctor });
    await svc.submit('doc-1', doctorDto);
    expect(stored[0].market_id).toBeUndefined();
  });

  it('articles service update stamps an unstamped legacy article once, never re-homes', async () => {
    const make = (existing: any) => {
      const svc: any = Object.create(ArticlesService.prototype);
      const calls: any[] = [];
      svc.model = {
        findOne: jest.fn(() => ({ lean: jest.fn(async () => existing) })),
        findOneAndUpdate: jest.fn(async (_q: any, u: any) => { calls.push(u); return { id: 'a1' }; }),
      };
      svc.events = { emit: jest.fn() };
      return { svc, calls };
    };
    const legacy = make({ id: 'a1' });
    await runWithMarketContext(ctx('EG'), () => legacy.svc.update('a1', { title_ar: 'محدّث' }));
    expect(legacy.calls[0].$set).toMatchObject({ market_id: 'EG', operator_id: 'op-eg' });

    const stamped = make({ id: 'a1', market_id: 'SA', operator_id: 'op-sa' });
    await runWithMarketContext(ctx('EG'), () => stamped.svc.update('a1', { title_ar: 'محدّث' }));
    expect(stamped.calls[0].$set.market_id).toBeUndefined();
  });

  it('articles joins the market backfill / scoped collection set', () => {
    expect(MARKET_BACKFILL_COLLECTIONS).toContain('articles');
    expect(new Set(MARKET_BACKFILL_COLLECTIONS).size).toBe(MARKET_BACKFILL_COLLECTIONS.length);
  });
});
