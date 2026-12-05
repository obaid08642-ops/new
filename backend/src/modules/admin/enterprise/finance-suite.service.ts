import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { fromHalalas, percentOf as percentOfHalalas, toHalalas } from '../../../common/money';
import { halalasSum, halalasSumFirstOf } from '../../finance-engine/report-totals';
import { Cron } from '@nestjs/schedule';
import { ScheduledOnce } from '../../../common/scheduled-once';
import { reportAggregate } from '../../../common/reports/report-read';
import { v4 as uuid } from 'uuid';
import { validateReason, MIN_FINANCIAL_REASON_LENGTH, ReasonError } from '../../../common/rbac';
import { AdminAuditService } from './audit.service';
import { applyReportsMarketScope, resolveReportsMarketScope } from '../../markets/reports-market-scope';
import { COMMISSION_SERVICE_TYPES, DEFAULT_COMMISSION_PERCENT, DEFAULT_COMMISSIONS, DEFAULT_VAT_PERCENT, payoutMinimumDefault, settlementDelayDefault } from '../../../common/commission-defaults';

const PAID_STATUSES = ['paid', 'confirmed', 'succeeded'];
const VERTICALS: Record<string, string[]> = {
  consultation: ['consultation', 'appointment'],
  pharmacy: ['pharmacy-order', 'pharmacy', 'pharmacy_order'],
  lab: ['lab-booking', 'lab'],
  radiology: ['radiology-booking', 'radiology'],
  nursing: ['nursing', 'homecare', 'home_care'],
};

/** The service type (CommissionResolver key) charged for each reporting vertical. */
const SERVICE_OF_VERTICAL: Record<string, string> = { consultation: 'doctor', pharmacy: 'pharmacy', lab: 'lab', radiology: 'radiology', nursing: 'nursing' };

function verticalOf(bookingKind: unknown): string {
  const k = String(bookingKind || '').toLowerCase();
  for (const [v, aliases] of Object.entries(VERTICALS)) if (aliases.includes(k)) return v;
  return 'other';
}

export type Granularity = 'day' | 'week' | 'month';

