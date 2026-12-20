import { BadRequestException } from '@nestjs/common';
import { AiController } from './ai.controller';

/**
 * A-05: the AI multipart endpoints judge the uploaded BYTES, not the file name.
 * The FileInterceptor extension filter still runs first in production; these
 * specs pin the controller-level sniff behind it.
 */
describe('AiController multipart sniffing (A-05)', () => {
  const svc: any = {
    voiceToOrderFile: jest.fn(async () => 'voice-ok'),
    voiceToOrder: jest.fn(async () => 'text-ok'),
    parseExcel: jest.fn(async () => 'excel-ok'),
  };
  const ctrl = new AiController(svc, {} as any);
  const file = (buffer: Buffer) => ({ buffer });

  const MP3 = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.alloc(16)]);
  const WAV = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WAVE', 'latin1'), Buffer.alloc(8)]);
  const OGG = Buffer.concat([Buffer.from('OggS', 'latin1'), Buffer.alloc(16)]); // the sniffer does not know ogg: extension-vetted family
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const EXE = Buffer.concat([Buffer.from('MZ', 'latin1'), Buffer.alloc(16)]);
  const OLE_XLS = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const CSV = Buffer.from('name,price\nwidget,10\n', 'utf8');

  beforeEach(() => jest.clearAllMocks());

  it('voice: an mp3 buffer reaches the service', async () => {
    await expect(ctrl.voice(file(MP3), {} as any)).resolves.toBe('voice-ok');
    expect(svc.voiceToOrderFile).toHaveBeenCalledWith(MP3);
  });

  it('voice: a wav buffer reaches the service', async () => {
    await expect(ctrl.voice(file(WAV), {} as any)).resolves.toBe('voice-ok');
  });

  it('voice: an ogg buffer (unknown to the sniffer) rides on the extension filter', async () => {
    await expect(ctrl.voice(file(OGG), {} as any)).resolves.toBe('voice-ok');
  });

  it('voice: a PNG renamed .mp3 is refused', async () => {
    await expect((async () => ctrl.voice(file(PNG), {} as any))()).rejects.toThrow(BadRequestException);
    await expect((async () => ctrl.voice(file(PNG), {} as any))()).rejects.toThrow('audio_files_only');
    expect(svc.voiceToOrderFile).not.toHaveBeenCalled();
  });

  it('voice: an executable renamed .mp3 is refused', async () => {
    await expect((async () => ctrl.voice(file(EXE), {} as any))()).rejects.toThrow('audio_files_only');
    expect(svc.voiceToOrderFile).not.toHaveBeenCalled();
  });

  it('voice: no file still falls back to the transcript', async () => {
    await expect(ctrl.voice(undefined, { transcript: 'two panadol' } as any)).resolves.toBe('text-ok');
  });

  it('parse-excel: an OLE2 .xls buffer reaches the service', async () => {
    await expect(ctrl.parseExcel(file(OLE_XLS))).resolves.toBe('excel-ok');
    expect(svc.parseExcel).toHaveBeenCalledWith(OLE_XLS);
  });

  it('parse-excel: CSV text reaches the service', async () => {
    await expect(ctrl.parseExcel(file(CSV))).resolves.toBe('excel-ok');
  });

  it('parse-excel: a PNG renamed .xlsx is refused', async () => {
    await expect((async () => ctrl.parseExcel(file(PNG)))()).rejects.toThrow('spreadsheet_files_only');
    expect(svc.parseExcel).not.toHaveBeenCalled();
  });

  it('parse-excel: an executable renamed .csv is refused', async () => {
    await expect((async () => ctrl.parseExcel(file(EXE)))()).rejects.toThrow('spreadsheet_files_only');
    expect(svc.parseExcel).not.toHaveBeenCalled();
  });

  it('parse-excel: binary garbage renamed .csv is refused (not text)', async () => {
    const bin = Buffer.from([0x01, 0x00, 0x02, 0x00, 0x03, 0x00]);
    await expect((async () => ctrl.parseExcel(file(bin)))()).rejects.toThrow('spreadsheet_files_only');
  });

  it('parse-excel: no file is refused as before', async () => {
    await expect((async () => ctrl.parseExcel(undefined))()).rejects.toThrow('No file uploaded');
  });
});
