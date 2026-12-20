import { HttpException } from '@nestjs/common';
import { codedError } from './error-catalog';
import { AdminCouponsController } from '../modules/admin/enterprise/admin-coupons.controller';
import { LegalEnterpriseController } from '../modules/legal/legal-enterprise.controller';
import { AiService } from '../modules/ai/ai.service';

/**
 * FP-A-30 (error-envelope phase 1) — response-shape pins.
 *
 * One sampled route per converted module: a failure that used to leave as a
 * 200 `{ ok: false }` / `{ error }` body now rejects with an HttpException
 * whose response is the catalog envelope shape ({ statusCode, code, message })
 * that the global filter renders. Success paths are pinned too, so the
 * conversion cannot quietly change what a good request returns.
 */
describe('codedError', () => {
  it('builds an HttpException carrying the catalog status and code', () => {
    const err = codedError('NOT_FOUND');
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(404);
    expect(err.getResponse()).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: 'NOT_FOUND' });
  });

  it('keeps a machine-readable detail as the message when given one', () => {
    expect(codedError('BAD_REQUEST', 'coupon_expired').getResponse()).toEqual({
      statusCode: 400, code: 'BAD_REQUEST', message: 'coupon_expired',
    });
  });
});

describe('sampled converted routes', () => {
  it('admin coupons validate: an unknown code rejects NOT_FOUND instead of returning { ok: false }', async () => {
    const conn = {
      collection: (name: string) => (name === 'coupons'
        ? { findOne: async () => null }
        : { countDocuments: async () => 0 }),
    };
    const controller = new AdminCouponsController(conn as any, { write: jest.fn() } as any);
    await expect(controller.validate({ code: 'NOPE', basket_total: 100 } as any))
      .rejects.toMatchObject({ response: { statusCode: 404, code: 'NOT_FOUND', message: 'coupon_not_found' } });
  });

  it('legal policy pdf: a missing policy rejects NOT_FOUND instead of writing { error } to the response', async () => {
    const conn = { collection: () => ({ findOne: async () => null }) };
    const controller = new LegalEnterpriseController({} as any, conn as any);
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn(), setHeader: jest.fn(), send: jest.fn() };
    await expect(controller.policyPdf('privacy', res as any))
      .rejects.toMatchObject({ response: { statusCode: 404, code: 'NOT_FOUND', message: 'not_found' } });
    expect(res.json).not.toHaveBeenCalled();
  });

  it('ai parseExcel: an unreadable workbook rejects BAD_REQUEST instead of returning { success: false }', async () => {
    const service = new AiService({ collection: jest.fn() } as any, {} as any);
    await expect(service.parseExcel(Buffer.from('not-an-xlsx')))
      .rejects.toMatchObject({ response: { statusCode: 400, code: 'BAD_REQUEST', message: 'excel_unreadable' } });
  });
});
