import { StorageController } from './storage.module';

/**
 * A-05: POST /storage/upload passes the client's validated purpose through to
 * the inspection (before this slice every upload was inspected as a lab
 * report, whatever it actually was), and the guest suggestion-image route pins
 * the catalogue purpose its contract already implies.
 */
describe('StorageController purpose passing (A-05)', () => {
  function makeController() {
    const upload = jest.fn(async (input: any) => input);
    const ctrl = new StorageController({ upload } as any);
    return { ctrl, upload };
  }
  const user: any = { id: 'u1', role: 'patient' };

  it('a declared purpose reaches the service unchanged', async () => {
    const { ctrl, upload } = makeController();
    await ctrl.upload({ data_base64: 'AA==', mime: 'image/png', purpose: 'avatar' } as any, user);
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'avatar' }));
  });

  it('no purpose keeps the pre-A-05 behaviour (undefined → service default)', async () => {
    const { ctrl, upload } = makeController();
    await ctrl.upload({ data_base64: 'AA==', mime: 'image/png' } as any, user);
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ purpose: undefined }));
  });

  it('the suggestion-image route pins the catalogue purpose', async () => {
    const { ctrl, upload } = makeController();
    await ctrl.uploadSuggestionImage(
      { data_base64: 'AA==', mime: 'image/png', original_name: 'drug' } as any, null,
    );
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'catalogue' }));
  });
});
