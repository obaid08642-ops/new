/**
 * Legal Enterprise Extension — PDF snapshots, commission history, settlements,
 * full admin audit log, license monitoring, insurance matrix, SLA dashboard,
 * consent management, version diff, country-ready targeting.
 */
import { renderTextPdf } from '../../common/pdf-text';
import { stampMarketFields } from '../markets/market-scope';
import { restrictAccountForLicense } from '../provider-onboarding/facility-license';
import { recordAudit } from '../../common/audit-record';
import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { UserRole } from '../../common/enums';
import { Cron, CronExpression } from '@nestjs/schedule';
import * as crypto from 'crypto';
import * as ExcelJS from 'exceljs';
import { DEFAULT_COMMISSION_PERCENT, DEFAULT_VAT_PERCENT } from '../../common/commission-defaults';
import { ScheduledOnce } from '../../common/scheduled-once';
import { roundSar } from '../../common/money';
import { DEFAULT_CURRENCY } from '../../common/market-defaults';
import { licenceDaysLeft, licenceLapseInstant, isLicenceLapsed } from '../../common/provider-licence';
import { MarketsService } from '../markets/markets.service';
import { LICENCE_LAPSE_CANCEL_EVENT, LICENCE_LAPSE_KEEP_MS, LAPSE_KINDS, shouldCancelForLapse, type LicenceLapseCancelEvent } from '../../common/licence-lapse-cancel';

@Injectable()
export class LegalEnterpriseService {
  private readonly logger = new Logger('LegalEnterprise');
  constructor(@InjectConnection() private readonly conn: Connection, @Optional() private readonly events?: EventEmitter2, @Optional() private readonly markets?: MarketsService) {}

