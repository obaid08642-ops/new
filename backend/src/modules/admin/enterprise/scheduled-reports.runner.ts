import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { AnalyticsSuiteService } from './analytics-suite.service';
import { FinanceSuiteService, Granularity } from './finance-suite.service';
import { MailService } from '../../mail/mail.module';
import { ScheduledOnce } from '../../../common/scheduled-once';
import { sanitizeExportCell } from './report-export.helpers';

/**
 * A7 — scheduled reports runner.
 * Every 30 minutes it picks up due enabled rows from `scheduled_reports`,
 * computes the report from the REAL aggregation services (no mocks), renders
 * CSV and emails recipients through the unified mail module (Resend→SES).
 */
@Injectable()
export class ScheduledReportsRunner {
  private readonly logger = new Logger('ScheduledReports');
  private running = false;

  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly analytics: AnalyticsSuiteService,
    private readonly finance: FinanceSuiteService,
    private readonly mail: MailService,
  ) {}

  @Cron('*/30 * * * *', { timeZone: 'UTC' })
  @ScheduledOnce()
  async runDue() {
    if (this.running) return;
    this.running = true;
    try {
      const now = new Date();
      const hourUtc = now.getUTCHours();
      const due = await this.conn.collection('scheduled_reports').find({ enabled: true }).toArray();
      for (const row of due as any[]) {
        const matchesFrequency =
          row.frequency === 'daily' ? true :
          row.frequency === 'weekly' ? now.getUTCDay() === 1 : // Mondays
          now.getUTCDate() === 1;                               // monthly on the 1st
        const hourMatches = Number(row.hour_utc ?? 4) === hourUtc;
        if (!matchesFrequency || !hourMatches) continue;
        await this.runOne(row);
      }
    } catch (e: any) {
      this.logger.error(`run_due_failed: ${e?.message}`);
    } finally {
      this.running = false;
    }
  }

  /** Compute + render + send one report row. Also used by manual-run endpoint. */
  async runOne(row: any): Promise<{ ok: boolean; detail: string }> {
    const startedAt = Date.now();
    try {
      const payload = await this.computePayload(row.report);
      const attachment = await renderScheduledAttachment(row.format, row.report, payload.period, payload.rows);
      const subject = `نبض — تقرير ${row.report} (${row.frequency})`;
      const html = `<div dir="rtl" style="font-family:sans-serif">
        <h2>تقرير ${REPORT_AR[row.report] || row.report}</h2>
        <p>الفترة: ${payload.period}</p>
        <p>مرفق: ملف ${attachment.format.toUpperCase()} بأرقام حقيقية من قاعدة البيانات.</p>
      </div>`;
      let lastError: string | null = null;
      for (const to of row.recipients || []) {
        const res = await this.mail.sendWithAttachment({ to, subject, html, filename: attachment.filename, content: attachment.content });
        if (!res?.ok) lastError = res?.error || 'send_failed';
      }
      await this.conn.collection('scheduled_reports').updateOne(
        { id: row.id },
        { $set: { last_run_at: new Date(), last_status: lastError ? 'partial_or_failed' : 'sent', last_error: lastError, run_ms: Date.now() - startedAt } },
      );
      await this.conn.collection('scheduled_report_runs').insertOne({
        id: `srr_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        report_id: row.id, report: row.report, format: attachment.format, status: lastError ? 'failed' : 'sent',
        error: lastError, rows: payload.rows.length, period: payload.period,
        created_at: new Date(),
      });
      this.logger.log(`report_sent id=${row.id} rows=${payload.rows.length}`);
      return { ok: !lastError, detail: lastError ? String(lastError) : `sent:${payload.rows.length}_rows` };
    } catch (e: any) {
      await this.conn.collection('scheduled_reports').updateOne(
        { id: row.id },
        { $set: { last_run_at: new Date(), last_status: 'error', last_error: String(e?.message).slice(0, 300) } },
      ).catch(() => null);
      return { ok: false, detail: e?.message };
    }
  }

  private async computePayload(report: string): Promise<{ rows: any[]; period: string }> {
    const dayMs = 86_400_000;
    switch (report) {
      case 'revenue': {
        const from = new Date(Date.now() - 7 * dayMs);
        const res = await this.finance.revenue({ from: from.toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10), granularity: 'day' as Granularity });
        return { rows: res.series, period: `${from.toISOString().slice(0, 10)}→${new Date().toISOString().slice(0, 10)}` };
      }
      case 'commissions': {
        const from = new Date(Date.now() - 30 * dayMs);
        const res = await this.finance.commissions({ from: from.toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) });
        return { rows: [{ ...res.totals, ...res.by_vertical }].length ? Object.entries(res.by_vertical).map(([vertical, r]: any) => ({ vertical, ...r })) : [], period: `${from.toISOString().slice(0, 10)}→${new Date().toISOString().slice(0, 10)}` };
      }
      case 'funnels': {
        const from = new Date(Date.now() - 30 * dayMs);
        const res = await this.analytics.funnel(from.toISOString(), new Date().toISOString());
        return { rows: res.channels, period: `${from.toISOString().slice(0, 10)}→${new Date().toISOString().slice(0, 10)}` };
      }
      case 'cohorts': {
        const from = new Date(Date.now() - 60 * dayMs);
        const res = await this.analytics.cohorts(from.toISOString(), new Date().toISOString());
        return { rows: res.cohorts, period: `${from.toISOString().slice(0, 10)}→${new Date().toISOString().slice(0, 10)}` };
      }
      case 'provider_league': {
        const from = new Date(Date.now() - 30 * dayMs);
        const res = await this.analytics.providerLeague(from.toISOString(), new Date().toISOString());
        return { rows: res.slice(0, 100), period: `${from.toISOString().slice(0, 10)}→${new Date().toISOString().slice(0, 10)}` };
      }
      case 'anomalies': {
        const res = await this.analytics.anomalies(45);
        return { rows: [...(res.cancellation_anomalies || []).map((a) => ({ kind: 'cancellation', ...a })), ...(res.payment_failure_anomalies || []).map((a) => ({ kind: 'payment_failure', ...a }))], period: 'last45d' };
      }
      default:
        throw new BadRequestException(`unknown_report:${report}`);
    }
  }
}

export type ScheduledFormat = 'csv' | 'json' | 'xlsx';

export function scheduledFormatOf(row: any): ScheduledFormat {
  return row?.format === 'json' || row?.format === 'xlsx' ? row.format : 'csv';
}

/**
 * FP-A-41 (E-16): render the scheduled attachment in the row's chosen format.
 * csv = the existing toCsv (reports shape, BOM); json = the payload rows as
 * JSON (the format was selectable in the form/DTO but the runner always sent
 * CSV before this slice); xlsx = an exceljs workbook built exactly like the
 * reports helper in admin-reports.controller.ts (same columns/header/widths —
 * that helper is private to the controller, so the workbook build is mirrored
 * here rather than imported). Cell values in BOTH formats pass through the
 * shared sanitizeExportCell (report-export.helpers) so a formula-leading
 * string is neutralized here exactly as in the interactive exports.
 */
export async function renderScheduledAttachment(formatRaw: unknown, report: string, period: string, rows: any[]): Promise<{ format: ScheduledFormat; filename: string; content: string | Buffer; contentType: string }> {
  const format = scheduledFormatOf({ format: formatRaw });
  if (format === 'json') {
    return { format, filename: `${report}-${period}.json`, content: JSON.stringify({ report, period, rows }, null, 2), contentType: 'application/json; charset=utf-8' };
  }
  if (format === 'xlsx') {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('report');
    const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r || {}))));
    ws.columns = cols.map((c) => ({ header: c, key: c, width: Math.max(12, Math.min(40, c.length + 2)) }));
    for (const r of rows) {
      const row: any = {};
      for (const c of cols) {
        const v = (r as any)?.[c];
        row[c] = v instanceof Date ? v : sanitizeExportCell(v ?? '');
      }
      ws.addRow(row);
    }
    ws.getRow(1).font = { bold: true };
    const buf: Buffer = await wb.xlsx.writeBuffer();
    return { format, filename: `${report}-${period}.xlsx`, content: Buffer.from(buf), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  }
  return { format, filename: `${report}-${period}.csv`, content: toCsv(rows), contentType: 'text/csv; charset=utf-8' };
}

const REPORT_AR: Record<string, string> = {
  revenue: 'الإيرادات', commissions: 'العمولات وVAT', funnels: 'قمع التحويل',
  cohorts: 'Cohorts والاحتفاظ', provider_league: 'ترتيب المزودين', anomalies: 'تنبيهات الشذوذ',
};

/** Minimal RFC-4180-ish CSV with UTF-8 BOM. String cells pass through the shared formula-injection sanitizer. */
export function toCsv(rows: any[]): string {
  if (!rows.length) return '\uFEFF(no data)\n';
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r ?? {})))];
  const esc = (v: unknown) => `"${String(sanitizeExportCell(v) ?? '').replace(/"/g, '""')}"`;
  return ['\uFEFF' + cols.join(','), ...rows.map((r) => cols.map((c) => esc((r ?? {})[c])).join(','))].join('\n') + '\n';
}
