/**
 * Legal & Compliance Layer — versioned, admin-editable, multi-language policies.
 * legal_policies: version + effective_date + change_log + content_ar/en (EN fallback)
 * legal_acceptances: { user_id, policy_key, version, timestamp, device, ip, platform }
 * finance_config: commissions per service type + per provider + payout rules (DB-driven)
 * Since A-48 a legal_policies row belongs to one market (market_id); reads resolve by the request market.
 */
import { recordAudit } from '../../common/audit-record';
import { Module, Injectable, Controller, Get, Post, Put, Body, Param, Query, Req, UseGuards, BadRequestException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { Request } from 'express';
import { JwtAuthGuard, CurrentUser, Public, Roles, SelfService } from '../../common/auth.guard';
import { LegalEnterpriseService } from './legal-enterprise.service';
import { LegalEnterpriseController } from './legal-enterprise.controller';
import { PROVIDER_ROLES, UserRole } from '../../common/enums';
import { UpdateLegalPolicyDto } from './legal.dto';
import { DEFAULT_COMMISSIONS, DEFAULT_COMMISSION_PERCENT } from '../../common/commission-defaults';
import { createHash } from 'crypto';
import { policySnapshotDoc } from './policy-snapshot';
import { currentMarketContext } from '../markets/market-context';
import { SA_MARKET_ID } from '../markets/sa-market.seed';
import { ProviderAgreementGuard } from './provider-agreement';
import { MarketsModule } from '../markets/markets.module';


import { Permission, RequirePermissions } from '../../common/permissions';
import { StepUp } from '../../common/step-up.guard';
@Injectable()
export class LegalService {
  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly enterprise: LegalEnterpriseService,
  ) {}

  private get policies() { return this.conn.collection('legal_policies'); }

  /** The market this request serves (A-48): the resolved MarketContext, or the launch market for context-less calls (jobs, scripts, internal reads) — the market the pre-A-48 code served for everyone. */
  private requestMarket(): string {
    return currentMarketContext()?.market_id || SA_MARKET_ID;
  }

  /**
   * The market filter for policy rows (A-48, finding F-5 backend half). A row belongs to exactly one market;
   * rows written before the dimension existed carry no market_id and are the launch market's rows (the
   * backfill rule: resolution treats them as SA, and the next admin edit stamps them — see upsertPolicy).
   * Any other market matches only its own rows: a BH request never receives the SA text.
   */
  private marketFilter(market: string): any {
    return market === SA_MARKET_ID
      ? { $or: [{ market_id: market }, { market_id: { $exists: false } }] }
      : { market_id: market };
  }

  /** The policy row for (key, request market), or null. */
  private async findPolicy(key: string): Promise<any> {
    return this.policies.findOne({ key, ...this.marketFilter(this.requestMarket()) });
  }
  private get acceptances() { return this.conn.collection('legal_acceptances'); }
  private get snapshots() { return this.conn.collection('legal_policy_snapshots'); }

  /**
   * The exact text of one version of a policy, kept for good: an edit replaces `legal_policies.content_*`, so without this a
   * signed contract could not show what was read. Written once per (key, version) and never changed.
   */
  async snapshotPolicy(policy: any): Promise<void> {
    if (!policy?.key || !policy?.version) return;
    // A-48: a market-stamped policy snapshots under its market too, so two markets can hold the same key
    // and version with different texts. A legacy policy (no market_id) keeps the exact pre-A-48 key.
    const doc: any = policySnapshotDoc(policy);
    const filter: any = { key: policy.key, version: policy.version };
    if (policy.market_id) { filter.market_id = policy.market_id; doc.market_id = policy.market_id; }
    await this.snapshots.updateOne(filter, { $setOnInsert: doc }, { upsert: true });
  }
  private get financeConfig() { return this.conn.collection('finance_config'); }

  private async ensureFinanceConfig() {
    const existing = await this.financeConfig.findOne({ key: 'commissions' });
    if (!existing) {
      await this.financeConfig.insertOne({ key: 'commissions', ...DEFAULT_COMMISSIONS, updatedAt: new Date() });
    }
  }

  async getPolicy(key: string, lang = 'ar') {
    const p: any = await this.findPolicy(key);
    if (!p) return null;
    // Owner 2026-10-12 (753/796): policies exist in Arabic and English only. An Arabic app or site gets
    // the Arabic text; every other language (en, ur, hi, bn, fil) gets the English text.
    const arabic = lang === 'ar' ? !!p.content_ar : !p.content_en;
    const content = arabic ? p.content_ar : p.content_en;
    return {
      key: p.key,
      market_id: p.market_id ?? SA_MARKET_ID,
      title: arabic ? p.title_ar : p.title_en,
      version: p.version,
      effective_date: p.effective_date,
      last_updated: p.last_updated,
      change_log: p.change_log || [],
      content,
      language: arabic ? 'ar' : 'en',
    };
  }

  async listPolicies(): Promise<any[]> {
    return this.policies.find({ ...this.marketFilter(this.requestMarket()) }, { projection: { _id: 0, market_id: 1, key: 1, title_ar: 1, title_en: 1, version: 1, last_updated: 1, requires_acceptance: 1, applies_to: 1 } }).sort({ key: 1 }).toArray();
  }

  async upsertPolicy(adminId: string, key: string, patch: any) {
    const market = this.requestMarket();
    const existing: any = await this.findPolicy(key);
    const { change_note, major, ...fields } = patch;
    if (!existing) {
      // A new policy must have real content (users may be asked to accept it) and a slug key.
      if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(String(key || ''))) throw new BadRequestException('policy_key_invalid');
      if (!String(fields.content_ar || '').trim()) throw new BadRequestException('policy_content_required');
      const doc = {
        key,
        market_id: market,
        title_ar: fields.title_ar || key,
        title_en: fields.title_en || key,
        version: fields.version || '1.0',
        effective_date: fields.effective_date ? new Date(fields.effective_date) : new Date(),
        last_updated: new Date(),
        change_log: [{ version: fields.version || '1.0', date: new Date(), note: change_note || 'initial', by: adminId }],
        content_ar: fields.content_ar || '',
        content_en: fields.content_en || '',
        requires_acceptance: fields.requires_acceptance ?? true,
        applies_to: fields.applies_to || ['all'],
      };
      await this.policies.insertOne(doc as any);
      await this.snapshotPolicy(doc);
      return { created: true, version: doc.version };
    }
    // D-36: an edit is a minor version (no new acceptance); `major: true` publishes the next major version, which
    // every user it applies to must accept again.
    const [maj, min] = String(existing.version || '1.0').split('.').map(Number);
    const newVersion = major === true ? `${(maj || 1) + 1}.0` : `${maj || 1}.${(min || 0) + 1}`;
    await this.policies.updateOne({ _id: existing._id }, {
      $set: { ...fields, market_id: existing.market_id ?? market, version: newVersion, last_updated: new Date() },
      $push: { change_log: { version: newVersion, date: new Date(), note: change_note || 'update', by: adminId } } as any,
    });
    await this.snapshotPolicy(await this.policies.findOne({ _id: existing._id }));
    await this.enterprise.recordAudit(adminId, 'legal.policy.edit', `legal_policies:${key}`, { version: existing.version, content_len: (existing.content_ar || '').length }, { version: newVersion, patch: fields }, {});
    return { updated: true, version: newVersion };
  }

  async accept(user: any, key: string, req: Request) {
    const policy: any = await this.findPolicy(key);
    if (!policy) throw new BadRequestException('policy_not_found');
    const existing = await this.acceptances.findOne({ user_id: user.id, policy_key: key, version: policy.version });
    if (existing) return { ok: true, already_accepted: true, version: policy.version };
    await this.snapshotPolicy(policy);
    await this.acceptances.insertOne({
      user_id: user.id,
      policy_key: key,
      version: policy.version,
      content_sha256_ar: createHash('sha256').update(String(policy.content_ar || '')).digest('hex'),
      content_sha256_en: createHash('sha256').update(String(policy.content_en || '')).digest('hex'),
      timestamp: new Date(),
      device: (req.headers['x-device-id'] as string) || null,
      ip: (req as any).ip || null,
      platform: (req.headers['x-app-platform'] as string) || (req.headers['user-agent']?.includes('okhttp') ? 'android' : req.headers['user-agent']?.includes('iPhone') ? 'ios' : 'web'),
      user_agent: req.headers['user-agent'] || null,
    });
    // 23.2: consent and policy acceptance are in the audit trail (version, time, device and origin come with the row)
    ProviderAgreementGuard.forget(user.id);
    await recordAudit(this.conn, { action: 'policy_accepted', user_id: user.id, role: user.role, resource_kind: 'legal_policy', resource_id: key, details: { version: policy.version } });
    // Immutable PDF-ready archive with SHA256 (legally traceable)
    const archive = await this.enterprise.snapshotAcceptance(user, policy, {
      ip: (req as any).ip || null,
      device: (req.headers['x-device-id'] as string) || null,
      platform: (req.headers['x-app-platform'] as string) || 'web',
      user_agent: req.headers['user-agent'] || null,
    });
    return { ok: true, accepted: true, version: policy.version, archive_id: archive.archive_id, sha256: archive.sha256, pdf: `/legal/archive/${archive.archive_id}/pdf` };
  }

  async pendingAcceptances(user: any): Promise<any[]> {
    const applicable = await this.policies.find({ requires_acceptance: true, ...this.marketFilter(this.requestMarket()) }, { projection: { key: 1, version: 1, title_ar: 1, title_en: 1, applies_to: 1 } }).toArray();
    const accepted = await this.acceptances.find({ user_id: user.id }, { projection: { policy_key: 1, version: 1 } }).toArray();
    // D-36: an acceptance holds for every minor version of the same major version; a new major asks again.
    const majorOf = (v: unknown) => String(v ?? '1.0').split('.')[0];
    const accMap = new Map(accepted.map((a: any) => [`${a.policy_key}:${majorOf(a.version)}`, true]));
    // D-38: a caller is only asked for their own side's texts ('patient' vs 'provider') plus shared ones.
    const role = String(user?.role || '');
    const side = role === UserRole.PATIENT ? 'patient'
      : (role === 'provider' || user?.scope === 'provider' || PROVIDER_ROLES.includes(role)) ? 'provider' : null;
    const applies = (p: any) => {
      const list = Array.isArray(p?.applies_to) && p.applies_to.length ? p.applies_to : ['all'];
      return list.includes('all') || (side !== null && list.includes(side));
    };
    return applicable.filter((p: any) => !accMap.has(`${p.key}:${majorOf(p.version)}`) && applies(p));
  }

  async getCommissions() {
    await this.ensureFinanceConfig();
    const doc: any = await this.financeConfig.findOne({ key: 'commissions' });
    const { _id, key, ...rest } = doc;
    return rest;
  }

  async commissionFor(providerId: string, serviceType: string) {
    const cfg = await this.getCommissions();
    const override = (cfg.provider_overrides as any)?.[providerId];
    if (override) return { percent: override.percent, source: 'provider_override' };
    const t = (cfg.service_types as any)?.[serviceType];
    return { percent: t?.percent ?? DEFAULT_COMMISSION_PERCENT, source: `service_type:${serviceType}` };
  }
}