  /**
   * A-53: the time zone of the market a provider profile belongs to, from the profile's own `market_id` stamp (M-01) via the market
   * config in force — resolved once per market per run (the cache is the caller's, so a republished config is picked up next run).
   * No stamp, no markets service wired, an unknown market or an unusable zone name all answer undefined: the caller then counts
   * licence days in the deployment zone, exactly as before A-53. A licence day is the holder's market's day, not the server's.
   */
  private async licenceTimezone(marketId: unknown, cache: Map<string, string | undefined>): Promise<string | undefined> {
    const id = typeof marketId === 'string' ? marketId.trim() : '';
    if (!id || !this.markets) return undefined;
    if (cache.has(id)) return cache.get(id);
    let tz: string | undefined;
    try {
      const zone = ((await this.markets.getConfig(id))?.config?.timezone || '').trim();
      if (zone) { try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); tz = zone; } catch { /* an unusable name falls back */ } }
    } catch { /* an unknown market falls back to the deployment zone */ }
    cache.set(id, tz);
    return tz;
  }

  private get acceptances() { return this.conn.collection('legal_acceptances'); }
  private get policies() { return this.conn.collection('legal_policies'); }
  private get archives() { return this.conn.collection('legal_archives'); }
  private get commissionHistory() { return this.conn.collection('commission_history'); }
  private get auditLog() { return this.conn.collection('admin_audit_log'); }
  private get consents() { return this.conn.collection('user_consents'); }
  private get providerInsurance() { return this.conn.collection('provider_insurance'); }

  // ── 1) Immutable PDF snapshot + SHA256 archive per acceptance ─────────────
  async snapshotAcceptance(user: any, policy: any, reqMeta: { ip?: string; device?: string; platform?: string; user_agent?: string }) {
    const payload = {
      acceptance_id: crypto.randomUUID(),
      user_id: user.id,
      user_name: user.full_name || null,
      user_role: user.role,
      policy_key: policy.key,
      policy_title: policy.title_ar,
      version: policy.version,
      effective_date: policy.effective_date,
      timestamp: new Date(),
      ip: reqMeta.ip || null,
      device: reqMeta.device || null,
      platform: reqMeta.platform || null,
      browser: reqMeta.user_agent || null,
    };
    const sha256 = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const archive = { ...payload, sha256, pdf_stored: false };
    await this.archives.insertOne(archive);
    // PDF generated lazily on download (keeps acceptance fast)
    return { archive_id: payload.acceptance_id, sha256 };
  }

  /** A PDF of a title and lines of text. Arabic is kept (shaped and ordered by the shared helper); the old writer blanked every non-ASCII letter. */
  buildPdf(title: string, lines: string[]): Promise<Buffer> {
    return renderTextPdf(title, lines);
  }

  /** Download acceptance snapshot PDF (with hash verification info). */
  async acceptancePdf(acceptanceId: string, requester: { id?: string; role?: string }): Promise<{ pdf: Buffer; sha256: string } | null> {
    const a: any = await this.archives.findOne({ acceptance_id: acceptanceId });
    if (!a) return null;
    // The certificate carries the user's name, IP and device: only its owner or an admin may read it.
    // Anyone else gets the same answer as a missing archive, so ids cannot be probed.
    const isAdmin = requester?.role === UserRole.ADMIN || requester?.role === UserRole.SUPER_ADMIN;
    if (!isAdmin && (!requester?.id || a.user_id !== requester.id)) return null;
    const pdf = await this.buildPdf(`Legal Acceptance Certificate`, [
      `Acceptance ID: ${a.acceptance_id}`,
      `User: ${a.user_id} (${a.user_role})${a.user_name ? ' — ' + a.user_name : ''}`,
      `Policy: ${a.policy_key} — ${a.policy_title}`,
      `Version: ${a.version} (effective ${new Date(a.effective_date).toISOString().slice(0, 10)})`,
      `Accepted at: ${new Date(a.timestamp).toISOString()}`,
      `IP: ${a.ip || '-'} · Device: ${a.device || '-'} · Platform: ${a.platform || '-'}`,
      `SHA256: ${a.sha256}`,
      `This certificate is an immutable legal record. Verify at: /legal/archive/${a.acceptance_id}/verify`,
    ]);
    return { pdf, sha256: a.sha256 };
  }

  /** Verify an archive hash is unmodified (immutability proof). */
  async verifyArchive(acceptanceId: string) {
    const a: any = await this.archives.findOne({ acceptance_id: acceptanceId });
    if (!a) return { found: false };
    // Recompute from EXACTLY the original hashed payload fields (no _id/pdf_stored/sha256)
    const payload = {
      acceptance_id: a.acceptance_id, user_id: a.user_id, user_name: a.user_name,
      user_role: a.user_role, policy_key: a.policy_key, policy_title: a.policy_title,
      version: a.version, effective_date: new Date(a.effective_date),
      timestamp: new Date(a.timestamp), ip: a.ip, device: a.device,
      platform: a.platform, browser: a.browser,
    };
    const recomputed = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    return { found: true, valid: recomputed === a.sha256, sha256: a.sha256, recomputed };
  }

  // ── 2) Commission history (never overwrite — effective-dated) ─────────────
  async recordCommissionChange(adminId: string, before: any, after: any, reqMeta: { ip?: string; device?: string }) {
    await this.commissionHistory.insertOne({
      before, after,
      effective_date: new Date(),
      changed_by: adminId,
      ip: reqMeta.ip || null,
      device: reqMeta.device || null,
      timestamp: new Date(),
    });
    // Also to the full admin audit log (item 4)
    await this.recordAudit(adminId, 'commission.edit', 'finance_config:commissions', before, after, reqMeta);
  }

  async getCommissionHistory(limit = 100): Promise<any[]> {
    return this.commissionHistory.find({}).sort({ timestamp: -1 }).limit(limit).toArray();
  }

  // ── 3) Full admin audit log (before/after/admin/ip/device) ────────────────
  async recordAudit(adminId: string, action: string, target: string, before: any, after: any, reqMeta: { ip?: string; device?: string }) {
    await this.auditLog.insertOne({
      action, target,
      admin_id: adminId,
      before, after,
      ip: reqMeta.ip || null,
      device: reqMeta.device || null,
      timestamp: new Date(),
    });
    // 23.2: an admin's change to the legal texts or fees is also in the tamper-evident trail
    await recordAudit(this.conn, {
      action, user_id: adminId, role: 'admin', resource_kind: 'legal', resource_id: target,
      changes: { before: before && typeof before === 'object' ? before : { value: before }, after: after && typeof after === 'object' ? after : { value: after } },
      severity: 'warn',
    });
  }

  async getAuditLog(filter: { action?: string; admin_id?: string; limit?: number }): Promise<any[]> {
    const q: any = {};
    if (filter.action) q.action = filter.action;
    if (filter.admin_id) q.admin_id = filter.admin_id;
    return this.auditLog.find(q).sort({ timestamp: -1 }).limit(filter.limit || 100).toArray();
  }

  // ── 4) Settlement reports (PDF + Excel) for providers ─────────────────────
  async settlementData(providerId: string, from?: string, to?: string): Promise<any> {
    const range = parseSettlementRange(from, to);
    const dateQ: any = {};
    if (range.from) dateQ.$gte = range.from;
    if (range.to) dateQ.$lte = range.to;
    const match: any = { provider_account_id: providerId, type: 'provider_earning' };
    if (from || to) match.createdAt = dateQ;

    // The statement is what the settlement WROTE: one row per earning in the platform ledger, with the percent, the commission and the
    // VAT the settlement charged at that moment (the provider's override or promotion included), VAT on the commission only. It used to
    // recompute every order of the legacy `orders` collection at the pharmacy percent, so a doctor's statement was empty and an
    // override or a promotion never showed.
    const earnings = await this.conn.collection('platformledgerentries').find(match, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(500).toArray();
    const ledger = await this.conn.collection('platformledgerentries').find({ provider_account_id: providerId, ...(from || to ? { createdAt: dateQ } : {}) }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(500).toArray().catch(() => []);
    const round2 = roundSar;

    const rows = earnings.map((e: any) => ({
      order_id: e.ref_id,
      ref_type: e.ref_type,
      date: e.createdAt,
      total: round2(Number(e.gross) || 0),
      commission_percent: Number(e.commission_percent) || 0,
      commission_source: e.commission_source ?? null,
      commission: round2(Number(e.commission) || 0),
      vat_on_commission: round2(Number(e.vat) || 0),
      net_provider: round2(Number(e.amount) || 0),
      state: e.state,
      payout_status: e.payout_state || 'pending',
      payout_reference: e.payout_reference || null,
      payment_date: e.payout_date || null,
    }));

    const totals = rows.reduce((acc: any, r: any) => ({
      total: acc.total + r.total,
      commission: acc.commission + r.commission,
      vat: acc.vat + r.vat_on_commission,
      net: acc.net + r.net_provider,
    }), { total: 0, commission: 0, vat: 0, net: 0 });
    for (const k of Object.keys(totals)) totals[k] = round2(totals[k]);

    return { rows, totals, transfers: ledger, generated_at: new Date() };
  }

  async settlementExcel(providerId: string, from?: string, to?: string): Promise<Buffer> {
    const data = await this.settlementData(providerId, from, to);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Settlements');
    sheet.columns = [
      { header: 'Order ID', key: 'order_id' }, { header: 'Date', key: 'date' },
      { header: 'Total (SAR)', key: 'total' }, { header: 'Commission %', key: 'commission_percent' },
      { header: 'Commission (SAR)', key: 'commission' }, { header: 'VAT on Commission (SAR)', key: 'vat_on_commission' },
      { header: 'Net Provider (SAR)', key: 'net_provider' }, { header: 'State', key: 'state' },
      { header: 'Payout Status', key: 'payout_status' }, { header: 'Payout Ref', key: 'payout_reference' },
      { header: 'Payment Date', key: 'payment_date' },
    ];
    data.rows.forEach((r: any) => sheet.addRow({
      order_id: r.order_id, date: new Date(r.date).toISOString().slice(0, 10), total: r.total,
      commission_percent: r.commission_percent, commission: r.commission, vat_on_commission: r.vat_on_commission,
      net_provider: r.net_provider, state: r.state, payout_status: r.payout_status,
      payout_reference: r.payout_reference || '-', payment_date: r.payment_date || '-',
    }));

    const totalsSheet = workbook.addWorksheet('Totals');
    totalsSheet.columns = [{ header: 'Metric', key: 'metric' }, { header: DEFAULT_CURRENCY, key: 'sar' }];
    totalsSheet.addRows([
      { metric: 'Gross Total', sar: Math.round(data.totals.total * 100) / 100 },
      { metric: 'Platform Commission', sar: Math.round(data.totals.commission * 100) / 100 },
      { metric: 'VAT on Commission', sar: Math.round(data.totals.vat * 100) / 100 },
      { metric: 'Net Provider Earnings', sar: Math.round(data.totals.net * 100) / 100 },
    ]);
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  async settlementPdf(providerId: string, from?: string, to?: string): Promise<Buffer> {
    const data = await this.settlementData(providerId, from, to);
    return this.buildPdf(`Settlement Report — ${providerId.slice(0, 12)}`, [
      `Generated: ${new Date(data.generated_at).toISOString()}`,
      `Period: ${from || 'all'} → ${to || 'now'} · Orders: ${data.rows.length}`,
      `Gross: ${data.totals.total.toFixed(2)} SAR · Commission: ${data.totals.commission.toFixed(2)} SAR`,
      `VAT on commission: ${data.totals.vat.toFixed(2)} SAR · Net: ${data.totals.net.toFixed(2)} SAR`,
      '',
      ...data.rows.slice(0, 40).map((r: any) =>
        `${new Date(r.date).toISOString().slice(0, 10)} | ${r.order_id.slice(0, 12)} | ${r.total} SAR | comm ${r.commission} | net ${r.net_provider} | ${r.state} | ${r.payout_status}`,
      ),
    ]);
  }

  // ── 5) Provider license monitoring (auto-notify + auto-suspend) ───────────
  @Cron(CronExpression.EVERY_DAY_AT_6AM, { timeZone: 'UTC' })
  @ScheduledOnce()
  async licenseMonitorScheduled() { await this.licenseMonitor(); }

  /** Called directly by licenseMonitorRun (manual run): never skipped by a lease. */
  async licenseMonitor() {
    const now = Date.now();
    const thresholds = [30, 14, 7, 3, 1];
    // Streamed with a projection of the fields this job reads (it loaded every whole profile into memory; mongod and the worker were being OOM-killed, 2026-11).
    const profiles = this.conn.collection('provider_profiles').find(
      { license_expiry_date: { $ne: null }, status: { $ne: 'suspended' } } as any,
      { projection: { id: 1, user_id: 1, account_id: 1, market_id: 1, license_expiry_date: 1, license_warn_expiry: 1, ...Object.fromEntries(thresholds.map((t) => [`license_warn_${t}d`, 1])) }, batchSize: 200, maxTimeMS: 120_000 },
    );
    const tzByMarket = new Map<string, string | undefined>();
    for await (const p of profiles as any) {
      // A2 (owner 2026-11-17): valid through the end of the expiry day in the market's time, lapsed from the next instant (common/provider-licence.ts).
      // A-53: the market is the PROFILE's own (its market_id stamp), not the deployment's.
      const daysLeft = licenceDaysLeft(p.license_expiry_date, now, await this.licenceTimezone(p.market_id, tzByMarket));
      if (daysLeft === null) continue;

      if (daysLeft <= 0) {
        // Expired → auto-suspend + notify
        await this.conn.collection('provider_profiles').updateOne(
          { _id: p._id },
          { $set: { status: 'suspended', suspended_reason: 'license_expired', suspended_at: new Date(), public_eligibility: false, indexing_eligibility: false, license_verified: false, license_status: 'expired' } },
        );
        await restrictAccountForLicense(this.conn, p, 'license_expired').catch((e: any) => this.logger.error(`license account suspend failed ${p.id}: ${e?.message || e}`));   // B2: the account is restricted (login works, not bookable)
        await this.notify(p.user_id || p.account_id, 'تقييد الحساب — انتهاء الترخيص',
          'تم تقييد حسابك لانتهاء الترخيص المهني: لا تظهر في البحث ولا تستقبل حجوزات جديدة، ويمكنك إكمال أعمالك الحالية. يرجى تجديد الترخيص ورفعه لإعادة التفعيل.',
          { reason: 'license_expired', profile_id: p.id });
        this.events?.emit('provider.license_suspended', { account_id: p.account_id || p.user_id, profile_id: p.id });   // the app's bell and a push
        this.logger.warn(`Provider ${p.id} auto-suspended (license expired)`);
      } else if (daysLeft <= thresholds[0]) {
        // The nearest threshold at or above the days left (29 days left = the 30-day warning), so a missed run does not skip a warning.
        const bucket = [...thresholds].reverse().find((t) => daysLeft <= t) as number;
        const flag = `license_warn_${bucket}d`;
        // A renewed licence has a new expiry date: the warnings of the previous one no longer count.
        const expiryKey = new Date(p.license_expiry_date).toISOString();
        const sameExpiry = p.license_warn_expiry === expiryKey;
        if (!sameExpiry || !p[flag]) {
          await this.notify(p.user_id || p.account_id, `تنبيه: ترخيصك ينتهي خلال ${daysLeft} يوم`,
            `ترخيصك المهني ينتهي في ${new Date(p.license_expiry_date).toLocaleDateString('ar-SA')}. جدّده لتجنب التعليق التلقائي.`,
            { reason: 'license_expiring', days_left: daysLeft, profile_id: p.id });
          this.events?.emit('provider.license_expiring', { account_id: p.account_id || p.user_id, profile_id: p.id, days_left: daysLeft, bucket, expiry: expiryKey.slice(0, 10) });
          const reset = sameExpiry ? {} : Object.fromEntries(thresholds.map((t) => [`license_warn_${t}d`, false]));
          await this.conn.collection('provider_profiles').updateOne({ _id: p._id }, { $set: { ...reset, [flag]: true, license_warn_expiry: expiryKey } });
        }
      }
    }
  }

  /**
   * D2 (owner 2026-11-17): every hour, for each provider whose licence has lapsed (profile suspended for `license_expired`, the stored date still past under rule A2), the confirmed FUTURE bookings
   * are cancelled, except what starts inside the next 24 h while the lapse is under 24 h old (common/licence-lapse-cancel.ts). This only FINDS the bookings and emits one event per booking; the
   * module that owns the booking cancels it with its own provider-cancel path, which is also what refunds 100% (no money logic here). Idempotent: a cancelled booking is not found again.
   * Covered: doctors' consultations (`appointments`, and the ones of the doctors who work for a lapsed hospital or clinic), labs (`labbookings`), radiology (`radiologybookings` and the older `radiologycenterbookings`), home care (`homecarebookings`) and pharmacy (`pharmacy_allocations`, the pharmacy's part of an order).
   */
  @Cron('0 * * * *', { timeZone: 'UTC' })
  @ScheduledOnce()
  async licenceLapseSweepScheduled() { await this.licenceLapseSweep(); await this.licenceLapseSweep(Date.now(), 'admin'); }

  /**
   * `source` 'licence' (default): providers whose licence lapsed, the reference time is the lapse instant (rule A2). `source` 'admin' (lead decision 2026-11-19): providers an ADMIN suspended
   * (`suspended_reason: admin_suspended`, `suspended_at`), acting only on a suspension that was NOT lifted within 24 h (a reactivation sets the profile active, so it drops out of the selection). Then:
   * bookings starting within the next 24 h are kept, later ones are cancelled with the full refund; a booking with no scheduled time (a pharmacy allocation, an older radiology centre booking) is cancelled.
   */
  async licenceLapseSweep(now: number = Date.now(), source: 'licence' | 'admin' = 'licence'): Promise<{ profiles: number; cancel_requested: number }> {
    let profiles = 0; let requested = 0;
    const kinds = Object.values(LAPSE_KINDS);
    const types = { $in: [...new Set(kinds.flatMap((k) => k.types))] };
    const cursor = this.conn.collection('provider_profiles').find(
      (source === 'admin'
        ? { status: 'suspended', suspended_reason: 'admin_suspended', type: types, suspended_at: { $ne: null, $lte: new Date(now - LICENCE_LAPSE_KEEP_MS) } }
        : { status: 'suspended', suspended_reason: 'license_expired', type: types, license_expiry_date: { $ne: null, $lte: new Date(now) } }) as any,
      { projection: { id: 1, type: 1, account_id: 1, user_id: 1, market_id: 1, license_expiry_date: 1, suspended_at: 1 }, batchSize: 100, maxTimeMS: 60_000 },
    );
    const tzByMarket = new Map<string, string | undefined>();
    for await (const p of cursor as any) {
      let lapse: Date;
      if (source === 'admin') {
        lapse = new Date(p.suspended_at);
        if (Number.isNaN(lapse.getTime())) continue;
      } else {
        const tz = await this.licenceTimezone(p.market_id, tzByMarket);   // A-53: the profile's own market zone, as in the monitor
        if (!isLicenceLapsed(p.license_expiry_date, now, tz)) continue;   // renewed since: the date moved
        lapse = licenceLapseInstant(p.license_expiry_date, tz) as Date;
      }
      profiles++;
      // one provider type can have several kinds of booking (a radiology centre: the ops bookings and the older centre bookings)
      for (const kind of kinds.filter((k) => k.types.includes(p.type))) {
        const owner = kind.resolve ? await kind.resolve(this.conn as any, p) : kind.owner(p);
        if (!owner) continue;   // e.g. a hospital with no doctors
        const bookings = this.conn.collection(kind.collection).find(
          { ...owner, ...kind.confirmed, ...(kind.start ? { [kind.start]: { $gt: new Date(now) } } : {}) } as any,
          { projection: { _id: 0, id: 1, patient_id: 1, ...(kind.start ? { [kind.start]: 1 } : {}) }, batchSize: 200, maxTimeMS: 60_000 },
        );
        for await (const b of bookings as any) {
          // no scheduled time (a pharmacy order the pharmacy has not started, an older radiology centre booking): it "starts now", so only the 24 h grace after the lapse keeps it
          // licence source: the reference is the lapse instant (a visit inside 24 h is kept for the first 24 h). Admin source (lead 2026-11-20): the 24 h wait is already over, and what STARTS WITHIN 24 h
          // is kept while later bookings are cancelled: that is the same rule with the reference "now". A booking with no scheduled time is not "within 24 h of anything": after the gate it goes.
          const startMs = kind.start ? new Date(b[kind.start]).getTime() : source === 'admin' ? now + LICENCE_LAPSE_KEEP_MS + 1 : now + 1;
          if (!shouldCancelForLapse(startMs, now, source === 'admin' ? now : lapse.getTime())) continue;
          const event: LicenceLapseCancelEvent = { kind: kind.kind, booking_id: b.id, patient_id: b.patient_id ? String(b.patient_id) : undefined, provider_profile_id: p.id, lapse_at: lapse.toISOString() };
          this.events?.emit(LICENCE_LAPSE_CANCEL_EVENT, event);
          requested++;
        }
      }
    }
    if (requested) this.logger.warn(`licence lapse sweep: ${requested} booking(s) of ${profiles} lapsed provider(s) sent for cancellation`);
    return { profiles, cancel_requested: requested };
  }

  private async notify(userId: string, title: string, body: string, data: any) {
    if (!userId) return;
    await this.conn.collection('notifications').insertOne({ ...stampMarketFields({}),
      id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      user_id: userId, title_key: title, body_key: body,
      type: 'alert', priority: 'high', is_read: false, data,
      createdAt: new Date(), updatedAt: new Date(),
    }).catch(() => {});
  }

  /** Manual run for verification. */
  async licenseMonitorRun() { return this.licenseMonitor(); }

  // ── 6) Provider insurance matrix ──────────────────────────────────────────
  async getProviderInsurance(providerId: string): Promise<any> {
    const doc: any = await this.providerInsurance.findOne({ provider_id: providerId });
    return { provider_id: providerId, supported_companies: doc?.supported_companies || [], networks: doc?.networks || {}, tiers: doc?.tiers || {}, updated_at: doc?.updated_at || null };
  }

  async setProviderInsurance(providerId: string, companies: string[], networks?: Record<string, string[]>, tiers?: Record<string, string[]>) {
    const clean = (v: unknown) => Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x.trim()))] : [];
    const cleanMap = (m: unknown) => {
      if (!m || typeof m !== 'object') return {};
      const out: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
        if (typeof k === 'string' && k) out[k] = clean(v);
      }
      return out;
    };
    const supported = clean(companies);
    // Governance: matching config stays draft until admin approves.
    await this.conn.collection('provider_deltas').insertOne({ ...stampMarketFields({}),
      id: crypto.randomUUID(),
      provider_id: providerId,
      target: 'insurance_matrix',
      requested_changes: { supported_companies: supported, networks: cleanMap(networks), tiers: cleanMap(tiers) },
      status: 'pending',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return { ok: true, pending_review: true, provider_id: providerId, supported_companies: supported };
  }

  /** Used by the insurance workflow: does this provider accept this insurer/network/tier? */
  async acceptsInsurance(providerId: string, companyId: string, network?: string, tier?: string) {
    const doc: any = await this.providerInsurance.findOne({ provider_id: providerId });
    if (!doc || !doc.supported_companies?.length) return true; // no matrix configured = accept all (backward compatible)
    if (!doc.supported_companies.includes(companyId)) return false;
    const nets: string[] = doc.networks?.[companyId] || [];
    if (network && nets.length > 0 && !nets.includes(network)) return false;
    const tiers: string[] = doc.tiers?.[companyId] || [];
    if (tier && tiers.length > 0 && !tiers.includes(tier)) return false;
    return true;
  }

  // ── 7) Provider SLA dashboard ─────────────────────────────────────────────
  async providerSla(providerId: string, days = 30, userRole?: string): Promise<any> {
    const since = new Date(Date.now() - days * 24 * 3600 * 1000);
    // Role-aware source: pharmacy orders for pharmacy, labbookings for lab, appointments for doctor...
    const profile: any = await this.conn.collection('provider_profiles').findOne(
      { $or: [{ user_id: providerId }, { account_id: providerId }] } as any,
    );
    // JWT role wins (seeded accounts may lack a profile document)
    const type = userRole || profile?.type || 'pharmacy';
    const srcMap: Record<string, { col: string; idField: string }> = {
      pharmacy: { col: 'orders', idField: 'pharmacy_id' },
      lab: { col: 'labbookings', idField: 'provider_account_id' },
      radiology: { col: 'radiologybookings', idField: 'provider_account_id' },
      doctor: { col: 'appointments', idField: 'provider_id' },
      nursing: { col: 'homecarebookings', idField: 'assigned_provider_id' },
    };
    const src = srcMap[type] || srcMap.pharmacy;
    const orders = await this.conn.collection(src.col).find(
      { [src.idField]: providerId, createdAt: { $gte: since } } as any,
      { projection: { _id: 0, id: 1, state: 1, status: 1, createdAt: 1, state_history: 1, rating: 1 } },
    ).toArray();

    const total = orders.length || 1;
    const accepted = orders.filter((o: any) => (o.state_history || []).some((h: any) => h.to === 'ACCEPTED')).length;
    const cancelled = orders.filter((o: any) => (o.state || o.status) === 'CANCELLED').length;
    const completed = orders.filter((o: any) => ['DELIVERED', 'COMPLETED', 'REPORTED'].includes(o.state || o.status)).length;
    const noShow = orders.filter((o: any) => (o.state || o.status) === 'NO_SHOW').length;

    // avg response time (CREATED → first ACCEPTED event)
    const responseTimes = orders.map((o: any) => {
      const hist = o.state_history || [];
      const created = hist.find((h: any) => h.to === 'CREATED')?.at || o.createdAt;
      const acceptedAt = hist.find((h: any) => h.to === 'ACCEPTED')?.at;
      if (!created || !acceptedAt) return null;
      return (new Date(acceptedAt).getTime() - new Date(created).getTime()) / 1000;
    }).filter(Boolean) as number[];
    const avgResponse = responseTimes.length ? Math.round(responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length) : null;

    const ratings = orders.map((o: any) => o.rating).filter((r: any) => typeof r === 'number' && r > 0);
    const avgRating = ratings.length ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length * 10) / 10 : null;

    const lateCount = await this.conn.collection('sla_logs').countDocuments({ providerId }).catch(() => 0);

    return {
      provider_id: providerId, window_days: days,
      total_jobs: orders.length,
      acceptance_rate: Math.round(accepted / total * 100),
      cancellation_rate: Math.round(cancelled / total * 100),
      completion_rate: Math.round(completed / total * 100),
      no_show_rate: Math.round(noShow / total * 100),
      avg_response_seconds: avgResponse,
      avg_rating: avgRating,
      late_count: lateCount,
      generated_at: new Date(),
    };
  }

  // ── 8) Consent management (9 independent consents) ────────────────────────
  static CONSENT_TYPES = ['analytics', 'cookies', 'marketing', 'email', 'push_notifications', 'sms', 'ai', 'location', 'health_data'];

  async getConsents(userId: string): Promise<any> {
    const doc: any = await this.consents.findOne({ user_id: userId });
    const base = Object.fromEntries(LegalEnterpriseService.CONSENT_TYPES.map(t => [t, false]));
    return { user_id: userId, consents: { ...base, ...(doc?.consents || {}) }, updated_at: doc?.updated_at || null };
  }

  async setConsent(userId: string, type: string, value: boolean, meta: { ip?: string; device?: string }) {
    if (!LegalEnterpriseService.CONSENT_TYPES.includes(type)) {
      throw new BadRequestException(`unknown consent type: ${type}`);
    }
    await this.consents.updateOne(
      { user_id: userId },
      {
        $set: { [`consents.${type}`]: value, updated_at: new Date() },
        $push: { history: { type, value, at: new Date(), ip: meta.ip || null, device: meta.device || null } } as any,
      },
      { upsert: true },
    );
    return { ok: true, type, value };
  }

  // ── 9) Version comparison (word-level diff) ───────────────────────────────
  async diffVersions(key: string, v1Content: string, v2Content: string) {
    const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));
    const w1 = words(v1Content || '');
    const w2 = words(v2Content || '');
    const added = [...w2].filter(w => !w1.has(w));
    const removed = [...w1].filter(w => !w2.has(w));
    return { key, added_words: added.length, removed_words: removed.length, added: added.slice(0, 200), removed: removed.slice(0, 200) };
  }
}

/**
 * 16.8 - the report range is two dates or nothing. Anything else is a 400, never a silently different query: the ZAP scan
 * flagged `from=x' AND '1'='1' --` as SQL injection because an invalid date turned into a query the answer of which changed
 * with the payload. (The store is MongoDB, so it was never SQL, but unchecked input steering a query is what the finding means.)
 */
export function parseSettlementRange(from?: string, to?: string): { from?: Date; to?: Date } {
  const iso = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
  const one = (label: string, v?: string): Date | undefined => {
    if (v === undefined || v === '') return undefined;
    if (typeof v !== 'string' || !iso.test(v)) throw new BadRequestException(`invalid_${label}_date`);
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) throw new BadRequestException(`invalid_${label}_date`);
    return d;
  };
  const f = one('from', from);
  const t = one('to', to);
  if (f && t && f > t) throw new BadRequestException('from_after_to');
  return { from: f, to: t };
}
