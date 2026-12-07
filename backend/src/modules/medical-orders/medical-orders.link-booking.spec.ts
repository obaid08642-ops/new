/**
 * linkBooking must read the CANONICAL booking collections — `labbookings`,
 * `radiologybookings`, `homecarebookings` (the @Schema collection names in
 * schemas/lab.schema.ts, radiology.schema.ts, home-care.schema.ts; every other
 * consumer uses them). The pre-fix BOOKINGS map used underscored names
 * (lab_bookings/…) that no writer ever writes, so every genuine booking 404'd.
 * These cases key the fake DB by the canonical names only.
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MedicalOrdersService } from './medical-orders.service';

type Rows = Record<string, any[]>;

function build(rows: Rows) {
  const updates: Array<{ name: string; filter: any; update: any }> = [];
  const conn: any = {
    collection: (name: string) => ({
      findOne: async (filter: any) => (rows[name] || []).find((r) => !filter?.id || r.id === filter.id) || null,
      updateOne: async (filter: any, update: any) => { updates.push({ name, filter, update }); return { matchedCount: 1, modifiedCount: 1 }; },
      insertOne: async () => ({ insertedId: 'audit-1' }),
    }),
  };
  return { svc: new MedicalOrdersService(conn), updates };
}

const patient = { id: 'p1' };
const future = new Date(Date.now() + 30 * 24 * 3600 * 1000);
const orderWith = (group: string) => ({
  id: 'o1',
  patient_id: 'p1',
  doctor_id: 'd1',
  valid_until: future,
  items: [{ id: 'i1', group, catalog_id: 'cat-1', status: 'open' }],
});

describe('linkBooking reads the canonical booking collections', () => {
  it('links a lab item to a booking stored in `labbookings`', async () => {
    const { svc, updates } = build({
      medical_orders: [orderWith('labs')],
      labbookings: [{ id: 'b1', patient_id: 'p1' }],
    });
    const out: any = await svc.linkBooking(patient, 'o1', 'i1', { booking_id: 'b1', booking_kind: 'lab' } as any);
    expect(out.items[0].status).toBe('ordered');
    expect(out.items[0].booking_id).toBe('b1');
    expect(updates.some((u) => u.name === 'medical_orders')).toBe(true);
  });

  it('links a radiology item to a booking stored in `radiologybookings`', async () => {
    const { svc } = build({
      medical_orders: [orderWith('radiology')],
      radiologybookings: [{ id: 'b2', patient_id: 'p1' }],
    });
    const out: any = await svc.linkBooking(patient, 'o1', 'i1', { booking_id: 'b2', booking_kind: 'radiology' } as any);
    expect(out.items[0].status).toBe('ordered');
  });

  it('links a nursing item to a booking stored in `homecarebookings`', async () => {
    const { svc } = build({
      medical_orders: [orderWith('nursing')],
      homecarebookings: [{ id: 'b3', patient_id: 'p1' }],
    });
    const out: any = await svc.linkBooking(patient, 'o1', 'i1', { booking_id: 'b3', booking_kind: 'nursing' } as any);
    expect(out.items[0].status).toBe('ordered');
  });

  it('a booking that exists only under the old underscored name is NOT found', async () => {
    const { svc } = build({
      medical_orders: [orderWith('labs')],
      lab_bookings: [{ id: 'b1', patient_id: 'p1' }],
    });
    await expect(svc.linkBooking(patient, 'o1', 'i1', { booking_id: 'b1', booking_kind: 'lab' } as any)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("another patient's booking in the canonical collection is refused", async () => {
    const { svc } = build({
      medical_orders: [orderWith('labs')],
      labbookings: [{ id: 'b9', patient_id: 'someone-else' }],
    });
    await expect(svc.linkBooking(patient, 'o1', 'i1', { booking_id: 'b9', booking_kind: 'lab' } as any)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
