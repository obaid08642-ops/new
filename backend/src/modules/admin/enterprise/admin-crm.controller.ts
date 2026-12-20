import { BadRequestException, Body, Controller, ConflictException, Delete, ForbiddenException, Get, GoneException, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { JwtAuthGuard, Roles, CurrentUser } from '../../../common/auth.guard';
import { Permission, RequirePermissions } from '../../../common/permissions';
import { UserRole } from '../../../common/enums';
import { AdminAuditService } from './audit.service';
import { ORDER_KINDS } from './orders-console.service';
import { FinanceSuiteService } from './finance-suite.service';
import { validateReason, ReasonError } from '../../../common/rbac';
import { CreateRequestDto, PatientTagDto } from './admin-crm.dto';

/**
 * A4 — CRM 360: one drill-down per patient (bookings across all verticals,
 * wallet, devices/sessions, tickets) + dynamic segments + audited
 * impersonation hand-off.
 */
@Controller('admin/crm')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
export class AdminCrmController {
  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly audit: AdminAuditService,
    private readonly finance: FinanceSuiteService,
  ) {}

  @RequirePermissions(Permission.USER_READ)
  @Get('patients')
  async searchPatients(@Query('q') q?: string, @Query('page') page = '1', @Query('limit') limit = '25') {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
    const filter: any = { role: 'patient' };
    if (q?.trim()) {
      const rx = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ full_name: rx }, { phone: rx }, { email: rx }, { id: rx }];
    }
    const users = this.conn.collection('users');
    const [items, total] = await Promise.all([
      users.find(filter).sort({ createdAt: -1 }).skip((p - 1) * l).limit(l)
        .project({ _id: 0, id: 1, full_name: 1, phone: 1, email: 1, verified: 1, is_guest: 1, createdAt: 1 })
        .toArray(),
      users.countDocuments(filter),
    ]);
    // booking counts overlay
    const ids = items.map((u: any) => u.id);
    const counts = new Map<string, number>();
    await Promise.all(ORDER_KINDS.map(async (k) => {
      const rows = await this.conn.collection(k.collection).aggregate([
        { $match: { [k.patientField]: { $in: ids } } },
        { $group: { _id: `$${k.patientField}`, n: { $sum: 1 } } },
      ]).toArray().catch(() => []);
      for (const r of rows as any[]) counts.set(String(r._id), (counts.get(String(r._id)) || 0) + r.n);
    }));
    return {
      data: items.map((u: any) => ({ ...u, bookings_total: counts.get(u.id) || 0 })),
      total, page: p, pages: Math.ceil(total / l),
    };
  }

  /**
   * FP-A-34 (E-7): one degraded-aware section read. A failing sub-read marks its
   * section degraded instead of being swallowed into an empty/zero panel — the
   * old code ended every sub-read in `.catch(() => [])` / `.catch(() => 0)` /
   * `?? 0`, so an outage looked exactly like a patient with no bookings, no
   * wallet and no spend.
   */
  private async crmSection<T>(read: () => Promise<T>): Promise<{ value: T | null; degraded: boolean }> {
    try { return { value: await read(), degraded: false }; }
    catch { return { value: null, degraded: true }; }
  }

  /** The single drill-down the plan demands. */
  @Get('patients/:id/360')
  @RequirePermissions(Permission.CRM_READ)
  async patient360(@Param('id') id: string) {
    const user: any = await this.conn.collection('users').findOne(
      { id },
      { projection: { _id: 0, password_hash: 0, otp_codes: 0 } },
    );
    if (!user) throw new NotFoundException('user_not_found');

    // FP-A-34 (E-7): every panel is its own section; a failure degrades ONLY that section.
    const [bookings, wallet, tickets, devices] = await Promise.all([
      this.crmSection(async () => {
        const groups = await Promise.all(ORDER_KINDS.map(async (k) => ({
          kind: k.kind, label_ar: k.label_ar,
          rows: await this.conn.collection(k.collection)
            .find({ [k.patientField]: id })
            .sort({ createdAt: -1 }).limit(15)
            .project({ _id: 0, id: 1, state: `$${k.stateField}`, total: { $ifNull: [k.amountExpr, 0] }, payment_status: 1, createdAt: 1 })
            .toArray(),
          count: await this.conn.collection(k.collection).countDocuments({ [k.patientField]: id }),
        })));
        // a kind can span several collections (pharmacy: current + legacy cart): one group per kind
        const byKind = new Map<string, { kind: string; label_ar: string; rows: any[]; count: number }>();
        for (const g of groups) {
          const prev = byKind.get(g.kind);
          if (!prev) byKind.set(g.kind, { ...g, rows: [...g.rows] });
          else { prev.rows.push(...g.rows); prev.count += g.count; }
        }
        for (const g of byKind.values()) g.rows = g.rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 15);
        return [...byKind.values()];
      }),
      this.crmSection(async () => {
        // Authoritative wallet store (resolved in FP-A-34, see the PR body): the
        // `wallets` + `wallet_transactions` collections of schemas/wallet.schema.ts,
        // written ONLY through common/wallet-ledger.ts postWalletEntry() (its
        // balance is a projection of the ledger rows). `users.wallet_balance` has
        // no schema field and no writer — it is a segments-whitelist name only —
        // and `platformledgerentries` holds provider earnings, not patient money.
        const walletRow: any = await this.conn.collection('wallets').findOne({ ownerId: id, ownerType: 'patient' });
        const tx = walletRow
          ? await this.conn.collection('wallet_transactions').find({ walletId: walletRow.id })
            .sort({ createdAt: -1 }).limit(20).project({ _id: 0 }).toArray()
          : [];
        // No wallet row is a real state (the ledger creates one on first entry): balance 0, NOT degraded.
        return { balance: walletRow?.balance ?? 0, recent_transactions: tx };
      }),
      this.crmSection(async () => this.conn.collection('supportrequests').find({ user_id: id }).sort({ createdAt: -1 }).limit(15)
        .project({ _id: 0, id: 1, tracking_id: 1, category: 1, subject: 1, status: 1, priority: 1, createdAt: 1 })
        .toArray()),
      // Devices: the patient's registered app installs (PushToken model) + trusted 2FA devices.
      this.crmSection(async () => {
        const [push, trusted] = await Promise.all([
          this.conn.collection('pushtokens').find({ user_id: id }).sort({ last_seen_at: -1 }).limit(10)
            .project({ _id: 0, device_id: 1, platform: 1, last_seen_at: 1, active: 1 }).toArray(),
          this.conn.collection('trusted_devices').find({ user_id: id }).sort({ last_seen_at: -1 }).limit(10)
            .project({ _id: 0, name: 1, last_ip: 1, ip: 1, last_seen_at: 1, revoked: 1 }).toArray(),
        ]);
        return [
          ...(push as any[]).map((d) => ({ device_name: d.device_id, platform: d.platform, last_seen_at: d.last_seen_at, revoked: d.active === false })),
          ...(trusted as any[]).map((d) => ({ device_name: d.name, platform: 'trusted', ip: d.last_ip || d.ip, last_seen_at: d.last_seen_at, revoked: !!d.revoked })),
        ].sort((a, b) => new Date(b.last_seen_at || 0).getTime() - new Date(a.last_seen_at || 0).getTime()).slice(0, 10);
      }),
    ]);

    const financial = await this.crmSection(async () => {
      const lifetimeSpend = await this.conn.collection('moyasar_payments').aggregate([
        { $match: { patient_id: id, status: { $in: ['paid', 'confirmed', 'succeeded'] } } },
        { $group: { _id: null, total: { $sum: '$amount' }, orders: { $sum: 1 } } },
      ]).toArray();
      return {
        lifetime_paid: Math.round((lifetimeSpend[0]?.total || 0) * 100) / 100,
        paid_orders: lifetimeSpend[0]?.orders || 0,
      };
    });

    const degraded = {
      bookings: bookings.degraded,
      wallet: wallet.degraded,
      support_tickets: tickets.degraded,
      devices: devices.degraded,
      financial_summary: financial.degraded,
    };
    return {
      profile: user,
      bookings_by_kind: bookings.value ?? [],
      // A degraded wallet reports balance:null — never a fabricated 0.
      wallet: { balance: wallet.value?.balance ?? null, recent_transactions: wallet.value?.recent_transactions ?? [], degraded: wallet.degraded },
      support_tickets: tickets.value ?? [],
      devices: devices.value ?? [],
      financial_summary: {
        lifetime_paid: financial.value?.lifetime_paid ?? null,
        paid_orders: financial.value?.paid_orders ?? null,
        degraded: financial.degraded,
      },
      degraded,
    };
  }

  /**
   * FP-A-35 (E-9 part 1) — Provider-360: the provider mirror of patient360.
   * A provider is known under several ids (provider_accounts.id, the profile's
   * account_id / user_id / own id — the same aliasing provider-erasure.service
   * documents), so every store below is matched against the resolved alias set.
   * Every figure is a READ of the store that already owns it: orders/revenue/
   * cancellations from ORDER_KINDS, the statement from FinanceSuiteService
   * .providerStatement (platformledgerentries + providerwithdrawals), ratings
   * from `ratings`, documents from `provider_documents`. No amount is computed
   * here that a money path does not already compute. Per the FP-A-34 (E-7)
   * convention a section whose read fails is returned empty/null WITH
   * `degraded.<section>: true` — never as fabricated zeros.
   */
  @Get('providers')
  @RequirePermissions(Permission.CRM_READ)
  async searchProviders(@Query('q') q?: string, @Query('page') page = '1', @Query('limit') limit = '25') {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
    const filter: any = {};
    if (q?.trim()) {
      const rx = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name_ar: rx }, { name_en: rx }, { display_name_ar: rx }, { display_name_en: rx }, { id: rx }, { account_id: rx }, { user_id: rx }];
    }
    const profiles = this.conn.collection('provider_profiles');
    // async-IIFE wrappers: a synchronous throw from a later read must not leak
    // an already-created promise as an unhandled rejection.
    const [items, total] = await Promise.all([
      (async () => profiles.find(filter).sort({ createdAt: -1 }).skip((p - 1) * l).limit(l)
        .project({ _id: 0, id: 1, account_id: 1, user_id: 1, type: 1, status: 1, name_ar: 1, name_en: 1, display_name_ar: 1, display_name_en: 1, rating_avg: 1, rating_count: 1, createdAt: 1 })
        .toArray())(),
      (async () => profiles.countDocuments(filter))(),
    ]);
    return {
      data: items.map((pr: any) => ({ ...pr, provider_id: pr.account_id || pr.id })),
      total, page: p, pages: Math.ceil(total / l),
    };
  }

  /** The provider drill-down mirroring patient360 (same envelope style). */
  @Get('providers/:id/360')
  @RequirePermissions(Permission.CRM_READ)
  async provider360(@Param('id') id: string) {
    const [profile, account] = await Promise.all([
      this.conn.collection('provider_profiles').findOne(
        { $or: [{ account_id: id }, { id }, { user_id: id }] },
        { projection: { _id: 0 } },
      ).catch(() => null),
      this.conn.collection('provider_accounts').findOne(
        { $or: [{ id }, { user_id: id }] },
        { projection: { _id: 0, password_hash: 0, token_version: 0 } },
      ).catch(() => null),
    ]);
    if (!profile && !account) throw new NotFoundException('provider_not_found');

    const aliases = [...new Set([id, (profile as any)?.id, (profile as any)?.account_id, (profile as any)?.user_id, (account as any)?.id, (account as any)?.user_id]
      .filter((v) => typeof v === 'string' && v))] as string[];
    const accountId = (account as any)?.id || (profile as any)?.account_id || id;
    const degraded = {
      orders_by_kind: false, revenue: false, statement: false, ratings: false,
      sla: false, cancellations: false, payouts: false, documents: false,
    };

    // Orders + revenue + cancellations: one pass over the ORDER_KINDS specs that
    // carry a provider field. The current pharmacy flow (pharmacy_orders) has no
    // provider field — its provider lives on pharmacy_allocations
    // (selected_allocation_id) — so it is not attributed here rather than guessed.
    const specs = ORDER_KINDS.filter((k) => k.providerField);
    const groups = await Promise.all(specs.map(async (k) => {
      const match: any = { [k.providerField as string]: { $in: aliases } };
      try {
        const [rows, count, cancelled, grossAgg] = await Promise.all([
          (async () => this.conn.collection(k.collection)
            .find(match)
            .sort({ createdAt: -1 }).limit(15)
            .project({ _id: 0, id: 1, state: `$${k.stateField}`, total: { $ifNull: [k.amountExpr, 0] }, payment_status: 1, sla_due_at: 1, createdAt: 1 })
            .toArray())(),
          (async () => this.conn.collection(k.collection).countDocuments(match))(),
          (async () => this.conn.collection(k.collection).countDocuments({ ...match, [k.stateField]: { $in: k.cancelledStates } }))(),
          (async () => this.conn.collection(k.collection).aggregate([
            { $match: { ...match, [k.stateField]: { $in: k.completedStates } } },
            { $group: { _id: null, total: { $sum: k.amountExpr }, n: { $sum: 1 } } },
          ]).toArray())(),
        ]);
        return {
          kind: k.kind, label_ar: k.label_ar, rows, count, cancelled,
          completed_gross: Math.round(Number((grossAgg as any[])[0]?.total || 0) * 100) / 100,
          completed_count: (grossAgg as any[])[0]?.n || 0,
        };
      } catch {
        degraded.orders_by_kind = true; degraded.revenue = true; degraded.cancellations = true;
        return { kind: k.kind, label_ar: k.label_ar, rows: [] as any[], count: 0, cancelled: 0, completed_gross: 0, completed_count: 0 };
      }
    }));
    // a kind can span several collections (pharmacy: legacy cart here): one group per kind, as in patient360
    const byKind = new Map<string, { kind: string; label_ar: string; rows: any[]; count: number; cancelled: number; completed_gross: number; completed_count: number }>();
    for (const g of groups) {
      const prev = byKind.get(g.kind);
      if (!prev) byKind.set(g.kind, { ...g, rows: [...g.rows] });
      else { prev.rows.push(...g.rows); prev.count += g.count; prev.cancelled += g.cancelled; prev.completed_gross += g.completed_gross; prev.completed_count += g.completed_count; }
    }
    const ordersByKind = [...byKind.values()].map((g) => ({
      ...g,
      rows: g.rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 15),
      completed_gross: Math.round(g.completed_gross * 100) / 100,
    }));
    const revenue = {
      by_kind: ordersByKind.map((g) => ({ kind: g.kind, label_ar: g.label_ar, completed_gross: g.completed_gross, completed_count: g.completed_count })),
      total_completed_gross: Math.round(ordersByKind.reduce((s, g) => s + g.completed_gross, 0) * 100) / 100,
      completed_orders: ordersByKind.reduce((s, g) => s + g.completed_count, 0),
    };
    const cancellations = {
      by_kind: ordersByKind.map((g) => ({
        kind: g.kind, label_ar: g.label_ar, cancelled: g.cancelled, total: g.count,
        rate_pct: g.count > 0 ? Math.round((g.cancelled / g.count) * 1000) / 10 : null,
      })),
      total_cancelled: ordersByKind.reduce((s, g) => s + g.cancelled, 0),
      total_orders: ordersByKind.reduce((s, g) => s + g.count, 0),
    };

    // SLA: the collections SLA_SOURCES (ops/ops-alert-queries.ts) track sla_due_at
    // on — an open order (state in neither the kind's cancelled nor completed
    // states) whose sla_due_at has passed is breached. Consultation has no
    // sla_due_at source, so it is not a covered kind (listed, not zero-filled).
    const SLA_COLLECTIONS = new Set(['orders', 'labbookings', 'radiologybookings', 'homecarebookings']);
    const slaSpecs = specs.filter((k) => SLA_COLLECTIONS.has(k.collection));
    const now = new Date();
    const slaByKind = await Promise.all(slaSpecs.map(async (k) => {
      const closed = [...k.cancelledStates, ...k.completedStates];
      try {
        const breached = await this.conn.collection(k.collection).countDocuments({
          [k.providerField as string]: { $in: aliases },
          sla_due_at: { $lt: now },
          [k.stateField]: { $nin: closed },
        });
        return { kind: k.kind, breached };
      } catch { degraded.sla = true; return { kind: k.kind, breached: 0 }; }
    }));
    const sla = {
      covered_kinds: [...new Set(slaSpecs.map((k) => k.kind))],
      by_kind: slaByKind,
      breached_total: slaByKind.reduce((s, g) => s + g.breached, 0),
    };

    // Statement + payouts: the finance suite's own provider statement
    // (platformledgerentries summary + providerwithdrawals rows).
    let statement: any = null;
    try {
      statement = await this.finance.providerStatement(accountId);
    } catch { degraded.statement = true; degraded.payouts = true; }
    let payouts: { rows: any[]; by_state: Array<{ state: string; count: number; amount: number }> } = { rows: [], by_state: [] };
    if (statement) {
      payouts = { rows: statement.payouts || [], by_state: [] };
      try {
        const grouped = await this.conn.collection('providerwithdrawals').aggregate([
          { $match: { provider_id: { $in: aliases } } },
          { $group: { _id: '$state', n: { $sum: 1 }, amount: { $sum: '$amount' } } },
        ]).toArray();
        payouts.by_state = (grouped as any[]).map((g) => ({ state: g._id, count: g.n, amount: Math.round(Number(g.amount || 0) * 100) / 100 }));
      } catch { degraded.payouts = true; }
    }

    // Ratings: the `ratings` store RatingsService recomputes from (published
    // only, the same filter as recompute/forProvider in ratings.module.ts).
    let ratings: { average: number | null; count: number | null; recent: any[] } = { average: null, count: null, recent: [] };
    try {
      const [agg, recent] = await Promise.all([
        (async () => this.conn.collection('ratings').aggregate([
          { $match: { provider_id: { $in: aliases }, status: 'published' } },
          { $group: { _id: null, avg: { $avg: '$score' }, n: { $sum: 1 } } },
        ]).toArray())(),
        (async () => this.conn.collection('ratings').find({ provider_id: { $in: aliases }, status: 'published' })
          .sort({ createdAt: -1 }).limit(15)
          .project({ _id: 0, id: 1, score: 1, comment: 1, entity_type: 1, status: 1, createdAt: 1 })
          .toArray())(),
      ]);
      ratings = {
        average: (agg as any[])[0] ? Math.round((agg as any[])[0].avg * 10) / 10 : ((profile as any)?.rating_avg ?? null),
        count: (agg as any[])[0]?.n ?? ((profile as any)?.rating_count ?? 0),
        recent,
      };
    } catch { degraded.ratings = true; }

    // Documents: provider_documents (account_id, per its schema), review state only.
    let documents: { rows: any[]; by_status: Array<{ status: string; count: number }> } = { rows: [], by_status: [] };
    try {
      const [rows, grouped] = await Promise.all([
        (async () => this.conn.collection('provider_documents').find({ account_id: { $in: aliases } })
          .sort({ createdAt: -1 }).limit(50)
          .project({ _id: 0, id: 1, doc_type: 1, review_status: 1, issuer: 1, issued_date: 1, expiry_date: 1, reviewed_at: 1, createdAt: 1 })
          .toArray())(),
        (async () => this.conn.collection('provider_documents').aggregate([
          { $match: { account_id: { $in: aliases } } },
          { $group: { _id: '$review_status', n: { $sum: 1 } } },
        ]).toArray())(),
      ]);
      documents = { rows, by_status: (grouped as any[]).map((g) => ({ status: g._id, count: g.n })) };
    } catch { degraded.documents = true; }

    return {
      profile,
      account,
      orders_by_kind: ordersByKind.map(({ cancelled: _c, completed_gross: _g, completed_count: _n, ...rest }) => rest),
      revenue,
      statement,
      ratings,
      sla,
      cancellations,
      payouts,
      documents,
      degraded,
    };
  }

  // FP-A-36 (E-9 part 2): patient-tag management for the CRM patient detail.
  // The tag store already exists — schemas/patient-crm-tag.schema.ts, collection
  // `patient_crm_tags`, unique (provider_id, patient_id), `custom_tags: string[]` —
  // but no admin screen or endpoint managed it. Admin tags are rows whose
  // provider_id is the acting admin's user id (the schema's owner field); the
  // provider-facing flags (is_vip / is_favorite / is_blocked) are left at their
  // defaults and are NOT touched by these endpoints.
  private async patientTagRow(patientId: string, ownerId: string) {
    const user: any = await this.conn.collection('users').findOne({ id: patientId }, { projection: { _id: 1 } });
    if (!user) throw new NotFoundException('user_not_found');
    return this.conn.collection('patient_crm_tags').findOne({ provider_id: ownerId, patient_id: patientId });
  }

  @Get('patients/:id/tags')
  @RequirePermissions(Permission.CRM_READ)
  async patientTags(@Param('id') id: string, @CurrentUser() me: any) {
    const row: any = await this.patientTagRow(id, me.id);
    return { patient_id: id, tags: Array.isArray(row?.custom_tags) ? row.custom_tags : [] };
  }

  @Post('patients/:id/tags')
  @RequirePermissions(Permission.CRM_MANAGE)
  async addPatientTag(@Param('id') id: string, @Body() b: PatientTagDto, @CurrentUser() me: any) {
    const tag = String(b?.tag || '').trim();
    if (!tag) throw new BadRequestException('tag_required');
    await this.patientTagRow(id, me.id);
    await this.conn.collection('patient_crm_tags').updateOne(
      { provider_id: me.id, patient_id: id },
      {
        $addToSet: { custom_tags: tag },
        $setOnInsert: { id: randomUUID(), provider_id: me.id, patient_id: id, is_vip: false, is_favorite: false, is_blocked: false, private_notes: [], createdAt: new Date() },
        $set: { updatedAt: new Date() },
      } as any,
      { upsert: true },
    );
    const row: any = await this.conn.collection('patient_crm_tags').findOne({ provider_id: me.id, patient_id: id });
    await this.audit.write({ action: 'crm_patient_tag_add', actor: me, target_type: 'patient', target_id: id, after: { tag } });
    return { patient_id: id, tags: Array.isArray(row?.custom_tags) ? row.custom_tags : [tag] };
  }

  @Delete('patients/:id/tags/:tag')
  @RequirePermissions(Permission.CRM_MANAGE)
  async removePatientTag(@Param('id') id: string, @Param('tag') tagRaw: string, @CurrentUser() me: any) {
    const tag = decodeURIComponent(String(tagRaw || '')).trim();
    if (!tag) throw new BadRequestException('tag_required');
    await this.patientTagRow(id, me.id);
    await this.conn.collection('patient_crm_tags').updateOne(
      { provider_id: me.id, patient_id: id },
      { $pull: { custom_tags: tag }, $set: { updatedAt: new Date() } } as any,
    );
    const row: any = await this.conn.collection('patient_crm_tags').findOne({ provider_id: me.id, patient_id: id });
    await this.audit.write({ action: 'crm_patient_tag_remove', actor: me, target_type: 'patient', target_id: id, after: { tag } });
    return { patient_id: id, tags: Array.isArray(row?.custom_tags) ? row.custom_tags : [] };
  }

  /**
   * Impersonation hand-off — issues a scoped token ONLY through this audited
   * endpoint; header-based impersonation remains blocked by JwtAuthGuard.
   */
  /** Legacy endpoint intentionally disabled: it created no durable TTL/revocation session. */
  @Post('patients/:id/legacy-impersonate-disabled')
  @RequirePermissions(Permission.USER_IMPERSONATE)
  impersonateLegacyDisabled(): never {
    throw new GoneException('legacy_crm_impersonation_disabled_use_admin_impersonation_session');
  }
}

