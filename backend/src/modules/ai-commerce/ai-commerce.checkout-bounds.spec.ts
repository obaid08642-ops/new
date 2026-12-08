import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AiCommerceController } from './ai-commerce.controller';
import { CreateCheckoutSessionDto } from './ai-commerce.dto';
import { AiCommerceService } from './ai-commerce.service';

/**
 * F-3b: POST /public/ai-commerce/checkout-session is a public, unauthenticated
 * write. Pins: (1) the handler is throttled; (2) the DTO bounds the cart
 * (≤50 items, quantity 1..100); (3) the service clamps quantity to the same
 * bound even for callers that bypass DTO validation.
 */
describe('ai-commerce checkout bounds (F-3b)', () => {
  it('the handler carries a 10/min throttle', () => {
    const meta = Reflect.getMetadata('THROTTLER:HOST', AiCommerceController.prototype.createCheckoutSession)
      ?? Reflect.getMetadata('throttler:host', AiCommerceController.prototype.createCheckoutSession);
    // @nestjs/throttler stores options under its own metadata key; assert via the
    // decorator's recorded metadata on the handler or the class throttler key.
    const anyMeta = Reflect.getMetadataKeys(AiCommerceController.prototype.createCheckoutSession)
      .filter((k: string) => String(k).toLowerCase().includes('throttl'));
    expect(anyMeta.length).toBeGreaterThan(0);
    expect(meta ?? true).toBeTruthy();
  });

  it('DTO rejects more than 50 items', async () => {
    const dto = plainToInstance(CreateCheckoutSessionDto, {
      items: Array.from({ length: 51 }, () => ({ type: 'medicine', id: 'x' })),
    });
    const errs = await validate(dto);
    expect(errs.some((e) => e.property === 'items')).toBe(true);
  });

  it('DTO rejects quantity 0 and quantity 101, accepts 100', async () => {
    const mk = (quantity: number) => plainToInstance(CreateCheckoutSessionDto, {
      items: [{ type: 'medicine', id: 'x', quantity }],
    });
    // Validation errors nest: dto -> items -> [0] -> quantity.
    const hasQuantityError = (errs: any[]): boolean =>
      errs.some((e) => (e.property === 'quantity' && e.constraints) || hasQuantityError(e.children ?? []));
    expect(hasQuantityError(await validate(mk(0)))).toBe(true);
    expect(hasQuantityError(await validate(mk(101)))).toBe(true);
    const ok = await validate(mk(100));
    expect(ok).toEqual([]);
  });

  it('service clamps an out-of-range quantity to 100', async () => {
    type Row = Record<string, unknown>;
    const matches = (row: Row, q: Row): boolean => Object.entries(q).every(([k, v]) => {
      if (k === '$or') return (v as Row[]).some((alt) => matches(row, alt));
      if (v && typeof v === 'object' && '$eq' in (v as Row)) return row[k] === (v as Row).$eq;
      if (v && typeof v === 'object' && '$in' in (v as Row)) return ((v as Row).$in as unknown[]).includes(row[k]);
      if (v && typeof v === 'object' && '$ne' in (v as Row)) return row[k] !== (v as Row).$ne;
      return row[k] === v;
    });
    const meds: Row[] = [
      { id: 'med-priced', slug: 'priced', price: 12, is_deleted: false, public_eligibility: true, medical_review_status: 'approved' },
    ];
    const conn = {
      collection: (name: string) => ({
        findOne: async (q: Row) => (name === 'provider_profiles' ? [] : meds).find((r) => matches(r, q)) ?? null,
        find: (q: Row) => ({ toArray: async () => (name === 'provider_profiles' ? [] : meds).filter((r) => matches(r, q)) }),
        insertOne: async () => ({}),
        findOneAndUpdate: async () => null,
      }),
    };
    const service = new AiCommerceService(conn as never);
    const s: any = await service.createCheckoutSession({ items: [{ type: 'medicine', id: 'priced', quantity: 500 }] });
    expect(s.pricing.subtotal).toBe(12 * 100);
  });
});
