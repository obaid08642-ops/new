import * as ExcelJS from 'exceljs';
import { AiService } from './ai.service';

describe('AiService Excel parsing', () => {
  it('maps a supported bilingual prescription worksheet from an XLSX buffer', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Prescription');
    sheet.addRow(['اسم الدواء', 'الكمية', 'ملاحظات']);
    sheet.addRow(['دواء اختباري', 2, 'بعد الطعام']);
    const service = new AiService({ collection: jest.fn() } as any, {} as any);

    const result = await service.parseExcel(Buffer.from(await workbook.xlsx.writeBuffer()));

    expect(result).toEqual({ success: true, items: [{ medicine_id: null, raw_name_string: 'دواء اختباري', requested_quantity: 2, notes: 'بعد الطعام' }] });
  });

  it('rejects an invalid workbook buffer with a coded BAD_REQUEST (FP-A-30)', async () => {
    const service = new AiService({ collection: jest.fn() } as any, {} as any);

    await expect(service.parseExcel(Buffer.from('not-an-xlsx'))).rejects.toMatchObject({
      response: { code: 'BAD_REQUEST', message: 'excel_unreadable' },
    });
  });

  it('F-5: parses a CSV upload (the gate accepts .csv) into the same item shape', async () => {
    const service = new AiService({ collection: jest.fn() } as any, {} as any);
    const csv = 'Name,Quantity,Notes\n"Panadol, Extra",3,"after food"\nAspirin,1,\n';

    const result = await service.parseExcel(Buffer.from(csv, 'utf8'));

    expect(result).toEqual({
      success: true,
      items: [
        { medicine_id: null, raw_name_string: 'Panadol, Extra', requested_quantity: 3, notes: 'after food' },
        { medicine_id: null, raw_name_string: 'Aspirin', requested_quantity: 1, notes: '' },
      ],
    });
  });

  it('F-5: a CSV buffer over the 10 MB upload cap is refused before the parser loop runs', async () => {
    const service = new AiService({ collection: jest.fn() } as any, {} as any);
    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1, 'a');

    await expect(service.parseExcel(oversized)).rejects.toMatchObject({
      response: { code: 'BAD_REQUEST', message: 'excel_unreadable' },
    });
  });

  it('F-5: a true .xls (OLE2) buffer gets the explicit convert instruction, not a fake parse failure', async () => {
    const service = new AiService({ collection: jest.fn() } as any, {} as any);
    const ole2 = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]);

    await expect(service.parseExcel(ole2)).rejects.toMatchObject({
      response: { code: 'BAD_REQUEST', message: 'xls_not_supported_convert_to_xlsx' },
    });
  });
});