@Controller()
export class LegalController {
  constructor(private readonly svc: LegalService) {}

  @Public()
  @Get('legal/policies')
  list(): Promise<any[]> { return this.svc.listPolicies(); }

  @Public()
  @Get('legal/policy/:key')
  policy(@Param('key') key: string, @Query('lang') lang?: string) {
    return this.svc.getPolicy(key, lang || 'ar');
  }

  @Get('legal/pending')
  @UseGuards(JwtAuthGuard)
  pending(@CurrentUser() user: any): Promise<any[]> { return this.svc.pendingAcceptances(user); }

  // Every signed-in user accepts their own texts (patients and providers, not only admins).
  @Post('legal/accept/:key')
  @UseGuards(JwtAuthGuard)
  @SelfService()
  accept(@CurrentUser() user: any, @Param('key') key: string, @Req() req: Request) {
    return this.svc.accept(user, key, req);
  }

  @StepUp()
  @RequirePermissions(Permission.GDPR_MANAGE)
  @Put('admin/legal/policy/:key')
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.ADMIN)
  upsert(@CurrentUser('id') adminId: string, @Param('key') key: string, @Body() body: UpdateLegalPolicyDto) {
    return this.svc.upsertPolicy(adminId, key, body);
  }

  // GET/PUT admin/finance/commissions lived here too and shadowed the finance suite's GET (three handlers on one
  // route; Nest served this one, so /admin/finance-suite crashed on a shape it does not read). The commission config
  // is read and edited only through the finance suite (admin-finance.controller), which writes the same fields.

  @RequirePermissions(Permission.FINANCE_READ)
  @Get('finance/commission-for')
  @UseGuards(JwtAuthGuard)
  @Roles(UserRole.ADMIN)
  commissionFor(@Query('provider_id') pid: string, @Query('service_type') st: string) {
    return this.svc.commissionFor(pid || '', st || 'pharmacy');
  }
}

@Module({
  imports: [MarketsModule],
  controllers: [LegalController, LegalEnterpriseController],
  providers: [LegalService, LegalEnterpriseService],
  exports: [LegalService, LegalEnterpriseService],
})
export class LegalModule {}
