import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { ArticlesService } from './articles.module';
import { Article, ArticleSchema } from '../../schemas/article.schema';
import { PublicContentController } from '../admin/enterprise/admin-governance-controls.controller';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * Public CMS reads are market-scoped. Content is per market + locale, but
 * GET /articles (list/categories/:slug, and the publishedById bookmark gate)
 * carried zero market references and GET /content/home served the single
 * launch-market `primary` curation (banners/sections/deep links) — through a
 * market-blind shared cache key — to every market. `articles` has no
 * backfill stamp yet, so unstamped rows are launch-market legacy under the
 * stamped-family rules (SA keeps them, non-launch matches its stamp exactly);
 * new articles are stamped with the creating request's market so
 * correct-market content is never hidden on its own surface. No request
 * context keeps today's global read; admin CMS reads stay global.
 */
describe('articles + content/home: public CMS market scope', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let svc: ArticlesService;
  const inMarket = <T>(market_id: string, fn: () => Promise<T>) =>
    runWithMarketContext({ market_id } as any, fn);
  const slugs = (rows: any[]) => rows.map((r) => r.slug).sort();

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'articlesms' }).asPromise();
    const model = conn.model(Article.name, ArticleSchema);
    const base = { status: 'PUBLISHED', is_deleted: false, published_at: new Date('2026-12-01') };
    await conn.db!.collection('articles').insertMany([
      { ...base, id: 'a-sa', slug: 'sa-article', title_ar: 'سعودي', category: 'صحة عامة', market_id: 'SA' },
      { ...base, id: 'a-eg', slug: 'eg-article', title_ar: 'مصري', category: 'تغذية', market_id: 'EG' },
      { ...base, id: 'a-legacy', slug: 'legacy-article', title_ar: 'قديم', category: 'صحة عامة' },
      { ...base, id: 'a-eg-draft', slug: 'eg-draft', title_ar: 'مسودة', category: 'تغذية', market_id: 'EG', status: 'DRAFT' },
    ]);
    await conn.db!.collection('home_curation').insertOne({
      key: 'primary', version: 3, updatedAt: new Date('2026-12-01'),
      sections: [{ id: 'hero', type: 'banner', title_ar: 'عرض', position: 0, enabled: true, items: [] }],
    });
    svc = new ArticlesService(model as any);
  });

  afterAll(async () => {
    await conn.close();
    await mongo.stop();
  });

  it('EG context: list/categories see only Egypt-stamped published articles', async () => {
    expect(slugs(await inMarket('EG', () => svc.list({})))).toEqual(['eg-article']);
    expect(await inMarket('EG', () => svc.categories())).toEqual(['تغذية']);
  });

  it('SA context: Saudi + unstamped legacy answer, Egypt never rides along', async () => {
    const rows: any[] = await inMarket('SA', () => svc.list({}));
    expect(slugs(rows)).toEqual(['legacy-article', 'sa-article']);
    expect(rows.every((r) => !('market_id' in r))).toBe(true);
    expect(await inMarket('SA', () => svc.categories())).toEqual(['صحة عامة']);
  });

  it('detail + bookmark gate: cross-market answers not-found, own market answers', async () => {
    await expect(inMarket('EG', () => svc.bySlug('sa-article'))).rejects.toThrow('article not found');
    await expect(inMarket('EG', () => svc.bySlug('legacy-article'))).rejects.toThrow('article not found');
    await expect(inMarket('SA', () => svc.bySlug('eg-article'))).rejects.toThrow('article not found');
    const eg: any = await inMarket('EG', () => svc.bySlug('eg-article'));
    expect(eg.slug).toBe('eg-article');
    expect('market_id' in eg).toBe(false);
    await expect(inMarket('EG', () => svc.publishedById('a-sa'))).rejects.toThrow('article_not_found');
    await expect(inMarket('EG', () => svc.publishedById('a-eg'))).resolves.toMatchObject({ id: 'a-eg' });
  });

  it('create stamps the creating market; the new article then answers on its own surface', async () => {
    const doc: any = await inMarket('EG', () =>
      svc.create({ title_ar: 'جديد مصري', category: 'تغذية', author_name: 'د. اختبار' }));
    expect(doc.market_id).toBe('EG');
    await conn.db!.collection('articles').updateOne({ id: doc.id }, { $set: { status: 'PUBLISHED' } });
    expect(slugs(await inMarket('EG', () => svc.list({})))).toContain(doc.slug);
    expect(slugs(await inMarket('SA', () => svc.list({})))).not.toContain(doc.slug);
  });

  it('GET /content/home: non-launch gets empty curation and never touches the shared cache', async () => {
    const hotCache = { get: jest.fn(async (_k: string, _o: any, fn: any) => fn()) };
    const ctl = new PublicContentController(conn as any, hotCache as any);
    await expect(inMarket('EG', () => ctl.home())).resolves.toEqual({
      key: 'primary', version: 0, sections: [], updatedAt: null,
    });
    expect(hotCache.get).not.toHaveBeenCalled();
    const sa: any = await inMarket('SA', () => ctl.home());
    expect(sa.version).toBe(3);
    expect(sa.sections.map((s: any) => s.id)).toEqual(['hero']);
  });

  it('no request context keeps the global read', async () => {
    expect(slugs(await svc.list({}))).toEqual(
      expect.arrayContaining(['eg-article', 'legacy-article', 'sa-article']));
    const ctl = new PublicContentController(conn as any);
    const home: any = await ctl.home();
    expect(home.sections.map((s: any) => s.id)).toEqual(['hero']);
  });
});
