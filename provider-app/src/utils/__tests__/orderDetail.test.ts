import { paymentView, pharmacyLines, labLines, radiologyLines, doctorAppointmentView, nursingVisitView, facilityJobView } from '../orderDetail';

describe('paymentView: cash vs insurance per role', () => {
  it('doctor insurance booking names the insurer; cash booking is cash, paid state kept', () => {
    expect(paymentView({ payment_method: 'insurance', insurance_provider: 'Bupa', insurance_member_id: 'M1' }))
      .toMatchObject({ kind: 'insurance', insuranceProvider: 'Bupa', insuranceMemberId: 'M1' });
    expect(paymentView({ payment_method: 'cash', payment_status: 'paid' }))
      .toMatchObject({ kind: 'cash', insuranceProvider: null, paid: true });
    expect(paymentView({ payment_method: 'cod' }).kind).toBe('cod');
    expect(paymentView({}).kind).toBe('unknown');
  });

  it('pharmacy allocation detail order shape (insurance_details) resolves too', () => {
    expect(paymentView({ order: { payment_method: 'insurance', insurance_details: { company_name_ar: 'شركة', member_id: 'M2' } } }))
      .toMatchObject({ kind: 'insurance', insuranceProvider: 'شركة', insuranceMemberId: 'M2' });
  });
});

describe('pharmacyLines: medicine list with availability, alternative and price', () => {
  const allocation = {
    items: [
      { id: 'a1', order_item_id: 'i1', name: 'بنادول', action: 'available', qty_requested: 2, qty_offered: 2, unit_price: 15 },
      { id: 'a2', order_item_id: 'entered:1', entered: true, name: 'دواء الوصفة', action: 'available', qty_requested: 1, qty_offered: 1, unit_price: 25 },
      { id: 'a3', order_item_id: 'i2', name: 'بديل', action: 'substitute', qty_requested: 1, qty_offered: 1, unit_price: 30, substitute_status: 'proposed', substitute_proposal: { name: 'بديل مقترح' } },
    ],
  };
  const order = {
    items: [
      { id: 'i1', name_ar: 'بنادول', generic_name: 'paracetamol', dosage: '500mg', form: 'tablet', frequency: 'twice daily', qty: 2, photo_uri: '/api/v1/storage/box' },
      { id: 'i2', name_ar: 'الأصلي', qty: 1 },
      { id: 'i3', name_ar: 'غير متوفر', dosage: '10mg', qty: 3 },
    ],
  };

  it('merges strength/form/photo from the order line and price/availability from the allocation', () => {
    const lines = pharmacyLines(allocation, order);
    expect(lines[0]).toMatchObject({ name: 'بنادول', action: 'available', unitPrice: 15, photoUri: '/api/v1/storage/box' });
    expect(lines[0].detail).toContain('500mg');
    expect(lines[0].detail).toContain('tablet');
  });

  it('entered Rx line stands alone and is marked; substitute proposal is named', () => {
    const lines = pharmacyLines(allocation, order);
    expect(lines[1]).toMatchObject({ entered: true, unitPrice: 25 });
    expect(lines[2]).toMatchObject({ action: 'substitute', substituteName: 'بديل مقترح', substituteStatus: 'proposed' });
  });

  it('negative control: an order line the allocation does not carry still shows as unavailable, never dropped', () => {
    const lines = pharmacyLines(allocation, order);
    expect(lines).toHaveLength(4);
    expect(lines[3]).toMatchObject({ name: 'غير متوفر', action: 'unavailable', qtyRequested: 3, unitPrice: null });
  });
});

describe('labLines / radiologyLines: test and exam types', () => {
  it('lab line carries category, sample, fasting and price', () => {
    const [line] = labLines({ items: [{ service_id: 'cbc', name_ar: 'صورة دم', name_en: 'CBC', category: 'hematology', sample_type: 'blood', price: 80, fasting_required: true, fasting_hours: 8 }] });
    expect(line).toMatchObject({ nameAr: 'صورة دم', category: 'hematology', sampleType: 'blood', price: 80, fasting: true, fastingHours: 8 });
  });

  it('radiology line carries modality, body part and contrast; top-level scan is the fallback', () => {
    const [line] = radiologyLines({ items: [{ service_id: 'mri1', name_ar: 'رنين مخ', modality: 'MRI', body_part: 'brain', contrast_required: true, price: 900 }] });
    expect(line).toMatchObject({ modality: 'MRI', bodyPart: 'brain', contrastRequired: true, price: 900 });
    const [fallback] = radiologyLines({ scan_name_ar: 'أشعة صدر', scan_type_code: 'CXR', total: 150 });
    expect(fallback).toMatchObject({ nameAr: 'أشعة صدر', shortCode: 'CXR', price: 150, modality: null });
  });
});

