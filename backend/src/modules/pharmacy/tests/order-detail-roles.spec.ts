/**
 * Order-detail deepening per role (owner 2026-12-11): the pharmacy sees the medicine list with
 * strength/form and the Rx/photo BEFORE accepting, may enter + price lines it read off the
 * Rx/photo, and the selected allocation detail shows the patient contact (it was always null)
 * without leaking the raw order. Negative controls: entered lines without Rx/photo evidence,
 * another pharmacy reading an allocation, contact/address before selection.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PharmacyOfferService } from '../services/pharmacy-offer.service';
import { PharmacyAllocationService } from '../services/pharmacy-allocation.service';
import { PharmacyBroadcastService } from '../services/pharmacy-broadcast.service';

const lean = (value: any) => ({ lean: jest.fn().mockResolvedValue(value) });
const emptyCollection = () => ({
  findOne: jest.fn().mockResolvedValue(null),
  findOneAndUpdate: jest.fn().mockResolvedValue(null),
  deleteOne: jest.fn().mockResolvedValue({ deletedCount: 0 }),
  updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
  insertMany: jest.fn().mockResolvedValue({ acknowledged: true }),
});

describe('pharmacy entered lines (Rx/photo item + price entry)', () => {
  const broadcast = { id: 'bc-1', order_id: 'order-1', notified_pharmacies: ['pharmacy-1'], lock_state: 'open' };
  const inventoryItem = { id: 'inv-1', provider_account_id: 'pharmacy-1', sku: 'SKU-9', name_ar: 'دواء الوصفة', name_en: 'Rx med', stock: 9, available: true, price: 20, currency: 'SAR', updatedAt: new Date() };
  const user = { id: 'pharmacy-1', role: 'pharmacy' };

  function offerService(order: any) {
    const connection = { startSession: jest.fn(), collection: jest.fn(() => emptyCollection()) };
    return new PharmacyOfferService(
      connection as any,
      { findOne: jest.fn(() => lean(null)), create: jest.fn(async (v: any) => ({ ...v, toObject: () => v })) } as any,
      { findOne: jest.fn(() => lean(order)) } as any,
      {} as any,
      { findOne: jest.fn(() => lean(broadcast)) } as any,
      { findOne: jest.fn(() => lean(inventoryItem)) } as any,
      { findOne: jest.fn(() => lean({ id: 'pharmacy-1', provider_type: 'pharmacy', status: 'approved' })) } as any,
      { emit: jest.fn().mockResolvedValue(undefined) } as any,
    );
  }

  it('prices an Rx-only order (no order lines) from an entered line with the entered price', async () => {
    const svc = offerService({
      id: 'order-1', patient_account_id: 'patient-1', status: 'broadcasting', items: [],
      prescription_attachments: [{ type: 'image', uri: '/api/v1/storage/rx1' }],
    });
    const quote = await svc.previewQuote(user, 'order-1', {
      items: [{ order_item_id: 'entered:1', entered: true, availability: 'available', inventory_item_id: 'inv-1', qty_offered: 2, unit_price_override: 25 }],
    } as any);
    expect(quote.items).toHaveLength(1);
    expect(quote.items[0]).toMatchObject({ entered: true, name_ar: 'دواء الوصفة', qty_offered: 2, unit_price: 25 });
    expect(quote.totals.subtotal).toBe(50);
  });

  it('negative control: entered lines are refused when the order has no Rx/photo evidence', async () => {
    const svc = offerService({
      id: 'order-1', patient_account_id: 'patient-1', status: 'broadcasting',
      items: [{ id: 'item-1', matched_sku: 'SKU-9', qty: 1 }],
    });
    await expect(svc.previewQuote(user, 'order-1', {
      items: [
        { order_item_id: 'item-1', availability: 'available', inventory_item_id: 'inv-1', qty_offered: 1 },
        { order_item_id: 'entered:1', entered: true, availability: 'available', inventory_item_id: 'inv-1', qty_offered: 1 },
      ],
    } as any)).rejects.toThrow('entered_lines_require_prescription_or_photo');
  });

  it('negative controls: entered line unavailable / bad qty / no item are refused; order lines must still be covered', async () => {
    const order = {
      id: 'order-1', patient_account_id: 'patient-1', status: 'broadcasting',
      items: [{ id: 'item-1', matched_sku: 'SKU-9', qty: 1 }],
      manual_request: { name: 'box', photo_uri: '/api/v1/storage/box1' },
    };
    const cover = { order_item_id: 'item-1', availability: 'available', inventory_item_id: 'inv-1', qty_offered: 1 };
    await expect(offerService(order).previewQuote(user, 'order-1', {
      items: [cover, { order_item_id: 'entered:1', entered: true, availability: 'unavailable', qty_offered: 1 }],
    } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(offerService(order).previewQuote(user, 'order-1', {
      items: [cover, { order_item_id: 'entered:1', entered: true, availability: 'available', inventory_item_id: 'inv-1', qty_offered: 0 }],
    } as any)).rejects.toThrow('entered_line_qty_out_of_range');
    await expect(offerService(order).previewQuote(user, 'order-1', {
      items: [cover, { order_item_id: 'entered:1', entered: true, availability: 'available', qty_offered: 1 }],
    } as any)).rejects.toThrow('entered_line_item_required');
    await expect(offerService(order).previewQuote(user, 'order-1', {
      items: [{ order_item_id: 'entered:1', entered: true, availability: 'available', inventory_item_id: 'inv-1', qty_offered: 1 }],
    } as any)).rejects.toThrow('offer_must_cover_every_order_item');
  });

  it('negative control: no discount below inventory price on an entered (prescription) line', async () => {
    const svc = offerService({
      id: 'order-1', patient_account_id: 'patient-1', status: 'broadcasting', items: [], prescription_id: 'rx-1',
    });
    await expect(svc.previewQuote(user, 'order-1', {
      items: [{ order_item_id: 'entered:1', entered: true, availability: 'available', inventory_item_id: 'inv-1', qty_offered: 1, unit_price_override: 10 }],
    } as any)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('pharmacy allocation detail (patient name/contact, trimmed order)', () => {
  const allocation = { id: 'alloc-1', order_id: 'order-1', pharmacy_account_id: 'pharmacy-1', offer_id: 'offer-1', status: 'pending_review', items: [], totals: { total: 50 } };
  const order = {
    id: 'order-1', patient_account_id: 'patient-1', status: 'insurance_decision_pending',
    items: [{ id: 'item-1', name_ar: 'دواء', dosage: '500mg', form: 'tablet', qty: 1 }],
    prescription_attachments: [{ type: 'image', uri: '/api/v1/storage/rx1' }, { type: 'text', uri: 'drop-me' }],
    payment_method: 'insurance', coverage_mode: 'insurance',
    insurance_details: { company_name_ar: 'شركة', category: 'A', policyNumber: 'P1', memberId: 'M1', secret: 'x' },
    delivery_address: { city: 'Riyadh', district: 'Al Olaya', street: 'King Fahd Rd' },
    selected_allocation_id: 'alloc-1', selected_offer_id: 'offer-1',
    split_decision: { candidates_ranked: [{ pharmacy_account_id: 'other-pharmacy' }] },
    attribution: { utm_source: 'ad' }, refund_policy_acceptance: { accepted: true },
    offer_selection_idempotency_key: 'secret-key',
  };

  function allocationService(orderRow: any = order) {
    const orders: any = {
      findOne: jest.fn(() => lean(orderRow)),
      db: { collection: jest.fn(() => ({ findOne: jest.fn().mockResolvedValue({ id: 'patient-1', full_name: 'Patient One', phone: '0500000000' }) })) },
    };
    return new PharmacyAllocationService(
      { findOne: jest.fn(() => lean(allocation)) } as any, orders,
      {} as any, {} as any, {} as any, {} as any, {} as any,
    );
  }

  it('shows patient name/phone and address to the selected pharmacy, lines and Rx attachment included', async () => {
    const detail = await allocationService().detail({ id: 'pharmacy-1', role: 'pharmacy' }, 'alloc-1');
    expect(detail.patient_contact).toEqual({ name: 'Patient One', phone: '0500000000' });
    expect(detail.order.patient_contact).toEqual(detail.patient_contact);
    expect(detail.order.items[0]).toMatchObject({ dosage: '500mg', form: 'tablet' });
    expect(detail.order.prescription_attachments).toEqual([{ type: 'image', uri: '/api/v1/storage/rx1' }]);
    expect(detail.order.delivery_address.street).toBe('King Fahd Rd');
    expect(detail.order.insurance_details).toMatchObject({ company_name_ar: 'شركة', policy_number: 'P1', member_id: 'M1' });
  });

  it('negative controls: raw-order leakage fields never reach the pharmacy', async () => {
    const detail = await allocationService().detail({ id: 'pharmacy-1', role: 'pharmacy' }, 'alloc-1');
    expect(detail.order.split_decision).toBeUndefined();
    expect(detail.order.attribution).toBeUndefined();
    expect(detail.order.refund_policy_acceptance).toBeUndefined();
    expect(detail.order.offer_selection_idempotency_key).toBeUndefined();
    expect(detail.order.patient_account_id).toBeUndefined();
    expect(detail.order.insurance_details.secret).toBeUndefined();
  });

  it('negative control: another pharmacy (pharmacy role, not legacy provider) is refused', async () => {
    await expect(allocationService().detail({ id: 'pharmacy-2', role: 'pharmacy' }, 'alloc-1'))
      .rejects.toBeInstanceOf(ForbiddenException);
    await expect(allocationService().detail({ id: 'doctor-1', role: 'doctor' }, 'alloc-1'))
      .rejects.toBeInstanceOf(ForbiddenException);
  });

  it('negative control: contact and exact address stay hidden before this offer is selected', async () => {
    const detail = await allocationService({ ...order, selected_allocation_id: 'alloc-other', selected_offer_id: 'offer-other' })
      .detail({ id: 'pharmacy-1', role: 'pharmacy' }, 'alloc-1');
    expect(detail.patient_contact).toBeNull();
    expect(detail.order.delivery_address).toBeNull();
    expect(detail.order.approx_area).toBe('Al Olaya');
  });
});

describe('pharmacy broadcast DTO (detail before accepting)', () => {
  it('carries strength/form/regimen, Rx flag and the manual photo request', async () => {
    const svc = new PharmacyBroadcastService(
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      {} as any, { distanceKm: jest.fn() } as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
    );
    const dto = await (svc as any).providerBroadcastDto(
      { id: 'bc-1', order_id: 'order-1', current_round: 1 },
      {
        payment_method: 'cash', prescription_id: 'rx-1',
        manual_request: { name: 'box med', details: 'blue box', qty: 2, photo_uri: '/api/v1/storage/box1' },
        items: [{
          id: 'item-1', name_ar: 'دواء', generic_name: 'paracetamol', dosage: '500mg', form: 'tablet',
          frequency: 'twice daily', duration: '5 days', qty: 2, matched_sku: 'SKU-1', notes: 'after food',
        }],
        prescription_attachments: [{ type: 'pdf', uri: '/api/v1/storage/rx1' }],
        patient_notes: 'call on arrival',
        delivery_address: { city: 'Riyadh', district: 'Al Olaya', street: 'secret street' },
      },
      null,
    );
    expect(dto.has_prescription).toBe(true);
    expect(dto.manual_request).toMatchObject({ name: 'box med', qty: 2, photo_uri: '/api/v1/storage/box1' });
    expect(dto.items[0]).toMatchObject({
      generic_name: 'paracetamol', dosage: '500mg', form: 'tablet',
      frequency: 'twice daily', duration: '5 days', notes: 'after food',
    });
    expect(dto.attachments).toEqual([{ type: 'pdf', uri: '/api/v1/storage/rx1' }]);
    expect(JSON.stringify(dto)).not.toContain('secret street');
  });
});
