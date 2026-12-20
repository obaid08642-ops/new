import { Controller, Get, Query, Res, UseGuards, BadRequestException, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { Response } from 'express';
import { JwtAuthGuard, Roles } from '../../../common/auth.guard';
import { ShedOnOverload } from '../../../common/load-shedding.guard';
import { UserRole } from '../../../common/enums';
import { IsDateString, IsIn, IsOptional } from 'class-validator';
import { Permission, RequirePermissions } from '../../../common/permissions';
import { applyReportsMarketScope, resolveReportsMarketScope } from '../../markets/reports-market-scope';
import { buildReportsXlsxBuffer, sendReportsCsv } from './report-export.helpers';
import { ReportsExportGuard } from './reports-export.guard';

export class ReportsQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsIn(['day', 'service', 'status', 'state', 'gateway', 'city', 'type', 'market'])
  group_by?: string;

  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: string;
}

const DAY = { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } };

/**
 * P6.x-1: operational reports over live aggregates (no constants).
 * Revenue from `transactions` (paid, net of refunds); orders from `orders`;
 * bookings as a union across the five booking collections; providers/patients
 * from profile/user creation. Every endpoint also serves ?format=csv and ?format=xlsx.
 * M-05: every report over a market-stamped collection is filtered by the request's resolved
 * market (see reports-market-scope.ts); reports whose collections are NOT in the scoped set
 * (insurance, payouts, disputes, audit) stay global until those collections join it.
 */
@Controller('admin/reports')
@ShedOnOverload() // 14.17: admin reports shed first under overload
@UseGuards(JwtAuthGuard, ReportsExportGuard)
@Roles(UserRole.ADMIN)
// S4-3: JSON reads require analytics.read (the permission the admin nav
// itself declares for /admin/reports); the ?format=csv|xlsx export path is
// gated separately by ReportsExportGuard (DATA_EXPORT + step-up + audit).
@RequirePermissions(Permission.ANALYTICS_READ)
export class AdminReportsController {
  constructor(@InjectConnection() private conn: Connection) {}

  private readonly logger = new Logger(AdminReportsController.name);

  /**
   * ADMIN F-7: every aggregation in this controller used to end in
   * .catch(() => []) — a database outage returned { rows: [] },
   * indistinguishable from a genuinely empty period (the exact failure mode
   * the CRM sections eliminated with degraded flags, FP-A-34). A failed read
   * now marks its response degraded: the JSON body carries degraded: true
   * and exports carry the x-report-degraded header, so the console can show
   * a degraded banner instead of false zeros.
   */
  private flagDegraded(res: Response | undefined, degraded: boolean) {
    if (degraded && res) res.setHeader('x-report-degraded', '1');
  }

  private window(q: ReportsQueryDto): any {
    const match: any = {};
    const from = q.from ? new Date(q.from) : null;
    const to = q.to ? new Date(q.to) : null;
    if ((from && isNaN(+from)) || (to && isNaN(+to))) throw new BadRequestException('bad_date_range');
    if (from && to && +to - +from > 366 * 86400000) throw new BadRequestException('range_too_wide');
    if (from || to) {
      match.createdAt = {};
      if (from) match.createdAt.$gte = from;
      if (to) match.createdAt.$lte = to;
    }
    return match;
  }

  private groupKey(groupBy: string | undefined, fallback: any = DAY): any {
    switch (groupBy) {
      // 'day' must be explicit: reports whose fallback is not DAY (insurance -> $state) ignored it.
      case 'day': return DAY;
      case 'state': return '$state';
      case 'service': return '$booking_kind';
      case 'status': return '$status';
      case 'gateway': return '$gateway';
      case 'city': return { $ifNull: ['$city', 'unknown'] };
      case 'type': return { $ifNull: ['$type', 'unknown'] };
      // M-05: the market dimension — buckets are the rows' stamped market_id.
      case 'market': return '$market_id';
      default: return fallback;
    }
  }

  private csv(res: Response, name: string, rows: any[]) {
    // FP-A-39: delegates to the shared reports-shape helper (identical output).
    sendReportsCsv(res, name, rows);
  }

  private maybeCsv(res: Response | undefined, name: string, rows: any[], format?: string) {
    if (format === 'csv' && res) {
      this.csv(res, name, rows);
      return true;
    }
    return false;
  }

