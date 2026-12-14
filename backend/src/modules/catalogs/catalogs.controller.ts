import { Body, Controller, Delete, Get, Param, NotFoundException, Post, Put, Query, UseGuards, UseInterceptors, BadRequestException } from '@nestjs/common';
import { StripInternalReviewFieldsInterceptor } from '../../common/strip-internal-fields';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { Public, JwtAuthGuard, Roles } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { RedisCacheInterceptor } from '../../common/redis-cache.interceptor';
import { PublicCache } from '../../common/public-cache.decorator';
import { CATALOG_COLLECTIONS } from './catalog-collections';
import { toPublicMedicine } from '../medicines/public-medicine';
import { toPublicCatalogRow } from './public-catalog-row';
import { familyLabel, type CatalogueFamily } from '../markets/catalogue/family-labels';
import { applyCatalogueMarketScope, applyStampedMarketFilter, resolveCatalogueContextScopeFromDb } from '../markets/catalogue/catalogue-market-scope';
import type { CatalogueKind } from '../markets/catalogue/catalogue-registration.schema';
import { currentMarketContext } from '../markets/market-context';
import { IsBoolean, IsDefined, IsNumber, IsOptional, IsString } from 'class-validator';

import { Permission, RequirePermissions } from '../../common/permissions';
export class SpecialtyUpsertDto {
  @IsOptional() @IsString() code?: string;
  @IsDefined() @IsString() name_ar!: string;
  @IsOptional() @IsString() name_en?: string;
  @IsOptional() @IsNumber() sort?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

/**
 * Unified catalogs — SINGLE READ PATH for every app and every call site:
 * - insurance: live DB (insurance_companies + insurance_networks with tiers),
 *   managed via admin insurance-companies page.
 * - labs: live DB (labservices), managed via admin catalog-manager.
 * - radiology: live DB (radiologyservices), managed via admin catalog-manager.
 * - nursing: live DB (nursing_catalog), managed via admin catalog-manager.
 * - specialties: live DB (specialties collection).
 * Static JSON files are fallback only (used when DB is empty, e.g. fresh dev).
 * Admin add/remove in the dashboard writes to DB → visible everywhere instantly.
 */
const DB_COLLECTIONS: Record<string, string> = {
  labs: CATALOG_COLLECTIONS.lab_services,
  radiology: CATALOG_COLLECTIONS.radiology_services,
  nursing: CATALOG_COLLECTIONS.nursing_services,
  specialties: 'specialties',
};

const CATALOGS = ['insurance', 'labs', 'radiology', 'nursing', 'specialties', 'medicines'] as const;

/**
 * Market isolation for the unified public catalogue (same class as the home /
 * care / doctors / offers market-scope slices): this was the last public read
 * answering every market's catalogue on every surface — the family_label was
 * already market-scoped (EG-7, varyMarket cache), the ROWS were not.
 * - Concept branches (medicines/labs/radiology/nursing/specialties) are global
 *   rows; what a market offers is the registration layer, so the read is
 *   restricted to the request market's offered concept ids
 *   (`resolveCatalogueContextScopeFromDb` + `applyCatalogueMarketScope`):
 *   empty launch (SA) registrations = not configured, legacy unscoped so
 *   correct-market rows never vanish; empty non-launch = offers nothing yet,
 *   scoped to empty (this endpoint's existing empty answer,
 *   `catalog_unavailable`) — a new market never inherits the Saudi catalogue.
 * - Insurance companies/networks are market-STAMPED collections
 *   (market-backfill.ts): non-launch matches its stamp exactly (unstamped is
 *   never Egypt's), launch keeps unstamped legacy rows, another market's
 *   stamped network never rides along as a plan.
 * No request context (jobs/scripts/bare specs) keeps today's global read,
 * exactly as the other scoped families do. Admin specialties stay global.
 */
const CATALOGUE_KIND_BY_TYPE: Record<string, CatalogueKind> = {
  medicines: 'medicine',
  labs: 'lab_test',
  radiology: 'radiology_service',
  nursing: 'nursing_service',
  specialties: 'specialty',
};

@Controller('catalogs')
@UseInterceptors(RedisCacheInterceptor, StripInternalReviewFieldsInterceptor)
export class CatalogsController {
  constructor(@InjectConnection() private readonly conn: Connection) {}