/** Pure date-bucket key used by the revenue series (unit-tested). */
export function bucketKey(d: Date, g: Granularity): string {
  const dt = new Date(d);
  if (g === 'day') return dt.toISOString().slice(0, 10);
  if (g === 'week') {
    const t = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
    const dayNum = (t.getUTCDay() + 6) % 7; // Monday=0
    t.setUTCDate(t.getUTCDate() - dayNum);
    return `W${t.toISOString().slice(0, 10)}`;
  }
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** `gross` is SAR for display; `gross_halalas` is the exact integer the figures are added in (R11 P2 read path). */
export interface RevenueRow { bucket: string; vertical: string; gross: number; count: number; gross_halalas: number }

/** A payment's halalas: the integer shadow when present, else its legacy double converted exactly. */
const paymentHalalas = (p: { amount?: unknown; amount_halalas?: unknown }): number => {
  if (typeof p.amount_halalas === 'number' && Number.isSafeInteger(p.amount_halalas)) return p.amount_halalas;
  const n = Number(p.amount || 0);
  return Number.isFinite(n) ? toHalalas(n) : 0;
};
const rowHalalas = (r: RevenueRow): number => (Number.isSafeInteger(r.gross_halalas) ? r.gross_halalas : toHalalas(r.gross));

export function seriesToRows(payments: Array<{ paid_at?: Date; createdAt?: Date; amount?: number; amount_halalas?: number; booking_kind?: string }>, g: Granularity): RevenueRow[] {
  const map = new Map<string, RevenueRow>();
  for (const p of payments) {
    const when = p.paid_at || p.createdAt;
    if (!when) continue;
    const bucket = bucketKey(new Date(when), g);
    const vertical = verticalOf(p.booking_kind);
    const key = `${bucket}|${vertical}`;
    const row = map.get(key) || { bucket, vertical, gross: 0, count: 0, gross_halalas: 0 };
    row.gross_halalas += paymentHalalas(p);
    row.gross = fromHalalas(row.gross_halalas);
    row.count += 1;
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
}

/** Pure MoM delta — current vs previous equal-length window per vertical. */
export function momComparison(rows: RevenueRow[], from: Date, to: Date, prevRows: RevenueRow[]) {
  const sumByVertical = (list: RevenueRow[]) => {
    const m: Record<string, { gross: number; count: number }> = {};   // gross in whole halalas
    for (const r of list) {
      m[r.vertical] = m[r.vertical] || { gross: 0, count: 0 };
      m[r.vertical].gross += rowHalalas(r);
      m[r.vertical].count += r.count;
    }
    return m;
  };
  const cur = sumByVertical(rows.filter((r) => r.bucket >= bucketKey(from, 'day') && r.bucket <= bucketKey(to, 'day')));
  const prevMap = sumByVertical(prevRows);
  const out: Array<{ vertical: string; current: number; previous: number; delta_pct: number | null }> = [];
  for (const [vertical, c] of Object.entries(cur)) {
    const prev = prevMap[vertical]?.gross || 0;
    out.push({ vertical, current: fromHalalas(c.gross), previous: fromHalalas(prev), delta_pct: prev > 0 ? Math.round(((c.gross - prev) / prev) * 1000) / 10 : null });
  }
  return out.sort((a, b) => b.current - a.current);
}

@Injectable()
export class FinanceSuiteService {
  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly audit: AdminAuditService,
  ) {}

  /** The commission config the money paths read; seeded with the defaults when none exists (same as the legal service). */
  private async commissionConfig(): Promise<any> {
    const col = this.conn.collection('finance_config');
    const existing = await col.findOne({ key: 'commissions' });
    if (existing) return existing;
    await col.updateOne({ key: 'commissions' }, { $setOnInsert: { key: 'commissions', ...DEFAULT_COMMISSIONS, updatedAt: new Date() } }, { upsert: true });
    return col.findOne({ key: 'commissions' });
  }

  // ── Revenue ──────────────────────────────────────────────────

  async revenue(opts: { from: string; to: string; granularity: Granularity }) {
    const from = new Date(opts.from);
    const to = new Date(opts.to);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || from > to) throw new BadRequestException('invalid_date_range');
    const spanMs = to.getTime() - from.getTime();

    const matchPaid = (f: Date, t: Date) => ({
      status: { $in: PAID_STATUSES },
      $or: [{ paid_at: { $gte: f, $lte: t } }, { paid_at: null, createdAt: { $gte: f, $lte: t } }],
    });

    // M-05: the market FILTER dimension only — every figure below is computed exactly as before, over the scoped rows.
    const scope = resolveReportsMarketScope();
    const [curPayments, prevPayments] = await Promise.all([
      this.conn.collection('moyasar_payments').find(applyReportsMarketScope(matchPaid(from, to), scope))
        .project({ paid_at: 1, createdAt: 1, amount: 1, amount_halalas: 1, booking_kind: 1 }).toArray(),
      this.conn.collection('moyasar_payments').find(applyReportsMarketScope(matchPaid(new Date(from.getTime() - spanMs - 1), new Date(from.getTime() - 1)), scope))
        .project({ paid_at: 1, createdAt: 1, amount: 1, amount_halalas: 1, booking_kind: 1 }).toArray(),
    ]);

    const rows = seriesToRows(curPayments as any[], opts.granularity);
    const buckets = [...new Set(rows.map((r) => r.bucket))].sort();
    const series = buckets.map((b) => {
      const entry: any = { bucket: b };
      let total = 0;   // whole halalas
      for (const r of rows.filter((x) => x.bucket === b)) {
        entry[r.vertical] = fromHalalas(r.gross_halalas);
        total += r.gross_halalas;
      }
      entry.total = fromHalalas(total);
      return entry;
    });

    const mom = momComparison(rows, from, to, seriesToRows(prevPayments as any[], opts.granularity));
    const refundsAgg = await reportAggregate(this.conn, 'moyasar_payments', [
      { $match: applyReportsMarketScope({ status: 'refunded', refunded_at: { $gte: from, $lte: to } }, scope) },
      { $group: { _id: null, total: { $sum: '$refunded_amount' }, n: { $sum: 1 } } },
    ]).toArray().catch(() => []);
    const walletRefundsAgg = await reportAggregate(this.conn, 'wallet_transactions', [
      { $match: applyReportsMarketScope({ type: 'credit', referenceType: 'refund', createdAt: { $gte: from, $lte: to } }, scope) },
      { $group: { _id: null, total: { $sum: '$amount' }, n: { $sum: 1 } } },
    ]).toArray().catch(() => []);

    return {
      granularity: opts.granularity,
      range: { from: opts.from, to: opts.to },
      series,
      mom,
      refunds: {
        gateway_refunded: Math.round((refundsAgg[0]?.total || 0) * 100) / 100,
        wallet_credits_issued: Math.round((walletRefundsAgg[0]?.total || 0) * 100) / 100,
      },
      totals: mom.reduce((a, r) => ({ ...a, [r.vertical]: r.current }), {} as Record<string, number>),
    };
  }

  /**
   * Commissions & VAT — computed SERVER-SIDE from finance_config (plan C:
   * removes the conflicting client-side computation).
   */
  async commissions(opts: { from: string; to: string }) {
    const from = new Date(opts.from);
    const to = new Date(opts.to);
    if (isNaN(from.getTime()) || isNaN(to.getTime())) throw new BadRequestException('invalid_date_range');
    const cfg: any = await this.commissionConfig();
    // The same percent and VAT the settlement writes to the ledger (provider-ops creditEarning, pharmacy allocation):
    // service_types.<type>.percent (default 10) and tax.vat_percent (default 15). The report used its own `rates`
    // field before, which no payment read, so the screen and the money could disagree.
    const percentOf = (t: string): number => Number(cfg?.service_types?.[t]?.percent ?? DEFAULT_COMMISSION_PERCENT);
    const percents: Record<string, number> = Object.fromEntries(COMMISSION_SERVICE_TYPES.map((t) => [t, percentOf(t)]));
    const vatPercent = Number(cfg?.tax?.vat_percent ?? DEFAULT_VAT_PERCENT);
    const vatRate = vatPercent / 100;
    const rateOf = async (vertical: string): Promise<number> => percentOf(SERVICE_OF_VERTICAL[vertical] || vertical) / 100;
    const payments = await this.conn.collection('moyasar_payments').find(applyReportsMarketScope({
      status: { $in: PAID_STATUSES },
      $or: [{ paid_at: { $gte: from, $lte: to } }, { paid_at: null, createdAt: { $gte: from, $lte: to } }],
    }, resolveReportsMarketScope())).project({ amount: 1, amount_halalas: 1, booking_kind: 1 }).toArray();

    const rates: Record<string, number> = {};
    // R11 P2: every figure is whole halalas (the `amount_halalas` shadow, the double only where it is missing); converted to SAR once, at the end
    type Row = { gross: number; commission: number; vat: number; net_to_provider: number; count: number };
    const byVertical: Record<string, Row> = {};
    for (const p of payments as any[]) {
      const v = verticalOf(p.booking_kind);
      const gross = paymentHalalas(p);
      const rate = rates[v] ?? (rates[v] = await rateOf(v));
      const commission = percentOfHalalas(gross, rate * 100);
      const vat = percentOfHalalas(commission, vatPercent);
      const row = byVertical[v] || { gross: 0, commission: 0, vat: 0, net_to_provider: 0, count: 0 };
      row.gross += gross; row.commission += commission; row.vat += vat; row.net_to_provider += gross - commission; row.count += 1;
      byVertical[v] = row;
    }
    const round = (o: Row) => ({ gross: fromHalalas(o.gross), commission: fromHalalas(o.commission), vat: fromHalalas(o.vat), net_to_provider: fromHalalas(o.net_to_provider), count: o.count });
    const totals = Object.values(byVertical).reduce((a: Row, r: Row) => ({
      gross: a.gross + r.gross, commission: a.commission + r.commission, vat: a.vat + r.vat, net_to_provider: a.net_to_provider + r.net_to_provider, count: a.count + r.count,
    }), { gross: 0, commission: 0, vat: 0, net_to_provider: 0, count: 0 });
    for (const v of Object.keys(SERVICE_OF_VERTICAL)) if (rates[v] === undefined) rates[v] = await rateOf(v);
    return {
      config_used: {
        percents, vat_percent: Math.round(vatRate * 10000) / 100,
        rates, vat_rate: vatRate, source: 'finance_config:commissions',
        minimum_payout_sar: Number(cfg?.payout_schedule?.minimum_payout_sar ?? payoutMinimumDefault()),
        settlement_delay_days: Number(cfg?.settlement?.delay_days?.default ?? settlementDelayDefault()),
      },
      by_vertical: Object.fromEntries(Object.entries(byVertical).map(([k, v]) => [k, round(v)])),
      totals: round(totals),
    };
  }

  /**
   * Edit the commission percent of each service type and the VAT percent: the same fields CommissionResolver and
   * readVatRate read, so a change here changes what the next order is charged (before, this wrote `rates`/`vat_rate`,
   * which only this report read). Every change is audited and kept in commission_history.
   */
  async upsertCommissionConfig(body: { percents?: Record<string, number>; vat_percent?: number; minimum_payout_sar?: number; settlement_delay_days?: number }, admin: any, rawReason: unknown) {
    const reason = validateReason(rawReason, MIN_FINANCIAL_REASON_LENGTH);
    const before: any = await this.commissionConfig();
    const $set: any = { updatedAt: new Date(), updated_by: admin.id };
    const percents = body?.percents && typeof body.percents === 'object' ? body.percents : {};
    for (const [k, v] of Object.entries(percents)) {
      if (!COMMISSION_SERVICE_TYPES.includes(k)) throw new BadRequestException(`unknown_service_type:${k}`);
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 90) throw new BadRequestException(`percent_out_of_range:${k}`);
      $set[`service_types.${k}.percent`] = n;
    }
    if (body?.vat_percent !== undefined) {
      const vp = Number(body.vat_percent);
      if (!Number.isFinite(vp) || vp < 0 || vp > 50) throw new BadRequestException('vat_percent_out_of_range');
      $set['tax.vat_percent'] = vp;
    }
    // The payout minimum and the escrow delay had no admin writer after the commissions routes were merged here.
    if (body?.minimum_payout_sar !== undefined) $set['payout_schedule.minimum_payout_sar'] = Number(body.minimum_payout_sar);
    if (body?.settlement_delay_days !== undefined) $set['settlement.delay_days.default'] = Number(body.settlement_delay_days);
    if (Object.keys($set).length === 2) throw new BadRequestException('nothing_to_update');
    await this.conn.collection('finance_config').updateOne({ key: 'commissions' }, { $set });
    const after: any = await this.conn.collection('finance_config').findOne({ key: 'commissions' }, { projection: { _id: 0 } });
    const pick = (d: any) => ({ service_types: d?.service_types ?? null, tax: d?.tax ?? null, payout_schedule: d?.payout_schedule ?? null, settlement: d?.settlement ?? null });
    await this.audit.write({
      action: 'finance_config_update', actor: admin, target_type: 'finance_config', target_id: 'commissions',
      reason, before: pick(before), after: pick(after),
    });
    await this.conn.collection('commission_history').insertOne({
      before: pick(before), after: pick(after), effective_date: new Date(), changed_by: admin.id, reason, timestamp: new Date(),
    });
    return after;
  }

  // ── Reconciliation ───────────────────────────────────────────

  /** Daily Moyasar ↔ platform ledger diff report. */
  async reconciliation(dateStr: string) {
    const day = new Date(dateStr);
    if (isNaN(day.getTime())) throw new BadRequestException('invalid_date');
    const start = new Date(day.toISOString().slice(0, 10));
    const end = new Date(start.getTime() + 86_400_000);

    const scope = resolveReportsMarketScope();
    const gateway = await reportAggregate(this.conn, 'moyasar_payments', [
      { $match: applyReportsMarketScope({ status: { $in: PAID_STATUSES }, $or: [{ paid_at: { $gte: start, $lt: end } }, { paid_at: null, createdAt: { $gte: start, $lt: end } }] }, scope) },
      { $group: { _id: '$booking_kind', total: halalasSum('amount'), n: { $sum: 1 }, ids: { $push: '$booking_id' } } },   // whole halalas (R11 P2)
    ]).toArray().catch(() => []);

    // Platform side: bookings whose payment_status marks them paid on that day.
    const kinds: Array<{ label: string; collection: string; stateField?: string }> = [
      { label: 'pharmacy', collection: 'orders' },
      { label: 'lab', collection: 'labbookings' },
      { label: 'radiology', collection: 'radiologybookings' },
      { label: 'nursing', collection: 'homecarebookings' },
      { label: 'consultation', collection: 'appointments' },
    ];
    const platformRows: any[] = [];
    for (const k of kinds) {
      const agg = await reportAggregate(this.conn, k.collection, [
        { $match: applyReportsMarketScope({ payment_status: { $in: ['paid', 'confirmed'] }, paid_at: { $gte: start, $lt: end } }, scope) },
        { $group: { _id: null, total: halalasSumFirstOf(['total_price', 'total']), n: { $sum: 1 }, ids: { $push: '$id' } } },   // whole halalas (R11 P2)
      ]).toArray().catch(() => []);
      if (agg.length) platformRows.push({ vertical: k.label, total: fromHalalas(Number(agg[0].total) || 0), n: agg[0].n });
    }
    const gatewayHalalas = (gateway as any[]).reduce((a: number, g: any) => a + (Number(g.total) || 0), 0);
    const platformHalalas = platformRows.reduce((a: number, r: any) => a + toHalalas(Number(r.total) || 0), 0);
    const gatewayTotal = fromHalalas(gatewayHalalas);
    const platformTotal = fromHalalas(platformHalalas);

    const diffs: Array<{ type: string; detail: string }> = [];
    for (const g of gateway as any[]) {
      const mapped = platformRows.find((p) => VERTICALS[p.vertical]?.some(() => true));
      void mapped;
      diffs.push({ type: 'gateway_row', detail: `${g._id}: ${fromHalalas(Number(g.total) || 0)} SAR across ${g.n} payments` });
    }
    for (const p of platformRows) diffs.push({ type: 'platform_row', detail: `${p.vertical}: ${p.total} SAR across ${p.n} bookings` });

    return {
      date: dateStr,
      gateway_total_sar: gatewayTotal,
      platform_total_sar: platformTotal,
      variance_sar: fromHalalas(gatewayHalalas - platformHalalas),
      gateway_rows: (gateway as any[]).map((g) => ({ kind: g._id, total: fromHalalas(Number(g.total) || 0), count: g.n })),
      platform_rows: platformRows,
      note: 'variance ≠ 0 ⇒ investigate refunded-but-marked-paid or COD/wallet flows missing gateway records',
    };
  }

  // ── Payouts: one state machine, maker-checker ────────────────
  //
  //   PENDING_ADMIN_APPROVAL ──approve──▶ APPROVED_FOR_PAYOUT ──execute──▶ PAID
  //          │  (amount ≥ threshold: AWAITING_SECOND_APPROVAL, a second distinct admin)
  //          └──reject (from any open state, releases the locked balance)──▶ REJECTED
  //
  // PAID and REJECTED are final. The provider app, the admin payouts page and the finance suite all read these states.

  private get withdrawals() { return this.conn.collection('providerwithdrawals'); }
  /** The amount from which a second, distinct admin must approve: the finance approval config, else PAYOUT_DUAL_APPROVAL_SAR, else 10000. */
  private async dualThreshold(): Promise<number> {
    const cfg: any = await this.conn.collection('finance_config').findOne({ key: 'approval' }).catch(() => null);
    const configured = Number(cfg?.large_payout_sar);
    return Number.isFinite(configured) && configured > 0 ? configured : Number(process.env.PAYOUT_DUAL_APPROVAL_SAR || 10000);
  }
  private reservation(w: any) {
    return this.conn.collection('platformledgerentries').findOne({ type: 'payout', state: 'locked', ref_type: 'withdrawal_reservation', ref_id: w.id, provider_account_id: w.provider_id });
  }

  /** Display names for provider accounts (the payout queue shows who is being paid): the account's own name, else the profile's. */
  async providerNames(ids: unknown[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const list = [...new Set((ids || []).filter(Boolean).map(String))];
    if (!list.length) return out;
    const accounts: any[] = await this.conn.collection('provider_accounts')
      .find({ $or: [{ id: { $in: list } }, { user_id: { $in: list } }] } as any)
      .project({ _id: 0, id: 1, user_id: 1, full_name: 1, name: 1 }).toArray().catch(() => []);
    for (const a of accounts) {
      const n = a.full_name || a.name;
      if (n) for (const k of [a.id, a.user_id]) if (k) out.set(String(k), String(n));
    }
    const missing = list.filter((i) => !out.has(i));
    if (missing.length) {
      const profiles: any[] = await this.conn.collection('provider_profiles')
        .find({ $or: [{ account_id: { $in: missing } }, { user_id: { $in: missing } }, { id: { $in: missing } }] } as any)
        .project({ _id: 0, id: 1, account_id: 1, user_id: 1, full_name: 1, name: 1, display_name: 1 }).toArray().catch(() => []);
      for (const pr of profiles) {
        const n = pr.display_name || pr.full_name || pr.name;
        if (n) for (const k of [pr.account_id, pr.user_id, pr.id]) if (k && !out.has(String(k))) out.set(String(k), String(n));
      }
    }
    return out;
  }

  async payoutQueue(status?: string, page = 1, limit = 25) {
    const q: any = status ? { state: String(status).toUpperCase() } : {};
    const l = Math.min(100, Math.max(1, limit));
    const [items, total, byState, threshold] = await Promise.all([
      this.withdrawals.find(q).sort({ createdAt: -1 }).skip((page - 1) * l).limit(l)
        .project({ _id: 0 }).toArray(),
      this.withdrawals.countDocuments(q),
      this.withdrawals.aggregate([{ $group: { _id: '$state', n: { $sum: 1 }, amount: { $sum: '$amount' } } }]).toArray().catch(() => []),
      this.dualThreshold(),
    ]);
    const names = await this.providerNames((items as any[]).map((w) => w.provider_id));
    return {
      data: (items as any[]).map((w) => ({ ...w, provider_name: names.get(String(w.provider_id)) || null })),
      total, page, pages: Math.ceil(total / l),
      dual_approval_threshold_sar: threshold,
      by_state: (byState as any[]).map((s) => ({ state: s._id, count: s.n, amount: s.amount })),
    };
  }

  /**
   * Approve or reject. Approval is two-step (maker then checker) from the dual-approval threshold up; the same admin may never
   * approve twice, nor approve a payout of their own. A reject, from any open state, gives the locked balance back to the provider.
   */
  async approvePayout(id: string, admin: any, rawReason: unknown, decision: 'approve' | 'reject') {
    const reason = validateReason(rawReason, MIN_FINANCIAL_REASON_LENGTH);
    const w: any = await this.withdrawals.findOne({ id });
    if (!w) throw new NotFoundException('payout_not_found');
    if (admin.id === w.provider_id) throw new ForbiddenException('cannot_approve_own_payout');
    if (['PAID', 'COMPLETED', 'REJECTED'].includes(String(w.state))) throw new BadRequestException(`already_${String(w.state).toLowerCase()}`);

    if (decision === 'reject') {
      const res = await this.withdrawals.updateOne({ id, state: { $in: ['PENDING_ADMIN_APPROVAL', 'AWAITING_SECOND_APPROVAL', 'APPROVED_FOR_PAYOUT'] } }, {
        $set: { state: 'REJECTED', rejected_by: admin.id, rejected_at: new Date(), rejection_reason: reason, note: reason, decided_at: new Date() },
      });
      if (!res.modifiedCount) throw new BadRequestException('not_rejectable_in_state_' + w.state);
      // the balance reserved for this request goes back to the provider
      await this.conn.collection('platformledgerentries').updateOne(
        { type: 'payout', state: 'locked', ref_type: 'withdrawal_reservation', ref_id: id, provider_account_id: w.provider_id },
        { $set: { state: 'released', released_at: new Date(), release_reason: reason } },
      );
      await this.audit.write({
        action: 'payout_reject', actor: admin, target_type: 'providerwithdrawals', target_id: id,
        reason, before: { state: w.state }, after: { state: 'REJECTED' },
      });
      return { ok: true, id, state: 'REJECTED' };
    }

    if (!['PENDING_ADMIN_APPROVAL', 'AWAITING_SECOND_APPROVAL'].includes(String(w.state))) throw new BadRequestException('not_approvable_in_state_' + w.state);
    const needsDual = Number(w.amount) >= await this.dualThreshold();

    if (needsDual) {
      if (!w.approved_stage_one_by) {
        // the state is the claim: a payout that was rejected (or taken by another admin) since it was read is not moved on
        const claim = await this.withdrawals.updateOne({ id, state: 'PENDING_ADMIN_APPROVAL' }, {
          $set: { approved_stage_one_by: admin.id, approved_stage_one_name: admin.full_name || admin.email || admin.id, approved_stage_one_at: new Date(), state: 'AWAITING_SECOND_APPROVAL' },
        });
        if (!claim.modifiedCount) throw new BadRequestException('payout_state_changed');
        await this.audit.write({
          action: 'payout_approve_stage_one', actor: admin, target_type: 'providerwithdrawals', target_id: id,
          reason, before: { state: w.state }, after: { state: 'AWAITING_SECOND_APPROVAL' },
          meta: { amount: w.amount, dual_required: true },
        });
        return { ok: true, id, state: 'AWAITING_SECOND_APPROVAL', message: 'stage_one_recorded_second_distinct_admin_required' };
      }
      if (w.approved_stage_one_by === admin.id) throw new ForbiddenException('dual_approval_requires_distinct_admins');
      const claim = await this.withdrawals.updateOne({ id, state: 'AWAITING_SECOND_APPROVAL' }, {
        $set: {
          state: 'APPROVED_FOR_PAYOUT', approved_by: admin.id, approved_by_name: admin.full_name || admin.email || admin.id, approved_at: new Date(),
          approval_reason: reason, batch_id: `pb_${uuid().slice(0, 12)}`,
        },
      });
      if (!claim.modifiedCount) throw new BadRequestException('payout_state_changed');
      await this.audit.write({
        action: 'payout_approve_final', actor: admin, target_type: 'providerwithdrawals', target_id: id,
        reason, before: { state: w.state }, after: { state: 'APPROVED_FOR_PAYOUT' },
        meta: { amount: w.amount, stage_one_by: w.approved_stage_one_by },
      });
      return { ok: true, id, state: 'APPROVED_FOR_PAYOUT' };
    }

    // Below threshold: single approval suffices (still audited, still not self).
    const claim = await this.withdrawals.updateOne({ id, state: { $in: ['PENDING_ADMIN_APPROVAL', 'AWAITING_SECOND_APPROVAL'] } }, {
      $set: { state: 'APPROVED_FOR_PAYOUT', approved_by: admin.id, approved_by_name: admin.full_name || admin.email || admin.id, approved_at: new Date(), approval_reason: reason },
    });
    if (!claim.modifiedCount) throw new BadRequestException('payout_state_changed');
    await this.audit.write({
      action: 'payout_approve_single', actor: admin, target_type: 'providerwithdrawals', target_id: id,
      reason, before: { state: w.state }, after: { state: 'APPROVED_FOR_PAYOUT' },
      meta: { amount: w.amount },
    });
    return { ok: true, id, state: 'APPROVED_FOR_PAYOUT' };
  }

  /**
   * The last step: the admin records that the transfer to the provider's bank account was made. Only an approved payout can be
   * paid (every approval it needed has been taken), once: the locked balance becomes a cleared payout and the request becomes PAID.
   */
  async executePayout(id: string, admin: any, rawReason: unknown) {
    const reason = validateReason(rawReason, MIN_FINANCIAL_REASON_LENGTH);
    const w: any = await this.withdrawals.findOne({ id });
    if (!w) throw new NotFoundException('payout_not_found');
    if (admin.id === w.provider_id) throw new ForbiddenException('cannot_approve_own_payout');
    if (String(w.state) !== 'APPROVED_FOR_PAYOUT') throw new BadRequestException('not_executable_in_state_' + w.state);
    const reservation: any = await this.reservation(w);
    if (!reservation || Number(reservation.amount) !== Number(w.amount)) throw new BadRequestException('withdrawal_reservation_missing_or_mismatched');

    // the state is the claim: of two concurrent executions only one moves it to PAID
    const res = await this.withdrawals.updateOne({ id, state: 'APPROVED_FOR_PAYOUT' }, {
      $set: { state: 'PAID', paid_by: admin.id, paid_by_name: admin.full_name || admin.email || admin.id, paid_at: new Date(), decided_at: new Date(), payment_reason: reason },
    });
    if (!res.modifiedCount) throw new BadRequestException('not_executable_in_state_PAID');
    await this.conn.collection('platformledgerentries').updateOne(
      { id: reservation.id, state: 'locked' },
      { $set: { state: 'cleared', cleared_at: new Date(), actor_id: admin.id } },
    );
    await this.audit.write({
      action: 'payout_executed', actor: admin, target_type: 'providerwithdrawals', target_id: id,
      reason, before: { state: 'APPROVED_FOR_PAYOUT' }, after: { state: 'PAID' }, meta: { amount: w.amount, provider_id: w.provider_id },
    });
    return { ok: true, id, state: 'PAID' };
  }

  /**
   * `executePayout` claims APPROVED_FOR_PAYOUT -> PAID first and clears the locked reservation second. A crash between the two leaves a PAID payout whose reservation stays
   * `locked`: the provider is still charged once (the lock holds the amount) but the ledger shows no cleared payout. Every 10 minutes the payouts paid in the last 7 days
   * (more than 5 minutes ago) get their reservation cleared if it is still locked. Idempotent: a cleared reservation no longer matches.
   */
  @Cron('*/10 * * * *', { timeZone: 'UTC' })
  @ScheduledOnce({ ttlMs: 5 * 60_000, holdMs: 60_000 })
  async clearPaidReservations(now: Date = new Date()): Promise<number> {
    const paid: any[] = await this.withdrawals.find({ state: 'PAID', paid_at: { $gte: new Date(now.getTime() - 7 * 86_400_000), $lte: new Date(now.getTime() - 5 * 60_000) } }).limit(200).toArray();
    let fixed = 0;
    for (const w of paid) {
      const res = await this.conn.collection('platformledgerentries').updateOne(
        { type: 'payout', state: 'locked', ref_type: 'withdrawal_reservation', ref_id: w.id, provider_account_id: w.provider_id },
        { $set: { state: 'cleared', cleared_at: now, actor_id: w.paid_by ?? null } },
      );
      if (res.modifiedCount) fixed += 1;
    }
    return fixed;
  }

  /** Detailed provider account statement (orders + payouts + ledger). */
  async providerStatement(providerId: string, from?: string, to?: string) {
    if (!providerId) throw new BadRequestException('provider_id_required');
    const range: any = {
      ...(from ? { $gte: new Date(from) } : {}),
      ...(to ? { $lte: new Date(to) } : {}),
    };
    const hasRange = Object.keys(range).length > 0;

    const entries = this.conn.collection('platformledgerentries');
    const match: any = hasRange ? { provider_account_id: providerId, createdAt: range } : { provider_account_id: providerId };
    const ledger = await entries.find(match).sort({ createdAt: -1 }).limit(300).project({ _id: 0 }).toArray();
    const payouts = await this.withdrawals
      .find(hasRange ? { provider_id: providerId, createdAt: range } : { provider_id: providerId })
      .sort({ createdAt: -1 }).limit(100).project({ _id: 0 }).toArray();

    // The totals cover EVERY entry in the range, not only the 300 newest rows shown below (a busy provider has far more, and the balance was wrong).
    const groups: any[] = await entries.aggregate([{ $match: match }, { $group: { _id: { type: '$type', state: '$state' }, amount: { $sum: '$amount' } } }]).toArray();
    const summary = { earned_cleared: 0, earned_pending: 0, paid_out: 0, debits: 0, locked: 0 };
    for (const g of groups) {
      const { type, state } = g._id || {};
      const amount = Number(g.amount || 0);
      if (state === 'locked') summary.locked += amount;
      else if (['provider_earning', 'bonus', 'referral'].includes(type) && state === 'cleared') summary.earned_cleared += amount;
      else if (type === 'provider_earning' && state === 'pending') summary.earned_pending += amount;
      else if (type === 'payout' && state === 'cleared') summary.paid_out += amount;
      else if (['provider_debit', 'penalty', 'chargeback'].includes(type)) summary.debits += amount;
    }

    return {
      provider_id: providerId,
      summary: Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, Math.round(Number(v) * 100) / 100])),
      // what the provider can withdraw: money held for an open withdrawal request is not available again
      balance_available: Math.round((summary.earned_cleared - summary.paid_out - summary.debits - summary.locked) * 100) / 100,
      ledger, payouts,
    };
  }
}