describe('doctorAppointmentView: schedule mapping keeps payment and complaint', () => {
  it('insurance appointment keeps insurer, member and complaint (the old mapping dropped them)', () => {
    const apt = doctorAppointmentView({
      id: 'a1', patient_name: 'Patient', patient_age: 40, service_type: 'clinic',
      scheduled_at: '2026-12-12T10:00:00Z', total: 300, complaint: 'صداع',
      payment_method: 'insurance', insurance_provider: 'Bupa', insurance_member_id: 'M1',
    }, '—');
    expect(apt).toMatchObject({ patient: 'Patient', age: 40, complaint: 'صداع', insurance: 'Bupa', insurance_member_id: 'M1' });
    expect(paymentView(apt).kind).toBe('insurance');
  });

  it('cash appointment is cash, never labelled insurance', () => {
    const apt = doctorAppointmentView({ id: 'a2', patient_name: 'P', payment_method: 'cash', total: 200 }, '—');
    expect(apt.insurance).toBe('Cash');
    expect(paymentView(apt).kind).toBe('cash');
  });
});

describe('nursingVisitView: the nurse sees the service before accepting', () => {
  it('visit payload carries service, duration, notes, total and insurance_details insurer', () => {
    const view = nursingVisitView({
      patient_name: 'سارة', patient_phone: '05xxxxxxxx', service_name_ar: 'حقنة عضلية',
      service_name_en: 'IM injection', duration: 'hour', sessions_count: 3,
      notes: 'يفضل الصباح', total: 450, scheduled_at: '2026-12-13T09:00:00Z',
      address: { address: 'حي النرجس', district: 'النرجس' },
      payment_method: 'insurance', insurance_status: 'approved',
      insurance_details: { company_name_ar: 'بوبا', member_id: 'M-9' },
    });
    expect(view).toMatchObject({
      patientName: 'سارة', serviceAr: 'حقنة عضلية', duration: 'hour', sessionsCount: 3,
      notes: 'يفضل الصباح', total: 450, address: 'حي النرجس',
    });
    expect(view.payment).toMatchObject({ kind: 'insurance', insuranceProvider: 'بوبا', insuranceMemberId: 'M-9' });
  });

  it('queue row alone (pre-acceptance: exact address/phone withheld server-side) still names the service and area', () => {
    const view = nursingVisitView(null, {
      patient_name: 'سارة', patient_phone: null, address: null, approx_area: 'النرجس',
      title_ar: 'رعاية منزلية', service_name_ar: 'تغيير ضماد', duration: 'shift',
      complaint: 'جرح قدم', total: 300, payment_method: 'cash', payment_status: 'pending',
    });
    expect(view).toMatchObject({ serviceAr: 'تغيير ضماد', duration: 'shift', notes: 'جرح قدم', address: null, approxArea: 'النرجس', patientPhone: null });
    expect(view.payment.kind).toBe('cash');
  });

  it('negative control: nothing sent, nothing invented', () => {
    const view = nursingVisitView({}, {});
    expect(view).toMatchObject({ patientName: null, serviceAr: null, notes: null, total: null, address: null });
    expect(view.payment.kind).toBe('unknown');
  });
});

describe('facilityJobView: detail depth and decision gating', () => {
  const base = {
    kind: 'lab', title_ar: 'تحاليل', patient_name: 'محمد', patient_age: 52, patient_gender: 'male',
    patient_allergies: ['بنسلين'], patient_chronic: ['سكري'], complaint: 'صيام 8 ساعات',
    scheduled_at: '2026-12-13T08:00:00Z', total: 180, attachments_count: 2,
    payment_method: 'insurance', insurance_provider: 'التعاونية', insurance_member_id: 'M-2',
  };
  it('incoming job surfaces profile, complaint, insurance and can be decided', () => {
    const view = facilityJobView({ ...base, universal_state: 'REQUESTED', domain_state: 'NEW_REQUEST', address: null, patient_phone: null, approx_area: 'الملقا' });
    expect(view).toMatchObject({ patientAge: 52, allergies: ['بنسلين'], chronic: ['سكري'], complaint: 'صيام 8 ساعات', attachmentsCount: 2, canDecide: true, address: null, approxArea: 'الملقا' });
    expect(view.payment).toMatchObject({ kind: 'insurance', insuranceProvider: 'التعاونية', insuranceMemberId: 'M-2' });
  });
  it('negative control: a confirmed job opens read-only — no accept/reject', () => {
    expect(facilityJobView({ ...base, universal_state: 'CONFIRMED', domain_state: 'CONFIRMED' }).canDecide).toBe(false);
    expect(facilityJobView({ ...base, universal_state: 'COMPLETED', domain_state: 'REPORTED' }).canDecide).toBe(false);
    expect(facilityJobView({}).canDecide).toBe(false);
  });
});