  // 14.7: reference catalogues are anonymous (both languages in one body), so they keep the
  // Redis/edge cache they had before the per-route policy — keyed by resolved market (varyMarket),
  // because both the family labels and now the rows themselves are market-scoped.
  @Public()
  @PublicCache(300, ['catalogs'], { varyMarket: true }) // family_label is market-scoped (EG-7): the shared cache must key by resolved market, never serve EG labels to SA
  @Get(':type')
  async getCatalog(@Param('type') type: string, @Query('sort') sort?: string) {
    if (!CATALOGS.includes(type as any)) throw new NotFoundException('catalog_not_found');
    if (type === 'insurance') return this.insuranceCatalog();
    if (type === 'medicines') return this.medicinesCatalog();
    return this.dbCatalog(type, DB_COLLECTIONS[type], sort);
  }

  private async medicinesCatalog() {
    // P5.1: medicines read ONLY the canonical medicines collection through the
    // same governance gate as the public catalog (no static fallback).
    const filter: Record<string, any> = {
      is_deleted: { $ne: true },
      public_eligibility: true,
      indexing_eligibility: true,
      medical_review_status: 'approved',
    };
    applyCatalogueMarketScope(filter, await resolveCatalogueContextScopeFromDb(this.conn as never, 'medicine'));
    const rows = await this.conn.collection(CATALOG_COLLECTIONS.medicines)
      .find(filter as any)
      .limit(2000).toArray().catch(() => []);
    if (!rows.length) throw new NotFoundException('catalog_unavailable');
    return (rows as any[]).map(({ _id, ...r }: any) => ({
      code: r.barcode || r.id,
      name_ar: r.name_ar,
      name_en: r.name_en,
      image_url: (Array.isArray(r.images) && r.images[0]) || r.image || null,
      is_active: true,
      // Issue 1555: public fields only, never the governance, audit or stock fields of the record.
      ...toPublicMedicine(r),
      // EG-7: the pharmacy category family label for THIS market (missing = nulls; the row keeps its raw category)
      family_label: familyLabel('pharma_category', r.category),
    }));
  }

  private async dbCatalog(type: string, collection: string, sort?: string) {
    // P5.1: DB is the single source of truth — no static fallback.
    // Boot seeds (CatalogsSeedService, insert-only) populate fresh envs.
    const filter: Record<string, any> = { $or: [{ is_active: true }, { active: { $ne: false } }, { is_active: { $exists: false } }], is_deleted: { $ne: true } };
    applyCatalogueMarketScope(filter, await resolveCatalogueContextScopeFromDb(this.conn as never, CATALOGUE_KIND_BY_TYPE[type]));
    const rows = await this.conn.collection(collection)
      .find(filter as any)
      .limit(500).toArray().catch(() => []);
    const live = (rows as any[]).filter((r: any) => r.is_active !== false && r.active !== false);
    if (!live.length) throw new NotFoundException('catalog_unavailable');
    // labs, radiology and nursing: the smart ranking is the default order (rank_score, then the editorial popularity); `?sort=popularity` keeps the old one
    if (['labs', 'radiology', 'nursing'].includes(type)) {
      const score = (r: any) => (sort === 'popularity' ? 0 : Number(r.rank_score) || 0);
      live.sort((a: any, b: any) => score(b) - score(a) || (Number(b.popularity) || 0) - (Number(a.popularity) || 0));
    }
    return live.map((r: any) => ({
      code: r.short_code || r.code || r.id,
      // P5.1: canonical per-collection name fields first (labs use test_name_*).
      name_ar: r.test_name_ar || r.name_ar || r.name,
      name_en: r.test_name_en || r.name_en || r.name,
      is_active: true,
      // public fields only: never the audit, soft-delete or machine-edit fields of the record (toPublicCatalogRow)
      ...toPublicCatalogRow(r),
      // The stored picture or none. This used to invent `https://cdn.nabd.plus/<type>/<code>.png`, a file that was never uploaded: on production
      // all 83 lab, 25 radiology and 15 nursing addresses it made answered 404 (QA 2026-10-26). From `null` the client draws its own icon.
      image_url: (typeof r.image_url === 'string' && r.image_url.trim()) || null,
      // EG-7: family label for THIS market (specialty / lab category / radiology modality / nursing category);
      // an unlabelled family resolves source:'missing' with nulls — never an invented term
      family_label: familyLabel(
        ({ specialties: 'specialty', labs: 'lab_category', radiology: 'radiology_modality', nursing: 'nursing_category' } as Record<string, CatalogueFamily>)[type],
        type === 'specialties' ? r.code : type === 'radiology' ? r.modality : r.category,
      ),
    }));
  }