  /** R6-7: same rows as CSV, as a real .xlsx workbook (exceljs is a backend dep). */
  private async xlsx(res: Response, name: string, rows: any[]) {
    // FP-A-39: workbook built by the shared reports-shape helper (identical output).
    const buf: Buffer = await buildReportsXlsxBuffer(rows);
    res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('content-disposition', `attachment; filename="${name}.xlsx"`);
    res.send(Buffer.from(buf));
  }

  private async maybeXlsx(res: Response | undefined, name: string, rows: any[], format?: string) {
    if (format === 'xlsx' && res) {
      await this.xlsx(res, name, rows);
      return true;
    }
    return false;
  }

  @Get('revenue')
  async revenue(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    const match = applyReportsMarketScope({ status: 'paid', ...this.window(q) }, resolveReportsMarketScope());
    const rows: any[] = await this.conn.collection('transactions').aggregate([
      { $match: match },
      { $group: { _id: this.groupKey(q.group_by), gross: { $sum: '$amount' }, refunded: { $sum: { $ifNull: ['$refunded_amount', 0] } }, count: { $sum: 1 } } },
      { $project: { bucket: '$_id', gross: 1, refunded: 1, net: { $subtract: ['$gross', '$refunded'] }, count: 1, _id: 0 } },
      { $sort: { bucket: 1 } },
    ]).toArray();
    if (this.maybeCsv(res, 'revenue', rows, format) || await this.maybeXlsx(res, 'revenue', rows, format)) return;
    return { group_by: q.group_by || 'day', rows };
  }

  @Get('orders')
  async orders(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    // Pharmacy orders live in pharmacy_orders; `orders` only holds legacy rows. Sum both per bucket.
    const merged = new Map<string, { bucket: any; count: number; total: number }>();
    const match = applyReportsMarketScope({ is_deleted: { $ne: true }, ...this.window(q) }, resolveReportsMarketScope());
    for (const col of ['pharmacy_orders', 'orders']) {
      const part: any[] = await this.conn.collection(col).aggregate([
        { $match: match },
        // pharmacy_orders keep the amount in totals.total (total_price stays 0 there).
        { $group: { _id: this.groupKey(q.group_by), count: { $sum: 1 },
          total: { $sum: { $ifNull: ['$totals.total', { $ifNull: ['$total_price', { $ifNull: ['$total', 0] }] }] } } } },
      ]).toArray();
      for (const r of part) {
        const key = JSON.stringify(r._id ?? null);
        const acc = merged.get(key) || { bucket: r._id ?? null, count: 0, total: 0 };
        acc.count += r.count; acc.total += r.total;
        merged.set(key, acc);
      }
    }
    const rows = [...merged.values()].sort((a, b) => String(a.bucket).localeCompare(String(b.bucket)));
    if (this.maybeCsv(res, 'orders', rows, format) || await this.maybeXlsx(res, 'orders', rows, format)) return;
    return { group_by: q.group_by || 'day', rows };
  }

  @Get('bookings')
  async bookings(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    const kinds = [
      { kind: 'consultation', col: 'appointments', state: '$status' },
      { kind: 'consultation_doctor', col: 'doctor_appointments', state: '$state' },
      { kind: 'lab', col: 'labbookings', state: '$state' },
      { kind: 'radiology', col: 'radiologybookings', state: '$state' },
      { kind: 'nursing', col: 'homecarebookings', state: '$state' },
    ];
    let degraded = false;
    const win = applyReportsMarketScope(this.window(q), resolveReportsMarketScope());
    const out: any[] = [];
    for (const k of kinds) {
      const groupBy = q.group_by === 'status' ? k.state : q.group_by === 'service' ? { $literal: k.kind } : DAY;
      const rows: any[] = await this.conn.collection(k.col).aggregate([
        { $match: win },
        { $group: { _id: groupBy, count: { $sum: 1 } } },
        { $project: { bucket: '$_id', count: 1, _id: 0 } },
        { $sort: { bucket: 1 } },
      ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; });
      for (const r of rows) out.push({ kind: k.kind, ...r });
    }
    this.flagDegraded(res, degraded);
    if (this.maybeCsv(res, 'bookings', out, format) || await this.maybeXlsx(res, 'bookings', out, format)) return;
    return { group_by: q.group_by || 'day', rows: out , ...(degraded ? { degraded: true } : {}) };
  }

