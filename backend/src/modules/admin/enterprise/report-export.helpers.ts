import { Response } from 'express';

/**
 * FP-A-39: the reports CSV/XLSX shape, extracted verbatim from
 * AdminReportsController's private helpers (admin-reports.controller.ts)
 * so the list exports (users / providers / tickets) serve byte-identical
 * output: columns are the union of row keys in first-seen order, every
 * value is double-quoted with embedded quotes doubled, the body is
 * prefixed with a UTF-8 BOM, and XLSX is an exceljs workbook whose first
 * row is the bold header row.
 *
 * Formula-injection hardening (reviewer, PR #2907): a spreadsheet app
 * executes a cell whose text starts with =, +, -, @, a tab or a CR as a
 * formula, so every string cell in every writer below — and in the
 * scheduled-reports runner, which imports the same sanitizer — passes
 * through sanitizeExportCell first. Non-strings are returned untouched:
 * a number stays a number (a negative value is NOT prefixed), a Date
 * stays a Date.
 */
const FORMULA_TRIGGER_CHARS = new Set(['=', '+', '-', '@', '\t', '\r']);

/** OWASP CSV-injection neutralization: prefix a formula-leading string with a single quote. */
export function sanitizeExportCell<T>(value: T): T {
  if (typeof value !== 'string' || value.length === 0) return value;
  return (FORMULA_TRIGGER_CHARS.has(value.charAt(0)) ? `'${value}` : value) as T;
}

export function buildReportsCsv(rows: any[]): string {
  const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r || {}))));
  const esc = (v: unknown) => `"${String(sanitizeExportCell(v) ?? '').replace(/"/g, '""')}"`;
  const body = [cols.join(',')].concat(rows.map((r) => cols.map((c) => esc((r as any)[c])).join(','))).join('\n');
  return '\uFEFF' + body;
}

export function sendReportsCsv(res: Response, name: string, rows: any[]) {
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="${name}.csv"`);
  res.send(buildReportsCsv(rows));
}

/** Same rows as CSV, as a real .xlsx workbook (exceljs is a backend dep). */
export async function buildReportsXlsxBuffer(rows: any[]): Promise<Buffer> {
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
  return Buffer.from(buf);
}

export async function sendReportsXlsx(res: Response, name: string, rows: any[]) {
  const buf = await buildReportsXlsxBuffer(rows);
  res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('content-disposition', `attachment; filename="${name}.xlsx"`);
  res.send(buf);
}