  private async insuranceCatalog() {
    // P5.1: DB-only (companies + networks); empty → 404, never static.
    const marketId = currentMarketContext()?.market_id;
    const companyFilter: Record<string, any> = { is_active: true };
    const networkFilter: Record<string, any> = { catalog_status: { $ne: 'retired' } };
    if (marketId) {
      applyStampedMarketFilter(companyFilter, marketId);
      applyStampedMarketFilter(networkFilter, marketId);
    }
    const [companies, networks] = await Promise.all([
      this.conn.collection(CATALOG_COLLECTIONS.insurance_companies).find(companyFilter).sort({ name_en: 1 }).toArray().catch(() => []),
      this.conn.collection('insurance_networks').find(networkFilter).toArray().catch(() => []),
    ]);
    if (!companies.length) throw new NotFoundException('catalog_unavailable');
    const byCompany = new Map<string, any[]>();
    for (const n of networks as any[]) {
      const arr = byCompany.get(n.company_id) || [];
      arr.push(n);
      byCompany.set(n.company_id, arr);
    }
    return (companies as any[]).map((c: any) => ({
      code: c.code,
      name_ar: c.name_ar,
      name_en: c.name_en,
      // CAT F4: no fabricated CDN URL — a company without a stored logo has no
      // image (null), never a guessed cdn.nabd.plus path that 404s.
      image_url: c.logo_url || c.image_url || null,
      is_active: c.is_active !== false,
      plans: (byCompany.get(c.id) || []).sort((a: any, b: any) => (a.tier_level || 0) - (b.tier_level || 0)).map(toPublicCatalogRow),
    }));
  }

  // P6.x-2: admin-managed reference specialties (public list hides inactive).
  @RequirePermissions(Permission.CATALOG_READ)
  @Get('admin/specialties')
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.ADMIN)
  async specialtiesAdmin(): Promise<any[]> {
    return this.conn.collection('specialties').find({}).sort({ sort: 1 }).limit(500).toArray();
  }

  @RequirePermissions(Permission.CATALOG_UPDATE)
  @Post('admin/specialties')
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.ADMIN)
  async upsertSpecialty(@Body() b: SpecialtyUpsertDto) {
    if (!b?.name_ar?.trim()) throw new BadRequestException('name_ar_required');
    // Arabic-only names slug to dashes: they would all share one code and overwrite each other.
    const code = String(b.code || b.name_en || '').trim().toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean).join('-').slice(0, 80)
      || `sp-${require('crypto').createHash('sha1').update(b.name_ar.trim()).digest('hex').slice(0, 10)}`;
    const doc = {
      id: `spec-${code}`,
      code,
      name_ar: b.name_ar.trim().slice(0, 200),
      name_en: (b.name_en || b.name_ar).trim().slice(0, 200),
      sort: Number.isFinite(b.sort) ? b.sort : 0,
      active: b.active !== false,
      updated_at: new Date(),
    };
    await this.conn.collection('specialties').updateOne({ code }, { $set: doc }, { upsert: true });
    return doc;
  }

  @RequirePermissions(Permission.CATALOG_DELETE_RESTORE)
  @Delete('admin/specialties/:code')
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.ADMIN)
  async deleteSpecialty(@Param('code') code: string) {
    await this.conn.collection('specialties').updateOne({ code: { $eq: code } }, { $set: { active: false } });
    return { ok: true };
  }
}
