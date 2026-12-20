/**
 * M6 / SEO-2: articles module — public reading endpoints + admin CMS.
 * Public list/detail serve ONLY published articles (soft-delete aware).
 */
import { CreateDto, UpdateDto } from './articles.dto';
import { DoctorArticlesController, DoctorArticlesService, RejectDoctorArticleDto } from './doctor-articles.controller';
import {
  BadRequestException, Body, Controller, Delete, Get, Injectable, Module,
  NotFoundException, Optional, Param, Patch, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { InjectConnection, InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { v4 as uuidv4 } from 'uuid';
import { JwtAuthGuard, Public, Roles, CurrentUser, SelfService } from '../../common/auth.guard';
import { RequireIdempotency } from '../../common/idempotency.interceptor';
import { UserRole } from '../../common/enums';
import { Article, ArticleSchema } from '../../schemas/article.schema';
import { buildSlug, slugify, escapeRegex } from '../../common/slug.util';

import { Permission, RequirePermissions } from '../../common/permissions';
import { currentMarketContext } from '../markets/market-context';
import { applyStampedMarketFilter } from '../markets/catalogue/catalogue-market-scope';
// R4-2: explicit allowlist for article updates (mirrors UpdateDto keys;
// id/slug/status are never writable through this path).
const ARTICLE_UPDATE_FIELDS = [
  'title_ar', 'title_en', 'excerpt_ar', 'excerpt_en', 'body_ar', 'body_en',
  'category', 'tags', 'cover_image', 'author_name', 'author_title',
  'seo_description_ar', 'seo_description_en', 'pregnancy_week',
  // P13-R15: trust fields are editable, status/ai lineage are not.
  'reviewer_name', 'reviewer_credentials', 'references', 'ai_generated',
];

@Injectable()
export class ArticlesService {
  constructor(
    @InjectModel(Article.name) private model: Model<any>,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /** SEO: every article change pings its six localized URLs (SeoIndexingListener). */
  private changed<T>(id: string | undefined, result: T): T {
    if (id) this.events?.emit('article.changed', { id });
    return result;
  }

  /**
   * Public article reads are market-scoped (content is per market + locale).
   * An unstamped row is launch-market legacy under the stamped-family
   * rules (the backfill stamps it SA explicitly): SA keeps it, a
   * non-launch market matches its stamp exactly and never inherits the
   * Saudi catalogue of articles. No request context (jobs/scripts/bare
   * specs) keeps today's global read. Admin CMS reads stay global.
   */
  private publicFilter(extra: Record<string, any> = {}): any {
    const filter: any = { status: 'PUBLISHED', is_deleted: { $ne: true }, ...extra };
    const ctx = currentMarketContext();
    if (ctx) applyStampedMarketFilter(filter, ctx.market_id);
    return filter;
  }

  list(query: any) {
    const { category, q, tag, limit = '20', page = '1' } = query;
    const filter: any = this.publicFilter();
    if (category) filter.category = { $eq: String(category) };
    // ?tag=sleep: the articles carrying that tag (the sleep screen's advice, decision B8). Compared as a plain string.
    if (typeof tag === 'string' && tag) filter.tags = { $eq: String(tag) };
    if (q) {
      const re = new RegExp(escapeRegex(String(q)), 'i');
      filter.$or = [{ title_ar: re }, { title_en: re }, { tags: { $eq: String(q) } }];
    }
    const lim = Math.min(Number(limit) || 20, 50);
    const skip = (Math.max(Number(page) || 1, 1) - 1) * lim;
    return this.model
      .find(filter, { _id: 0, __v: 0, body_ar: 0, body_en: 0, market_id: 0 })
      .sort({ published_at: -1 }).skip(skip).limit(lim).lean();
  }

  categories() {
    return this.model.distinct('category', this.publicFilter());
  }

  async bySlug(slug: string) {
    const doc: any = await this.model.findOne(this.publicFilter({ slug: { $eq: String(slug) } }), { _id: 0, __v: 0, market_id: 0 }).lean();
    if (!doc) throw new NotFoundException('article not found');
    this.model.updateOne({ id: doc.id }, { $inc: { views: 1 } }).exec().catch(() => null);
    return doc;
  }

  async publishedById(id: string) {
    const article: any = await this.model.findOne(this.publicFilter({ id: { $eq: String(id) } }), { id: 1 }).lean();
    if (!article) throw new NotFoundException('article_not_found');
    return article;
  }

  async create(body: any) {
    const slug = buildSlug(body.title_ar || body.title_en || 'article', require('crypto').randomUUID());
    const doc: any = await this.model.create({
      title_ar: body.title_ar,
      title_en: body.title_en,
      excerpt_ar: body.excerpt_ar,
      excerpt_en: body.excerpt_en,
      body_ar: body.body_ar,
      body_en: body.body_en,
      category: body.category,
      tags: body.tags || [],
      cover_image: body.cover_image,
      author_name: body.author_name,
      author_title: body.author_title,
      reviewer_name: body.reviewer_name,
      reviewer_credentials: body.reviewer_credentials,
      references: Array.isArray(body.references)
        ? body.references.filter((r: any) => r && typeof r.label === 'string' && typeof r.url === 'string').slice(0, 20)
        : undefined,
      ai_generated: body.ai_generated === true,
      seo_description_ar: body.seo_description_ar,
      seo_description_en: body.seo_description_en,
      pregnancy_week: body.pregnancy_week,
      slug,
      status: 'DRAFT',
      // Stamp the creating request's market so new correct-market content
      // is visible on its own surface under the scoped public reads; no
      // context leaves the row unstamped (launch-market legacy), as today.
      ...(currentMarketContext() ? { market_id: currentMarketContext()!.market_id } : {}),
    });
    return this.changed(doc?.id, doc);
  }

  async update(id: string, body: any) {
    // R4-2: build $set from explicit allowlisted keys (no whole-object spread).
    const patch: Record<string, any> = Object.fromEntries(
      Object.entries(body || {}).filter(([key, value]) => ARTICLE_UPDATE_FIELDS.includes(key) && value !== undefined),
    );
    // Legacy stamp-once (mirrors the admin CMS upsert): an unstamped article
    // edited in a market context takes that market; a stamped article is
    // never re-homed by an edit from another market.
    const ctx = currentMarketContext();
    if (ctx) {
      const existing: any = await this.model.findOne({ id: { $eq: id } }, { market_id: 1, operator_id: 1 }).lean();
      if (existing && !existing.market_id) {
        patch.market_id = ctx.market_id;
        if (!existing.operator_id) patch.operator_id = ctx.operator_id;
      }
    }
    return this.model.findOneAndUpdate({ id: { $eq: id } }, { $set: patch }, { new: true }).then((r) => this.changed(id, r));
  }

  async publish(id: string) {
    // P13-R15: medical content trust gate. Every published page shows an
    // author; AI-generated drafts additionally need a named, credentialed
    // human reviewer (reviewed_at is stamped here, not by the client).
    const doc: any = await this.model.findOne({ id }).lean();
    if (!doc) throw new NotFoundException('article not found');
    if (!doc.author_name || !String(doc.author_name).trim()) throw new BadRequestException('author_required');
    const set: any = { status: 'PUBLISHED', published_at: new Date() };
    if (doc.ai_generated === true) {
      if (!doc.reviewer_name || !String(doc.reviewer_name).trim() ||
          !doc.reviewer_credentials || !String(doc.reviewer_credentials).trim()) {
        throw new BadRequestException('human_review_required');
      }
      set.reviewed_at = new Date();
    } else if (doc.reviewer_name) {
      set.reviewed_at = doc.reviewed_at || new Date();
    }
    return this.model.findOneAndUpdate({ id }, { $set: set }, { new: true }).then((r) => this.changed(id, r));
  }

  unpublish(id: string) {
    return this.model.findOneAndUpdate({ id }, { $set: { status: 'DRAFT' } }, { new: true }).then((r) => this.changed(id, r));
  }

  remove(id: string) {
    return this.model.findOneAndUpdate({ id }, { $set: { is_deleted: true } }, { new: true }).then((r) => this.changed(id, r));
  }

  /** Admin list; `status` (e.g. IN_REVIEW for doctor articles waiting for review) narrows it. */
  async adminList(status?: string) {
    const filter: any = { is_deleted: { $ne: true } };
    if (typeof status === 'string' && ADMIN_STATUSES.includes(status)) filter.status = { $eq: status };
    const rows = await this.model.find(filter, { _id: 0, __v: 0, body_ar: 0, body_en: 0, market_id: 0 }).sort({ createdAt: -1 }).limit(200).lean();
    return this.withDoctorNames(rows as any[]);
  }

  /** Adds author.doctor_name (the public profile name) next to author.doctor_id for the admin review. */
  private async withDoctorNames<T extends { author?: { doctor_id?: unknown } }>(rows: T[]): Promise<T[]> {
    const ids = [...new Set(rows.map((r) => r?.author?.doctor_id).filter((v): v is string => typeof v === 'string' && v !== ''))];
    if (!ids.length) return rows;
    const profiles: any[] = await this.model.db.collection('provider_profiles')
      .find({ id: { $in: ids } }, { projection: { _id: 0, id: 1, name_ar: 1, name_en: 1 } }).toArray();
    const names = new Map(profiles.map((p) => [p.id, p.name_ar || p.name_en || null]));
    return rows.map((r) => {
      const id = r?.author?.doctor_id;
      return typeof id === 'string' && names.get(id) ? { ...r, author: { ...r.author, doctor_name: names.get(id) } } : r;
    });
  }

  /** One article with its full text, so the admin reads a doctor's article before approving it. */
  async adminOne(id: string) {
    const doc = await this.model.findOne({ id: { $eq: String(id) }, is_deleted: { $ne: true } }, { _id: 0, __v: 0 }).lean();
    if (!doc) throw new NotFoundException('article_not_found');
    return (await this.withDoctorNames([doc as any]))[0];
  }
}

const ADMIN_STATUSES = ['DRAFT', 'IN_REVIEW', 'PUBLISHED', 'REJECTED'];

// ── Public endpoints (crawlable content) ───────────────────────────────────
@Controller('articles')
export class ArticlesPublicController {
  constructor(private svc: ArticlesService) {}

  @Public() @Get() list(@Query() q: any) { return this.svc.list(q); }
  @Public() @Get('categories') cats() { return this.svc.categories(); }
  @Public() @Get(':slug') one(@Param('slug') slug: string) { return this.svc.bySlug(slug); }
}

// ── Admin CMS endpoints ────────────────────────────────────────────────────
@Controller('admin/articles')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
export class ArticlesAdminController {
  constructor(private svc: ArticlesService, private doctorSvc: DoctorArticlesService) {}

  @RequirePermissions(Permission.CMS_EDIT)
  @Get() list(@Query('status') status?: string) { return this.svc.adminList(status); }
  @RequirePermissions(Permission.CMS_EDIT)
  @Get(':id') one(@Param('id') id: string) { return this.svc.adminOne(id); }
  @RequirePermissions(Permission.CMS_EDIT)
  @Post() create(@Body() body: CreateDto) { return this.svc.create(body); }
  @RequirePermissions(Permission.CMS_EDIT)
  @Patch(':id') update(@Param('id') id: string, @Body() body: UpdateDto) { return this.svc.update(id, body); }
  @RequirePermissions(Permission.CMS_EDIT)
  @Post(':id/publish') publish(@Param('id') id: string) { return this.svc.publish(id); }
  @RequirePermissions(Permission.CMS_EDIT)
  @Post(':id/unpublish') unpublish(@Param('id') id: string) { return this.svc.unpublish(id); }
  @RequirePermissions(Permission.CMS_EDIT)
  @Delete(':id') remove(@Param('id') id: string) { return this.svc.remove(id); }

  /** D-1: approve a doctor-submitted article (re-checks prescription brands first). */
  @RequirePermissions(Permission.CMS_EDIT)
  @Post(':id/approve') approve(@Param('id') id: string) { return this.doctorSvc.approve(id); }

  /** D-1: reject a doctor-submitted article with a reason. */
  @RequirePermissions(Permission.CMS_EDIT)
  @Post(':id/reject') reject(@Param('id') id: string, @Body() body: RejectDoctorArticleDto) {
    return this.doctorSvc.reject(id, body?.reason);
  }
}

// ── Contract bookmarks (authenticated, owner-scoped and idempotent) ────────
@Controller('articles')
@SelfService()
@UseGuards(JwtAuthGuard)
export class ArticleBookmarkContractController {
  constructor(@InjectConnection() private conn: Connection, private svc: ArticlesService) {}
  private get col() { return this.conn.db.collection('article_bookmarks'); }

  @Post(':id/bookmark')
  @RequireIdempotency()
  async add(@CurrentUser() user: any, @Param('id') id: string) {
    const article = await this.svc.publishedById(id);
    await this.col.updateOne(
      { user_id: user?.id, article_id: article.id },
      { $setOnInsert: { id: uuidv4(), user_id: user?.id, article_id: article.id, createdAt: new Date() } },
      { upsert: true },
    );
    return { bookmarked: true };
  }

  @Delete(':id/bookmark')
  @RequireIdempotency()
  async remove(@CurrentUser() user: any, @Param('id') id: string) {
    const article = await this.svc.publishedById(id);
    await this.col.deleteOne({ user_id: user?.id, article_id: article.id });
    return { bookmarked: false };
  }
}

// ── Patient bookmarks (authenticated) ─────────────────────────────────────
@Controller('articles/bookmarks')
@SelfService()
@UseGuards(JwtAuthGuard)
export class ArticleBookmarksController {
  constructor(@InjectConnection() private conn: Connection, private svc: ArticlesService) {}

  private get col() { return this.conn.db.collection('article_bookmarks'); }

  /** GET /articles/bookmarks/mine — my saved articles (full article docs) */
  @Get('mine')
  async mine(@Req() req: any) {
    const rows = await this.col.find({ user_id: req.user?.id }).sort({ createdAt: -1 }).limit(100).toArray();
    const ids = rows.map((r: any) => r.article_id);
    return (this.svc as any).model
      .find({ id: { $in: ids }, status: 'PUBLISHED', is_deleted: { $ne: true } }, { _id: 0, __v: 0, body_ar: 0, body_en: 0 })
      .lean();
  }

  /** GET /articles/bookmarks/:slug/status — is this article bookmarked by me? */
  @Get(':slug/status')
  async status(@Req() req: any, @Param('slug') slug: string) {
    const article: any = await (this.svc as any).model.findOne({ slug, status: 'PUBLISHED', is_deleted: { $ne: true } }, { id: 1 }).lean();
    if (!article) throw new NotFoundException('article not found');
    const row = await this.col.findOne({ user_id: req.user?.id, article_id: article.id });
    return { bookmarked: !!row };
  }

  /** POST /articles/bookmarks/:slug/toggle — add/remove bookmark */
  @Post(':slug/toggle')
  async toggle(@Req() req: any, @Param('slug') slug: string) {
    const article: any = await (this.svc as any).model.findOne({ slug, status: 'PUBLISHED', is_deleted: { $ne: true } }, { id: 1 }).lean();
    if (!article) throw new NotFoundException('article not found');
    const existing = await this.col.findOne({ user_id: req.user?.id, article_id: article.id });
    if (existing) {
      await this.col.deleteOne({ id: existing.id });
      return { bookmarked: false };
    }
    await this.col.insertOne({ id: uuidv4(), user_id: req.user?.id, article_id: article.id, createdAt: new Date() } as any);
    return { bookmarked: true };
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: Article.name, schema: ArticleSchema }])],
  controllers: [ArticlesPublicController, ArticlesAdminController, DoctorArticlesController, ArticleBookmarkContractController, ArticleBookmarksController],
  providers: [ArticlesService, DoctorArticlesService],
  exports: [ArticlesService],
})
export class ArticlesModule {}
