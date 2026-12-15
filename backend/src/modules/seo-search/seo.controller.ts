import { JwtAuthGuard, Roles, Public } from '../../common/auth.guard';
import { PublicCache } from '../../common/public-cache.decorator';
import { UseGuards } from '@nestjs/common';
import { Controller, Get, Post, Body, Param, Query, NotFoundException, Header, Res, UseInterceptors } from '@nestjs/common';
import { RedisCacheInterceptor } from '../../common/redis-cache.interceptor';
import { StripInternalReviewFieldsInterceptor } from '../../common/strip-internal-fields'; // SEC-6, recomposed overnight prep
import { Response } from 'express';
import { SeoService } from './seo.service';
import { toPublicMedicine } from '../medicines/public-medicine';
import { SubmitIndexNowDto } from './seo.dto';
import { IndexNowService } from './indexnow.service';
import { UserRole } from '../../common/enums';

import { Permission, RequirePermissions } from '../../common/permissions';
/**
 * Public SEO endpoints — slug resolution, meta tag generation,
 * sitemap.xml + robots.txt for search engine discovery.
 */
@UseGuards(JwtAuthGuard)
// SEC-6 DS-03: the deleted articles SeoController carried the strip interceptor; the surviving
// handler must carry it too or internal review fields reach public seo/resolve responses.
@Controller('seo')
@UseInterceptors(RedisCacheInterceptor, StripInternalReviewFieldsInterceptor)
export class SeoController {
  constructor(
    private readonly svc: SeoService,
    private readonly indexNowSvc: IndexNowService,
  ) {}

  /** Resolve a slug to its entity (R69: renamed slugs 301 to canonical). */
  @Public()
  @Get('resolve/:type/:slug')
  async resolve(@Param('type') type: string, @Param('slug') slug: string, @Res({ passthrough: true }) res: Response) {
    const entity: any = await this.svc.resolve(type, slug);
    if (!entity) throw new NotFoundException('Entity not found');
    if (entity._moved_from) {
      const { _moved_from, ...rest } = entity;
      const path = type === 'doctor' ? `/doctor/${entity.slug || ''}` : type === 'pharmacy' ? `/pharmacy/${entity.slug || ''}` : type === 'facility' ? `/facility/${entity.slug || ''}` : `/s/${type}/${entity.slug || ''}`;
      res.status(301).setHeader('Location', `https://nabd.plus/ar${path}`);
      const moved = { ...rest, moved_from: _moved_from, canonical_path: `/ar${path}` };
      return type === 'medicine' ? toPublicMedicine(moved) : moved;
    }
    // Issue 1555: a medicine leaves this public route with public fields only.
    return type === 'medicine' ? toPublicMedicine(entity) : entity;
  }

  /** Get meta tags JSON. */
  @Public()
  @Get('meta/:type/:slug')
  async meta(@Param('type') type: string, @Param('slug') slug: string) {
    return this.svc.meta(type, slug);
  }

  /** Build a sluggable URL for an entity. */
  @Public()
  @Get('build/:type/:id')
  async build(@Param('type') type: string, @Param('id') id: string) {
    return this.svc.buildShareLink(type, id);
  }

  /**
   * Auto-generated sitemap.xml — Google/Bing crawl this to discover
   * every medicine, doctor, lab service, home-care service and facility.
   */
  @Public()
  @PublicCache(3600, ['seo', 'sitemap'], { varyMarket: true })
  @Get('sitemap.xml')
  async sitemap(@Res() res: Response, @Query('market') market?: string) {
    const xml = await this.svc.sitemap(market);
    if (xml === null) return this.closedDocument(res);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600'); // 1h cache
    res.setHeader('Vary', 'Accept-Encoding, X-Market');
    res.send(xml);
  }

  /**
   * llms.txt — structured overview for AI search engines (llmstxt.org),
   * generated from live catalogue data.
   */
  @Public()
  @PublicCache(3600, ['seo'], { varyMarket: true })
  @Get('llms.txt')
  async llmsTxt(@Res() res: Response, @Query('market') market?: string) {
    const txt = await this.svc.llmsTxt(market);
    if (txt === null) return this.closedDocument(res);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Vary', 'Accept-Encoding, X-Market');
    res.send(txt);
  }

  /**
   * robots.txt — references the sitemap so crawlers can discover everything.
   */
  @Public()
  @PublicCache(86400, ['seo'], { varyMarket: true })
  @Get('robots.txt')
  async robots(@Res() res: Response, @Query('market') market?: string) {
    const txt = await this.svc.robots(market);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400'); // 24h cache
    res.setHeader('Vary', 'Accept-Encoding, X-Market');
    res.send(txt);
  }

  /** EG-9: a draft/unknown market has no sitemap/llms document (404 + noindex). */
  private closedDocument(res: Response): void {
    res.setHeader('X-Robots-Tag', 'noindex');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    if (typeof (res as any).status === 'function') (res as any).status(404);
    res.send('Not found');
  }

  /**
   * IndexNow key verification file: search engines request this to verify domain ownership.
   */
  @Public()
  @PublicCache(86400, ['seo'])
  @Get('indexnow-key.txt')
  async indexNowKey(@Res() res: Response) {
    const key = this.indexNowSvc.getKey();
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(key);
  }

  /**
   * Trigger on-demand or batch IndexNow submission for updated URLs.
   */
  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.SEO_CONTROL)
  @Post('indexnow/submit')
  async submitIndexNow(@Body() body: SubmitIndexNowDto) {
    return this.indexNowSvc.submitUrls(body.urls);
  }

  /**
   * Audit recent IndexNow submissions.
   */
  // B14: same declaration as the submit route above; submission history is admin SEO control data,
  // not an any-authenticated read.
  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.SEO_CONTROL)
  @Get('indexnow/submissions')
  async getIndexNowSubmissions() {
    return this.indexNowSvc.getRecentSubmissions();
  }
}