/**
 * A4 — GDPR console: export/delete request lifecycle that finally gives the
 * privacy buttons a real backend.
 */
@Controller('admin/gdpr')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
export class AdminGdprController {
  private static LIFECYCLE = ['requested', 'processing', 'completed'] as const;

  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly audit: AdminAuditService,
  ) {}

  @Get('requests')
  @RequirePermissions(Permission.GDPR_MANAGE)
  async list(@Query('status') status?: string, @Query('page') page = '1', @Query('limit') limit = '25') {
    const q: any = status ? { status } : {};
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, parseInt(limit, 10) || 25);
    const col = this.conn.collection('gdpr_requests');
    const [items, total, byStatus] = await Promise.all([
      col.find(q).sort({ createdAt: -1 }).skip((p - 1) * l).limit(l).project({ _id: 0 }).toArray(),
      col.countDocuments(q),
      col.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]).toArray().catch(() => []),
    ]);
    return { data: items, total, page: p, pages: Math.ceil(total / l), by_status: Object.fromEntries((byStatus as any[]).map((s) => [s._id, s.n])) };
  }

  @Post('requests')
  @RequirePermissions(Permission.GDPR_MANAGE)
  async createRequest(@Body() b: CreateRequestDto, @CurrentUser() me: any) {
    const userId = String(b?.user_id || '').trim();
    const type = String(b?.type || '');
    if (!userId) throw new BadRequestException('user_id_required');
    if (!['export', 'delete'].includes(type)) throw new BadRequestException('invalid_type');
    // Q13: a request for an id that is not a user was accepted and sat in the queue forever.
    const subject = await this.conn.collection('users').findOne({ id: userId }, { projection: { _id: 1 } });
    if (!subject) throw new NotFoundException('user_not_found');
    const exists = await this.conn.collection('gdpr_requests').findOne({ user_id: userId, type, status: { $in: ['requested', 'processing'] } });
    if (exists) throw new ConflictException('request_already_open');

    const doc = {
      id: `gdpr_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      user_id: userId, type,
      status: 'requested',
      requested_by: me.id,
      result_ref: null as any,
      createdAt: new Date(), updatedAt: new Date(),
    };
    await this.conn.collection('gdpr_requests').insertOne(doc as any);
    await this.audit.write({
      action: `gdpr_request_create_${type}`, actor: me, target_type: 'gdpr_request', target_id: doc.id,
      after: { user_id: userId, type },
    });
    const { _id, ...clean } = doc as any;
    return clean;
  }

  @Post(':id/start')
  @RequirePermissions(Permission.GDPR_MANAGE)
  async start(@Param('id') id: string, @CurrentUser() me: any) {
    return this.transition(id, 'requested', 'processing', me);
  }

  /**
   * Complete an export: materializes a REAL data package from every vertical
   * into gdpr_exports (the patient-facing endpoint streams it from there).
   */
  @Post(':id/export/complete')
  @RequirePermissions(Permission.GDPR_MANAGE)
  async completeExport(@Param('id') id: string, @CurrentUser() me: any) {
    const req: any = await this.conn.collection('gdpr_requests').findOne({ id });
    if (!req) throw new NotFoundException('request_not_found');
    if (req.type !== 'export') throw new BadRequestException('not_an_export_request');
    await this.transition(id, 'processing', 'completed', me);

    const uid = req.user_id;
    const pkg: any = { generated_at: new Date().toISOString(), user_id: uid, collections: {} };
    pkg.collections.user = await this.conn.collection('users').findOne({ id: uid }, { projection: { _id: 0, password_hash: 0, otp_codes: 0 } });
    for (const k of ORDER_KINDS) {
      pkg.collections[k.collection] = await this.conn.collection(k.collection)
        .find({ [k.patientField]: uid }).sort({ createdAt: -1 }).limit(500)
        .project({ _id: 0 }).toArray();
    }
    pkg.collections.wallet_transactions = await this.conn.collection('wallet_transactions').find(
      { referenceId: uid }).limit(500).project({ _id: 0 }).toArray().catch(() => []);
    pkg.collections.support_requests = await this.conn.collection('supportrequests').find(
      { user_id: uid }).limit(200).project({ _id: 0 }).toArray();

    await this.conn.collection('gdpr_exports').updateOne(
      { request_id: id },
      { $set: { payload: pkg, created_at: new Date() }, $setOnInsert: { id: `gex_${id}` } },
      { upsert: true },
    );
    await this.conn.collection('gdpr_requests').updateOne({ id }, { $set: { result_ref: `gdpr_export:${id}` } });
    await this.audit.write({
      action: 'gdpr_export_completed', actor: me, target_type: 'gdpr_request', target_id: id,
      after: { user_id: uid, collections: Object.keys(pkg.collections) },
    });
    return { ok: true, id, export_ref: `gdpr_export:${id}`, collections: Object.keys(pkg.collections) };
  }

  /** Delete = real anonymization in place (GDPR right to erasure). */
  @Post(':id/delete/complete')
  @RequirePermissions(Permission.GDPR_MANAGE)
  async completeDelete(@Param('id') id: string, @CurrentUser() me: any) {
    let reason: string;
    try { reason = validateReason(`GDPR erasure completion ${id}`); } catch { reason = 'gdpr'; }
    const req: any = await this.conn.collection('gdpr_requests').findOne({ id });
    if (!req) throw new NotFoundException('request_not_found');
    if (req.type !== 'delete') throw new BadRequestException('not_a_delete_request');
    await this.transition(id, 'processing', 'completed', me);

    const uid = req.user_id;
    const anonMarker = `deleted-gdpr-${id}`;
    await this.conn.collection('users').updateOne(
      { id: uid },
      { $set: {
        full_name: anonMarker, phone: `anon+${id}@erased.invalid`, email: `anon+${id}@erased.invalid`,
        password_hash: '', otp_codes: [], anonymized_at: new Date(), anonymized_via: id,
      } },
    );
    await Promise.all(ORDER_KINDS.map((k) =>
      this.conn.collection(k.collection).updateMany(
        { patient_id: uid },
        [{ $set: { patient_name: anonMarker, patient_phone: `erased:${id}` } }],
      ).catch(() => null),
    ));
    await this.audit.write({
      action: 'gdpr_delete_completed', actor: me, target_type: 'gdpr_request', target_id: id,
      reason, after: { user_id: uid, anonymized_fields: ['full_name', 'phone', 'email'] },
    });
    return { ok: true, id, anonymized_user_id: uid };
  }

  private async transition(id: string, from: string, to: string, me: any) {
    const res = await this.conn.collection('gdpr_requests').findOneAndUpdate(
      { id, status: from },
      { $set: { status: to, updatedAt: new Date(), ...(to === 'processing' ? { processing_by: me.id } : { completed_at: new Date() }) } },
      { returnDocument: 'after' },
    ).catch(() => null);
    if (!res) throw new BadRequestException(`expected_state_${from}_with_open_transition`);
    void me;
    return res as any;
  }
}
