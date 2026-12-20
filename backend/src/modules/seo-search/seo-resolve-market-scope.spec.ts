import { SeoService } from './seo.service';
import { runWithMarketContext, type MarketContext } from '../markets/market-context';

/**
 * Market scope for the per-entity SEO doors (resolve/meta/build).
 * The sitemap family scopes by feed market, but resolve/meta/build
 * answered by slug/id alone: an Egypt surface resolved Saudi doctors
 * and medicines with SAR price claims, ar_SA locale and the launch
 * canonical, and the launch surface resolved an Egypt-stamped doctor.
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

function matches(doc: any, filter: any): boolean {
  return Object.entries(filter).every(([k, v]: [string, any]) => {
    if (k === '$or') return v.some((sub: any) => matches(doc, sub));
    if (k === '$and') return v.every((sub: any) => matches(doc, sub));
    if (v instanceof RegExp) return v.test(String(doc[k] ?? ''));
    if (v && typeof v === 'object') {
      if ('$in' in v) return v.$in.map(String).includes(String(doc[k]));
      if ('$ne' in v) return doc[k] !== v.$ne;
      if ('$exists' in v) return (k in doc) === v.$exists;
      if ('$regex' in v) return v.$regex.test(String(doc[k] ?? ''));
      if ('$lte' in v) return doc[k] <= v.$lte;
    }
    return doc[k] === v;
  });
}

const model = (rows: any[]) => ({
  findOne: (filter: any) => ({ lean: async () => rows.find((r) => matches(r, filter)) ?? null }),
});

const governed = { public_eligibility: true, medical_review_status: 'approved', is_deleted: false };
const saDoctor = { ...governed, id: 'doc-sa', slug: 'sa-doctor', type: 'doctor', status: 'active', market_id: 'SA', name_ar: 'طبيب سعودي', consultation_fee: 200 };
const egDoctor = { ...governed, id: 'doc-eg', slug: 'eg-doctor', type: 'doctor', status: 'active', market_id: 'EG', name_ar: 'طبيب مصري', consultation_fee: 300 };
const legacyDoctor = { ...governed, id: 'doc-legacy', slug: 'legacy-doctor', type: 'doctor', status: 'active', name_ar: 'طبيب قديم' };
const med = { ...governed, id: 'med-1', slug: 'panadol', active: true, name_ar: 'بنادول', price: 15 };
const egArticle = { id: 'art-eg', slug: 'eg-article', status: 'PUBLISHED', is_deleted: false, market_id: 'EG', title_ar: 'مقال مصري' };
const globalArticle = { id: 'art-global', slug: 'global-article', status: 'PUBLISHED', is_deleted: false, title_ar: 'مقال عام' };

function service(registrations: any[] = []) {
  const conn: any = {
    collection: (name: string) => ({
      find: (filter: any) => ({
        toArray: async () => (name === 'catalogue_registrations' ? registrations.filter((r) => matches(r, filter)) : []),
      }),
      findOne: async () => null,
    }),
  };
  return new SeoService(
    model([med]) as never,
    model([]) as never,
    model([]) as never,
    model([]) as never,
    model([saDoctor, egDoctor, legacyDoctor]) as never,
    model([egArticle, globalArticle]) as never,
    conn,
  );
}

const reg = (market_id: string) => ({
  kind: 'medicine', market_id, concept_id: 'med-1', status: 'active', effective_from: new Date('2020-01-01'),
});

describe('seo resolve/meta/build market scope', () => {
  it('Egypt surface does not resolve a Saudi doctor; Egypt doctor still resolves', async () => {
    await runWithMarketContext(ctx('EG'), async () => {
      await expect(service().resolve('doctor', 'sa-doctor')).resolves.toBeNull();
      await expect(service().resolve('doctor', 'eg-doctor')).resolves.toMatchObject({ id: 'doc-eg' });
    });
  });

  it('launch surface does not resolve an Egypt doctor; legacy unstamped still resolves', async () => {
    await runWithMarketContext(ctx('SA'), async () => {
      await expect(service().resolve('doctor', 'eg-doctor')).resolves.toBeNull();
      await expect(service().resolve('doctor', 'legacy-doctor')).resolves.toMatchObject({ id: 'doc-legacy' });
      await expect(service().resolve('doctor', 'sa-doctor')).resolves.toMatchObject({ id: 'doc-sa' });
    });
  });

  it('Egypt medicine resolves only when Egypt offers it (registration scope, fail-closed)', async () => {
    await runWithMarketContext(ctx('EG'), async () => {
      await expect(service([]).resolve('medicine', 'panadol')).resolves.toBeNull();
      await expect(service([reg('SA')]).resolve('medicine', 'panadol')).resolves.toBeNull();
      await expect(service([reg('EG')]).resolve('medicine', 'panadol')).resolves.toMatchObject({ id: 'med-1' });
    });
  });

  it('Egypt meta carries no SAR price claim, Egypt origin and ar_EG locale', async () => {
    await runWithMarketContext(ctx('EG'), async () => {
      const m: any = await service([reg('EG')]).meta('medicine', 'panadol');
      expect(m.found).toBe(true);
      expect(m.description).not.toContain('ر.س');
      expect(m.canonical).toContain('https://eg.nabd.plus/');
      expect(m.og.locale).toBe('ar_EG');
    });
  });

  it('launch meta keeps today\'s price claim, origin and locale', async () => {
    await runWithMarketContext(ctx('SA'), async () => {
      const m: any = await service([reg('SA')]).meta('medicine', 'panadol');
      expect(m.found).toBe(true);
      expect(m.description).toContain('ر.س');
      expect(m.og.locale).toBe('ar_SA');
    });
  });

  it('build share link is market-scoped and Egypt origin', async () => {
    await runWithMarketContext(ctx('EG'), async () => {
      await expect(service().buildShareLink('doctor', 'doc-sa')).resolves.toMatchObject({ ok: false });
      const ok: any = await service().buildShareLink('doctor', 'doc-eg');
      expect(ok.ok).toBe(true);
      expect(ok.url).toContain('https://eg.nabd.plus/');
    });
  });

  it('articles: Egypt-stamped excluded on launch, global content answers both', async () => {
    await runWithMarketContext(ctx('SA'), async () => {
      await expect(service().resolve('article', 'eg-article')).resolves.toBeNull();
      await expect(service().resolve('article', 'global-article')).resolves.toMatchObject({ id: 'art-global' });
    });
    await runWithMarketContext(ctx('EG'), async () => {
      await expect(service().resolve('article', 'eg-article')).resolves.toMatchObject({ id: 'art-eg' });
      await expect(service().resolve('article', 'global-article')).resolves.toMatchObject({ id: 'art-global' });
    });
  });

  it('no request context keeps today\'s global read', async () => {
    await expect(service().resolve('doctor', 'sa-doctor')).resolves.toMatchObject({ id: 'doc-sa' });
    await expect(service().resolve('medicine', 'panadol')).resolves.toMatchObject({ id: 'med-1' });
  });
});