  @Get('providers')
  async providers(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    const rows: any[] = await this.conn.collection('provider_profiles').aggregate([
      { $match: applyReportsMarketScope(this.window(q), resolveReportsMarketScope()) },
      { $group: { _id: this.groupKey(q.group_by, { $ifNull: ['$provider_type', { $ifNull: ['$type', 'unknown'] }] }), count: { $sum: 1 } } },
      { $project: { bucket: '$_id', count: 1, _id: 0 } },
      { $sort: { bucket: 1 } },
    ]).toArray();
    if (this.maybeCsv(res, 'providers', rows, format) || await this.maybeXlsx(res, 'providers', rows, format)) return;
    return { group_by: q.group_by || 'type', rows };
  }

  @Get('patients')
  async patients(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    const rows: any[] = await this.conn.collection('users').aggregate([
      { $match: applyReportsMarketScope({ role: 'patient', ...this.window(q) }, resolveReportsMarketScope()) },
      { $group: { _id: DAY, count: { $sum: 1 } } },
      { $project: { bucket: '$_id', count: 1, _id: 0 } },
      { $sort: { bucket: 1 } },
    ]).toArray();
    if (this.maybeCsv(res, 'patients', rows, format) || await this.maybeXlsx(res, 'patients', rows, format)) return;
    return { group_by: 'day', rows };
  }

  /** Finance — commissions and VAT from provider_earning ledger rows (A1: the wallet store is dead). */
  @Get('finance')
  async finance(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    let degraded = false;
    // M-05: the market FILTER dimension only — the ledger figures themselves are untouched (E-3 stays in R11-3 / B-02).
    const rows: any[] = await this.conn.collection('platformledgerentries').aggregate([
      { $match: applyReportsMarketScope({ type: 'provider_earning', ...this.window(q) }, resolveReportsMarketScope()) },
      { $group: { _id: DAY, gross: { $sum: { $ifNull: ['$gross', '$amount'] } },
        commission: { $sum: { $ifNull: ['$commission', 0] } }, vat: { $sum: { $ifNull: ['$vat', 0] } }, count: { $sum: 1 } } },
      { $project: { bucket: '$_id', gross: 1, commission: 1, vat: 1, count: 1, _id: 0 } },
      { $sort: { bucket: 1 } },
    ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; });
    this.flagDegraded(res, degraded);
    if (this.maybeCsv(res, 'finance', rows, format) || await this.maybeXlsx(res, 'finance', rows, format)) return;
    return { group_by: 'day', rows , ...(degraded ? { degraded: true } : {}) };
  }

  /** P6.x-10: insurance — decisions by state + copay collected. */
  @Get('insurance')
  async insurance(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    let degraded = false;
    const rows: any[] = await this.conn.collection('insuranceservicerequests').aggregate([
      { $match: this.window(q) },
      { $group: { _id: this.groupKey(q.group_by, '$state'), count: { $sum: 1 }, copay: { $sum: { $ifNull: ['$copay_amount', 0] } } } },
      { $project: { bucket: '$_id', count: 1, copay: 1, _id: 0 } },
      { $sort: { bucket: 1 } },
    ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; });
    this.flagDegraded(res, degraded);
    if (this.maybeCsv(res, 'insurance', rows, format) || await this.maybeXlsx(res, 'insurance', rows, format)) return;
    return { group_by: q.group_by || 'state', rows , ...(degraded ? { degraded: true } : {}) };
  }

  /** P6.x-10: labs turnaround — avg hours from creation to report upload, by day. */
  @Get('labs-turnaround')
  async labsTurnaround(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    let degraded = false;
    const rows: any[] = await this.conn.collection('labbookings').aggregate([
      // Lab bookings carry `state` (RESULT_UPLOADED → REPORTED); turnaround ends at the first result
      // entry in state_history (updatedAt moves on later edits).
      { $match: applyReportsMarketScope({ state: { $in: ['RESULT_UPLOADED', 'REPORTED'] }, ...this.window(q) }, resolveReportsMarketScope()) },
      { $addFields: { _done: { $first: { $filter: { input: { $ifNull: ['$state_history', []] }, as: 'h', cond: { $in: ['$$h.to', ['RESULT_UPLOADED', 'REPORTED']] } } } } } },
      { $addFields: { _doneAt: { $ifNull: [{ $toDate: '$_done.at' }, '$updatedAt'] } } },
      { $group: { _id: DAY, count: { $sum: 1 }, avg_hours: { $avg: { $divide: [{ $subtract: ['$_doneAt', '$createdAt'] }, 3600000] } } } },
      { $project: { bucket: '$_id', count: 1, avg_hours: { $round: ['$avg_hours', 1] }, _id: 0 } },
      { $sort: { bucket: 1 } },
    ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; });
    this.flagDegraded(res, degraded);
    if (this.maybeCsv(res, 'labs-turnaround', rows, format) || await this.maybeXlsx(res, 'labs-turnaround', rows, format)) return;
    return { group_by: 'day', rows , ...(degraded ? { degraded: true } : {}) };
  }

