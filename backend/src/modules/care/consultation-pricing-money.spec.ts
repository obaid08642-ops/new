import { consultationPricing } from './consultation-pricing';

/** FP-B-07: booking prices on integer minor units; no double drift in shown/charged totals. */
describe('FP-B-07 consultation pricing doubles', () => {
  it('total is the integer minor-unit sum, not a drifted double (100.10 + 15 = 115.1 exactly)', () => {
    const r: any = consultationPricing({ price_clinic: 100.1 }, 'clinic');
    expect(r.total_price).toBe(115.1);
    expect(r.total_price_halalas).toBe(11510);
    expect(r.price_halalas).toBe(10010);
    expect(r.service_fee_halalas).toBe(1500);
  });
  it('home visit lines sum exactly with provider-set fees (0.1-style fractions)', () => {
    const r: any = consultationPricing(
      { price_home: 200.2, home_visit_fee: 30.3, home_transport_price: 10.1 },
      'home',
    );
    expect(r.total_price_halalas).toBe(20020 + 1500 + 3030 + 1010);
    expect(r.total_price).toBe(255.6);
  });
  it('a half-minor-unit price rounds half away from zero on the decimal text (1.005 -> 101)', () => {
    const r: any = consultationPricing({ price_online: 1.005 }, 'video');
    expect(r.price_halalas).toBe(101);
    expect(r.price).toBe(1.01);
  });
  it('missing price still rejects, and a non-finite price rejects as invalid instead of charging NaN', () => {
    expect(() => consultationPricing({}, 'clinic')).toThrow(/no price configured/);
    expect(() => consultationPricing({ price_clinic: Number.NaN }, 'clinic')).toThrow(/invalid price configured/);
  });
});
