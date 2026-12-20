import { NursingController } from './home-care.controller';

/** P5.3d: single booking implementation — POST /nursing/bookings delegates to HomeCareSvc.book.
 * SEC-6 (DS-03): the POST /home-care/bookings alias copy in PatientHomeCareController was shadowed by
 * HomeCareCompatController (registered first) and is removed; duplicate-routes.spec.ts pins the survivor. */
describe('nursing single booking API', () => {
  it('canonical POST /nursing/bookings delegates to HomeCareSvc.book', async () => {
    const homeSvc: any = { book: jest.fn().mockResolvedValue({ id: 'b1' }) };
    const c = new NursingController({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, homeSvc);
    const u = { id: 'p1' };
    const body: any = { service_id: 's1', scheduled_at: new Date().toISOString() };
    await c.createBooking(u, body);
    expect(homeSvc.book).toHaveBeenCalledWith(u, body);
  });
});
