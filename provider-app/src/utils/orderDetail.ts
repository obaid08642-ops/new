/**
 * Order-detail deepening per role (owner 2026-12-11): pure view builders for the provider
 * order card/detail, so every role sees the detail it acts on — pharmacy: the medicine list
 * (strength/form, availability, alternative, price) and Rx/photo; doctor: cash vs insurance;
 * lab: the test types; radiology: the exam types; patient name everywhere it is revealed.
 * No invented values: a field the server did not send stays null and the screen hides it.
 */

export type PaymentKind = 'cash' | 'cod' | 'card' | 'insurance' | 'unknown';

export interface PaymentView {
  kind: PaymentKind;
  /** insurer name when insurance, else null */
  insuranceProvider: string | null;
  insuranceMemberId: string | null;
  /** raw server payment/insurance status, null when not sent */
  status: string | null;
  paid: boolean;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Cash vs insurance (and card/COD) from any of the shapes the queues send. */
export function paymentView(source: any): PaymentView {
  const raw = source && typeof source === 'object' ? source : {};
  const order = raw.order && typeof raw.order === 'object' ? raw.order : {};
  const method = String(
    raw.payment_method || order.payment_method || raw.coverage_mode || order.coverage_mode
    || raw.payment_summary?.method || (raw.insurance_provider || raw.insurance || order.insurance_details ? 'insurance' : ''),
  ).toLowerCase();
  const kind: PaymentKind = method === 'insurance' ? 'insurance'
    : method === 'cod' || method === 'cash_on_delivery' ? 'cod'
    : method === 'card' ? 'card'
    : method === 'cash' ? 'cash'
    : 'unknown';
  const ins = raw.insurance && typeof raw.insurance === 'object' ? raw.insurance
    : raw.insurance_details && typeof raw.insurance_details === 'object' ? raw.insurance_details
    : order.insurance_details && typeof order.insurance_details === 'object' ? order.insurance_details : null;
  const status = str(raw.payment_status) || str(order.payment_status) || str(raw.insurance_status) || str(order.insurance_status);
  return {
    kind,
    insuranceProvider: str(raw.insurance_provider)
      || (typeof raw.insurance === 'string' && raw.insurance !== 'Cash' ? raw.insurance : null)
      || str(ins?.company_name_ar) || str(ins?.company_name_en),
    insuranceMemberId: str(raw.insurance_member_id) || str(ins?.member_id) || str(ins?.memberId),
    status,
    paid: String(status || '').toLowerCase() === 'paid' || raw.paid === true,
  };
}

export interface PharmacyLine {
  key: string;
  name: string;
  detail: string | null; // generic · dosage · form · frequency · duration
  qtyRequested: number | null;
  qtyOffered: number | null;
  unitPrice: number | null;
  action: string | null; // available | substitute | unavailable (allocation lines)
  entered: boolean;
  substituteName: string | null;
  substituteStatus: string | null;
  notes: string | null;
  photoUri: string | null;
}

const joinDetail = (parts: unknown[]): string | null => {
  const clean = parts.map(str).filter(Boolean) as string[];
  return clean.length ? [...new Set(clean)].join(' · ') : null;
};

/**
 * The medicine list of a selected allocation: allocation lines merged with the order lines
 * (strength/form/regimen/photo live on the order line; availability/alternative/price on the
 * allocation line). Entered lines (read off the Rx/photo) have no order line and stand alone.
 * Order lines the allocation does not carry (unavailable at offer time) still show.
 */
export function pharmacyLines(allocation: any, order: any): PharmacyLine[] {
  const allocItems = Array.isArray(allocation?.items) ? allocation.items : [];
  const orderItems = Array.isArray(order?.items) ? order.items : [];
  const byId = new Map<string, any>(orderItems.map((i: any) => [String(i?.id), i]));
  const seen = new Set<string>();
  const lines: PharmacyLine[] = allocItems.map((item: any, index: number) => {
    const src: any = byId.get(String(item?.order_item_id)) || {};
    if (src.id) seen.add(String(src.id));
    return {
      key: String(item?.id || item?.order_item_id || index),
      name: str(item?.name) || str(src.name_ar) || str(src.name_en) || str(src.raw_name) || str(item?.sku) || '—',
      detail: joinDetail([src.generic_name, src.dosage, src.form, src.frequency, src.duration]),
      qtyRequested: num(item?.qty_requested) ?? num(src.qty),
      qtyOffered: num(item?.qty_offered),
      unitPrice: num(item?.unit_price),
      action: str(item?.action),
      entered: item?.entered === true || String(item?.order_item_id || '').startsWith('entered:'),
      substituteName: str(item?.substitute_proposal?.name) || (item?.action === 'substitute' ? str(item?.name) : null),
      substituteStatus: str(item?.substitute_status),
      notes: str(item?.notes) || str(src.notes),
      photoUri: str(src.photo_uri),
    };
  });
  for (const src of orderItems) {
    if (seen.has(String(src?.id))) continue;
    lines.push({
      key: `order-${String(src?.id)}`,
      name: str(src.name_ar) || str(src.name_en) || str(src.raw_name) || '—',
      detail: joinDetail([src.generic_name, src.dosage, src.form, src.frequency, src.duration]),
      qtyRequested: num(src.qty),
      qtyOffered: null,
      unitPrice: null,
      action: 'unavailable',
      entered: false,
      substituteName: null,
      substituteStatus: null,
      notes: str(src.notes),
      photoUri: str(src.photo_uri),
    });
  }
  return lines;
}

export interface LabLine {
  key: string;
  nameAr: string | null;
  nameEn: string | null;
  category: string | null;
  sampleType: string | null;
  price: number | null;
  fasting: boolean;
  fastingHours: number | null;
  preparationAr: string | null;
  preparationEn: string | null;
  turnaroundHours: number | null;
}

/** The test types of a lab booking, from its lines (never only ids). */
export function labLines(order: any): LabLine[] {
  const items = Array.isArray(order?.items) ? order.items : [];
  return items.map((item: any, index: number) => ({
    key: String(item?.service_id || index),
    nameAr: str(item?.names?.ar) || str(item?.name_ar),
    nameEn: str(item?.names?.en) || str(item?.name_en),
    category: str(item?.category),
    sampleType: str(item?.sample_type),
    price: num(item?.price),
    fasting: item?.fasting_required === true,
    fastingHours: num(item?.fasting_hours),
    preparationAr: str(item?.preparation_ar),
    preparationEn: str(item?.preparation_en),
    turnaroundHours: num(item?.turnaround_hours),
  }));
}

export interface RadiologyLine {
  key: string;
  nameAr: string | null;
  nameEn: string | null;
  modality: string | null;
  bodyPart: string | null;
  shortCode: string | null;
  price: number | null;
  contrastRequired: boolean | null;
  fasting: boolean;
  fastingHours: number | null;
  preparationAr: string | null;
  preparationEn: string | null;
  durationMinutes: number | null;
}

/** The exam types of a radiology booking; falls back to the top-level scan fields. */
export function radiologyLines(order: any): RadiologyLine[] {
  const items = Array.isArray(order?.items) && order.items.length ? order.items : [{}];
  return items.map((item: any, index: number) => ({
    key: String(item?.service_id || index),
    nameAr: str(item?.names?.ar) || str(item?.name_ar) || str(order?.scan_names?.ar) || str(order?.scan_name_ar),
    nameEn: str(item?.names?.en) || str(item?.name_en) || str(order?.scan_names?.en) || str(order?.scan_name_en),
    modality: str(item?.modality),
    bodyPart: str(item?.body_part),
    shortCode: str(item?.short_code) || str(order?.scan_type_code),
    price: num(item?.price) ?? num(order?.total),
    contrastRequired: typeof item?.contrast_required === 'boolean' ? item.contrast_required : null,
    fasting: item?.fasting_required === true,
    fastingHours: num(item?.fasting_hours),
    preparationAr: str(item?.preparation_ar),
    preparationEn: str(item?.preparation_en),
    durationMinutes: num(item?.estimated_duration_minutes),
  }));
}

/** Doctor queue row -> appointment detail shape: payment and complaint survive the mapping. */
export function doctorAppointmentView(x: any, fallbackPatient: string): any {
  const payment = paymentView(x);
  return {
    id: x?.id,
    patient: str(x?.patient_name) || fallbackPatient,
    age: x?.patient_age ?? x?.age ?? null,
    type: x?.service_type || 'video',
    time: x?.scheduled_at ? new Date(x.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
    scheduled_at: x?.scheduled_at || null,
    status: x?.status || x?.domain_state || 'confirmed',
    price: x?.total ?? x?.price ?? 0,
    complaint: str(x?.complaint) || str(x?.title_ar) || '',
    payment_method: x?.payment_method || (payment.kind === 'unknown' ? 'cash' : payment.kind),
    payment_status: x?.payment_status || null,
    paid: payment.paid,
    insurance_provider: payment.insuranceProvider,
    insurance_member_id: payment.insuranceMemberId,
    insurance: payment.kind === 'insurance' ? (payment.insuranceProvider || 'Insurance') : 'Cash',
    policyClass: x?.policy_class || null,
    raw: x,
  };
}

export interface NursingVisitView {
  patientName: string | null;
  patientPhone: string | null;
  serviceAr: string | null;
  serviceEn: string | null;
  duration: string | null;
  sessionsCount: number | null;
  notes: string | null;
  total: number | null;
  scheduledAt: string | null;
  address: string | null;
  approxArea: string | null;
  payment: PaymentView;
}

/**
 * The nursing visit detail (#3046 residual): the field-ops card showed only
 * patient/address/id/state/schedule, so the nurse accepted without the service,
 * its duration, the patient's notes, or cash-vs-insurance. Reads the fetched
 * visit first and the queue row second (either may be the only copy); a field
 * neither sent stays null and the screen hides it. Exact address/phone are
 * whatever the server sent — pre-acceptance withholding stays server-side
 * (provider-job-privacy), this builder never widens it.
 */
export function nursingVisitView(visit: any, order?: any): NursingVisitView {
  const v = visit && typeof visit === 'object' ? visit : {};
  const o = order && typeof order === 'object' ? order : {};
  const addr = (x: any): string | null =>
    typeof x === 'string' ? str(x) : str(x?.address);
  return {
    patientName: str(v.patient_name) || str(o.patient_name) || str(o.patient),
    patientPhone: str(v.patient_phone) || str(o.patient_phone),
    serviceAr: str(v.service_name_ar) || str(o.service_name_ar) || str(o.title_ar),
    serviceEn: str(v.service_name_en) || str(o.service_name_en),
    duration: str(v.duration) || str(o.duration),
    sessionsCount: num(v.sessions_count) ?? num(o.sessions_count),
    notes: str(v.notes) || str(o.complaint) || str(o.notes),
    total: num(v.total) ?? num(o.total),
    scheduledAt: str(v.scheduled_at) || str(o.scheduled_at),
    address: addr(v.address) || addr(o.address),
    approxArea: str(o.approx_area),
    payment: paymentView({ ...o, ...v }),
  };
}

export interface FacilityJobView {
  kind: string | null;
  titleAr: string | null;
  patientName: string | null;
  patientPhone: string | null;
  patientAge: number | null;
  patientGender: string | null;
  allergies: string[];
  chronic: string[];
  complaint: string | null;
  scheduledAt: string | null;
  total: number | null;
  address: string | null;
  approxArea: string | null;
  attachmentsCount: number;
  /** accept/reject only while the job still waits on the facility's decision */
  canDecide: boolean;
  payment: PaymentView;
}

const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(str).filter(Boolean) as string[] : [];

/**
 * The facility order detail (#3046 residual): the screen showed patient +
 * service + total and accept/reject for EVERY job, including already-confirmed
 * ones the orders tab would not even open. The queue row already carries the
 * patient profile, complaint, schedule, payment/insurance and the
 * privacy-gated address/phone — this surfaces them, and canDecide keeps the
 * decision buttons on incoming jobs only.
 */
export function facilityJobView(order: any): FacilityJobView {
  const o = order && typeof order === 'object' ? order : {};
  const universal = str(o.universal_state);
  const domain = str(o.domain_state) || str(o.state) || str(o.status);
  const addr = typeof o.address === 'string' ? str(o.address) : str(o.address?.address);
  return {
    kind: str(o.kind) || str(o.type),
    titleAr: str(o.title_ar) || str(o.svc) || str(o.service_name) || str(o.service_name_ar),
    patientName: str(o.patient_name),
    patientPhone: str(o.patient_phone),
    patientAge: num(o.patient_age),
    patientGender: str(o.patient_gender),
    allergies: strList(o.patient_allergies),
    chronic: strList(o.patient_chronic),
    complaint: str(o.complaint) || str(o.notes),
    scheduledAt: str(o.scheduled_at),
    total: num(o.total),
    address: addr,
    approxArea: str(o.approx_area),
    attachmentsCount: num(o.attachments_count) ?? 0,
    canDecide: universal === 'REQUESTED' || universal === 'ASSIGNED'
      || (!universal && ['NEW_REQUEST', 'PENDING', 'PROVIDER_ASSIGNED', 'PHARMACY_RECEIVED'].includes(String(domain || ''))),
    payment: paymentView(o),
  };
}
