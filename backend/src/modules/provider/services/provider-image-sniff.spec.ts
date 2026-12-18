import { BadRequestException } from '@nestjs/common';
import { ProviderImageProcessorService } from './provider-image-processor.service';

/**
 * A-05: the provider image enqueue judges the decoded bytes against the declared
 * mime. Before this slice the declared mime alone decided, so any bytes could
 * enter the processing queue under an image label.
 */
describe('ProviderImageProcessorService.enqueueJob sniffing (A-05)', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 1, 2, 3, 4]);
  const TEXT = Buffer.from('not an image at all', 'utf8');

  function makeService() {
    const jobModel: any = {
      updateMany: jest.fn(async () => ({})),
      create: jest.fn(async (j: any) => ({ _id: 'job-1', id: 'job-1', ...j })),
    };
    const metadataModel: any = {
      findOne: jest.fn(async () => ({ owner_id: 'o1', processingStatus: 'done', save: jest.fn(async () => undefined) })),
      create: jest.fn(async (m: any) => m),
    };
    const svc = new ProviderImageProcessorService(
      metadataModel, jobModel, {} as any, {} as any, {} as any,
    );
    return { svc, jobModel };
  }

  const input = (buf: Buffer, mime: string) => ({
    owner_id: 'o1', owner_type: 'doctor' as const,
    data_base64: buf.toString('base64'), mime, original_name: 'photo',
  });

  it('matching PNG bytes + image/png are queued', async () => {
    const { svc, jobModel } = makeService();
    await svc.enqueueJob(input(PNG, 'image/png'));
    expect(jobModel.create).toHaveBeenCalledTimes(1);
  });

  it('JPEG bytes declared as image/jpg are queued (jpg normalises to jpeg)', async () => {
    const { svc, jobModel } = makeService();
    await svc.enqueueJob(input(JPEG, 'image/jpg'));
    expect(jobModel.create).toHaveBeenCalledTimes(1);
  });

  it('PNG bytes declared as image/jpeg are refused before any write', async () => {
    const { svc, jobModel } = makeService();
    await expect(svc.enqueueJob(input(PNG, 'image/jpeg'))).rejects.toThrow(BadRequestException);
    await expect(svc.enqueueJob(input(PNG, 'image/jpeg'))).rejects.toThrow('file_type_does_not_match_declared_mime');
    expect(jobModel.create).not.toHaveBeenCalled();
    expect(jobModel.updateMany).not.toHaveBeenCalled();
  });

  it('non-image bytes declared as image/png are refused', async () => {
    const { svc, jobModel } = makeService();
    await expect(svc.enqueueJob(input(TEXT, 'image/png'))).rejects.toThrow('file_type_does_not_match_declared_mime');
    expect(jobModel.create).not.toHaveBeenCalled();
  });
});
