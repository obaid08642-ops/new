import { ScheduledReportsRunner, renderScheduledAttachment, scheduledFormatOf, toCsv } from './scheduled-reports.runner';

/**
 * FP-A-41 (E-16): the scheduled runner must send the attachment in the
 * format stored on the scheduled-report row — xlsx included.
 */
describe('scheduledFormatOf', () => {
  it('keeps csv/json/xlsx and falls back to csv for legacy/unknown values', () => {
    expect(scheduledFormatOf({ format: 'xlsx' })).toBe('xlsx');
    expect(scheduledFormatOf({ format: 'json' })).toBe('json');
    expect(scheduledFormatOf({ format: 'csv' })).toBe('csv');
    expect(scheduledFormatOf({})).toBe('csv');
    expect(scheduledFormatOf({ format: 'pdf' })).toBe('csv');
  });
});

describe('renderScheduledAttachment', () => {
  const rows = [{ bucket: '2026-01-01', net: 90 }];

  it('xlsx: spreadsheet content type, .xlsx filename and a real workbook (PK zip header)', async () => {
    const att = await renderScheduledAttachment('xlsx', 'revenue', '2026-01-01→2026-01-08', rows);
    expect(att.format).toBe('xlsx');
    expect(att.filename).toBe('revenue-2026-01-01→2026-01-08.xlsx');
    expect(att.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(Buffer.isBuffer(att.content)).toBe(true);
    expect((att.content as Buffer).slice(0, 2).toString()).toBe('PK');
  });

  it('json: .json attachment carrying the rows', async () => {
    const att = await renderScheduledAttachment('json', 'revenue', 'p1', rows);
    expect(att.filename).toBe('revenue-p1.json');
    expect(JSON.parse(att.content as string).rows).toEqual(rows);
  });

  it('csv: the pre-existing toCsv shape (BOM + quoted values)', async () => {
    const att = await renderScheduledAttachment('csv', 'revenue', 'p1', rows);
    expect(att.filename).toBe('revenue-p1.csv');
    expect(att.contentType).toBe('text/csv; charset=utf-8');
    expect((att.content as string).startsWith('\uFEFF')).toBe(true);
  });
});

describe('formula-injection sanitization in scheduled attachments (reviewer, PR #2907)', () => {
  it('csv: a formula-leading cell is prefixed; a negative number is not', async () => {
    const att = await renderScheduledAttachment('csv', 'revenue', 'p1', [{ note: '=2+2', net: -5 }]);
    const content = att.content as string;
    expect(content).toContain(`"'=2+2"`);
    expect(content).toContain('"-5"');
    expect(content).not.toContain(`'-5`);
  });

  it('xlsx: a formula-leading cell is prefixed in the workbook; numeric cells stay numeric', async () => {
    const att = await renderScheduledAttachment('xlsx', 'revenue', 'p1', [{ note: '@SUM(1)', net: 3 }]);
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(att.content as Buffer);
    const row = wb.getWorksheet('report').getRow(2);
    expect(row.getCell(1).value).toBe("'@SUM(1)");
    expect(row.getCell(2).value).toBe(3);
  });

  it('toCsv leaves a normal string untouched', () => {
    expect(toCsv([{ a: 'plain' }])).toContain('"plain"');
  });
});

describe('ScheduledReportsRunner.runOne with format=xlsx', () => {
  it('emails an .xlsx attachment and records the format on the run row', async () => {
    const sent: any[] = [];
    const inserted: any[] = [];
    const conn: any = {
      collection: (name: string) => name === 'scheduled_reports'
        ? { updateOne: jest.fn(async () => ({})) }
        : { insertOne: jest.fn(async (doc: any) => { inserted.push(doc); return {}; }) },
    };
    const finance: any = { revenue: jest.fn(async () => ({ series: [{ bucket: '2026-01-01', net: 90 }] })) };
    const mail: any = { sendWithAttachment: jest.fn(async (opts: any) => { sent.push(opts); return { ok: true }; }) };
    const runner = new ScheduledReportsRunner(conn, {} as any, finance, mail);
    const out = await runner.runOne({ id: 'sr1', report: 'revenue', frequency: 'weekly', format: 'xlsx', recipients: ['ops@x.io'] });
    expect(out.ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].filename.endsWith('.xlsx')).toBe(true);
    expect(Buffer.isBuffer(sent[0].content)).toBe(true);
    expect(sent[0].content.slice(0, 2).toString()).toBe('PK');
    expect(inserted[0].format).toBe('xlsx');
  });
});