  /** B1: payments — every transaction by gateway and status (server-side window). */
  @Get('payments')
  async payments(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    let degraded = false;
    const rows: any[] = await this.conn.collection('transactions').aggregate([
      { $match: applyReportsMarketScope(this.window(q), resolveReportsMarketScope()) },
      { $group: { _id: { day: DAY, gateway: { $ifNull: ['$gateway', 'unknown'] }, status: { $ifNull: ['$status', 'unknown'] } },
        total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $project: { bucket: '$_id.day', gateway: '$_id.gateway', status: '$_id.status', total: 1, count: 1, _id: 0 } },
      { $sort: { bucket: 1, gateway: 1, status: 1 } },
    ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; });
    this.flagDegraded(res, degraded);
    if (this.maybeCsv(res, 'payments', rows, format) || await this.maybeXlsx(res, 'payments', rows, format)) return;
    return { group_by: 'day', rows , ...(degraded ? { degraded: true } : {}) };
  }

  /** B1: refunds — ledger refund rows by method (A2: the only refund store). */
  @Get('refunds')
  async refunds(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    let degraded = false;
    const rows: any[] = await this.conn.collection('platformledgerentries').aggregate([
      { $match: applyReportsMarketScope({ type: 'refund', ...this.window(q) }, resolveReportsMarketScope()) },
      { $group: { _id: { day: DAY, method: { $ifNull: ['$meta.method', 'unknown'] } },
        total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $project: { bucket: '$_id.day', method: '$_id.method', total: 1, count: 1, _id: 0 } },
      { $sort: { bucket: 1, method: 1 } },
    ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; });
    this.flagDegraded(res, degraded);
    if (this.maybeCsv(res, 'refunds', rows, format) || await this.maybeXlsx(res, 'refunds', rows, format)) return;
    return { group_by: 'day', rows , ...(degraded ? { degraded: true } : {}) };
  }

  /** B1: payouts — withdrawals by state plus cleared payout ledger totals. */
  @Get('payouts')
  async payouts(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    let degraded = false;
    const [withdrawals, cleared]: any[] = await Promise.all([
      this.conn.collection('providerwithdrawals').aggregate([
        { $match: this.window(q) },
        { $group: { _id: { day: DAY, state: { $ifNull: ['$state', 'unknown'] } },
          total: { $sum: '$amount' }, count: { $sum: 1 } } },
        { $project: { bucket: '$_id.day', state: '$_id.state', total: 1, count: 1, _id: 0 } },
        { $sort: { bucket: 1, state: 1 } },
      ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; }),
      this.conn.collection('platformledgerentries').aggregate([
        { $match: { type: 'payout', state: 'cleared', ...this.window(q) } },
        { $group: { _id: DAY, total: { $sum: '$amount' }, count: { $sum: 1 } } },
        { $project: { bucket: '$_id', total: 1, count: 1, _id: 0 } },
      ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; }),
    ]);
    const rows = [...withdrawals.map((w: any) => ({ ...w, source: 'withdrawals' })),
      ...cleared.map((c: any) => ({ ...c, state: 'cleared', source: 'ledger' }))];
    this.flagDegraded(res, degraded);
    if (this.maybeCsv(res, 'payouts', rows, format) || await this.maybeXlsx(res, 'payouts', rows, format)) return;
    return { group_by: 'day', rows , ...(degraded ? { degraded: true } : {}) };
  }

  /** B1: loyalty — earned vs redeemed points, discount SAR value, top earners. */
  @Get('loyalty')
  async loyalty(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    let degraded = false;
    const scope = resolveReportsMarketScope();
    const [flow, top]: any[] = await Promise.all([
      this.conn.collection('loyalty_transactions').aggregate([
        { $match: applyReportsMarketScope(this.window(q), scope) },
        { $group: { _id: { day: DAY, kind: { $ifNull: ['$kind', { $cond: [{ $gte: ['$points_delta', 0] }, 'earn', 'redeem'] }] } },
          points: { $sum: '$points_delta' }, discount_sar: { $sum: { $ifNull: ['$discount_sar', 0] } }, count: { $sum: 1 } } },
        { $project: { bucket: '$_id.day', kind: '$_id.kind', points: 1, discount_sar: 1, count: 1, _id: 0 } },
        { $sort: { bucket: 1, kind: 1 } },
      ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; }),
      this.conn.collection('loyalty_transactions').aggregate([
        { $match: applyReportsMarketScope({ points_delta: { $gt: 0 }, ...this.window(q) }, scope) },
        { $group: { _id: '$user_id', earned: { $sum: '$points_delta' } } },
        { $sort: { earned: -1 } },
        { $limit: 50 },
        { $project: { user_id: '$_id', earned: 1, _id: 0 } },
      ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; }),
    ]);
    const rows = [...flow, ...top.map((t: any) => ({ bucket: 'top-earners', ...t }))];
    this.flagDegraded(res, degraded);
    if (this.maybeCsv(res, 'loyalty', rows, format) || await this.maybeXlsx(res, 'loyalty', rows, format)) return;
    return { group_by: 'day', rows, top_earners: top , ...(degraded ? { degraded: true } : {}) };
  }

  /** B1: disputes — tickets by category and status. */
  @Get('disputes')
  async disputes(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    let degraded = false;
    const rows: any[] = await this.conn.collection('supportrequests').aggregate([
      { $match: this.window(q) },
      { $group: { _id: { day: DAY, category: { $ifNull: ['$category', 'unknown'] }, status: { $ifNull: ['$status', 'unknown'] } },
        count: { $sum: 1 } } },
      { $project: { bucket: '$_id.day', category: '$_id.category', status: '$_id.status', count: 1, _id: 0 } },
      { $sort: { bucket: 1, category: 1, status: 1 } },
    ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; });
    this.flagDegraded(res, degraded);
    if (this.maybeCsv(res, 'disputes', rows, format) || await this.maybeXlsx(res, 'disputes', rows, format)) return;
    return { group_by: 'day', rows , ...(degraded ? { degraded: true } : {}) };
  }

  /** B1: admin actions — the audit log by action. */
  @Get('audit')
  async audit(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    let degraded = false;
    const rows: any[] = await this.conn.collection('admin_actions_log').aggregate([
      { $match: this.window(q) },
      { $group: { _id: { day: DAY, action: { $ifNull: ['$action', 'unknown'] } }, count: { $sum: 1 } } },
      { $project: { bucket: '$_id.day', action: '$_id.action', count: 1, _id: 0 } },
      { $sort: { bucket: 1, action: 1 } },
    ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; });
    this.flagDegraded(res, degraded);
    if (this.maybeCsv(res, 'audit', rows, format) || await this.maybeXlsx(res, 'audit', rows, format)) return;
    return { group_by: 'day', rows , ...(degraded ? { degraded: true } : {}) };
  }

  /** B1 fix: finance reads the ledger (RefundExecutor), not the dead wallet store. */
  @Get('ledger')
  async ledger(@Query() q: ReportsQueryDto, @Query('format') format?: string, @Res({ passthrough: true }) res?: Response) {
    let degraded = false;
    const rows: any[] = await this.conn.collection('platformledgerentries').aggregate([
      { $match: applyReportsMarketScope(this.window(q), resolveReportsMarketScope()) },
      { $group: { _id: { day: DAY, type: '$type' }, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $project: { bucket: '$_id.day', type: '$_id.type', total: 1, count: 1, _id: 0 } },
      { $sort: { bucket: 1, type: 1 } },
    ]).toArray().catch((e: any) => { degraded = true; this.logger.warn(`admin report read failed, serving degraded empty result: ${e?.message || e}`); return []; });
    this.flagDegraded(res, degraded);
    if (this.maybeCsv(res, 'ledger', rows, format) || await this.maybeXlsx(res, 'ledger', rows, format)) return;
    return { group_by: 'day', rows , ...(degraded ? { degraded: true } : {}) };
  }
}
