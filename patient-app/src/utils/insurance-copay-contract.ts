export type InsuranceCopayState = 'PENDING_PROVIDER_REVIEW' | 'APPROVED_FULL' | 'COPAY_PENDING' | 'COPAY_PAID' | 'REJECTED' | 'SELF_PAY_PENDING' | 'SELF_PAY_PAID' | 'EXPIRED' | 'CANCELLED' | 'APPEAL_PENDING';

export type InsuranceCopayRequest = {
  id: string;
  booking_id: string;
  booking_kind: string;
  state: InsuranceCopayState;
  price: number;
  copay_amount: number;
  self_pay_amount: number;
  policy?: { company_name?: string };
  /** The provider's record of the insurer's decision; present only when the server sent it (never invented). */
  approval_code?: string;
  copay_percent?: number;
  rejection_reason?: string;
  /** audit5 F-01: the resubmission counter and the filed appeal, as the server sent them — they gate the appeal/resubmit actions. */
  resubmission_count?: number;
  appeal_filed?: boolean;
};

/** The optional decision fields of a request row (the approval number is `approval_code` from the provider app, `insurer_approval_code` from the insurance engine): a missing, null or wrongly typed value is simply left out. */
export function insuranceDecisionOf(row: unknown): Pick<InsuranceCopayRequest, 'approval_code' | 'copay_percent' | 'rejection_reason'> {
  const rec = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const percent = typeof rec.copay_percent === 'number' && Number.isFinite(rec.copay_percent) && rec.copay_percent >= 0 && rec.copay_percent <= 100 ? rec.copay_percent : undefined;
  return { approval_code: text(rec.approval_code) ?? text(rec.insurer_approval_code), copay_percent: percent, rejection_reason: text(rec.rejection_reason) };
}

export function parseInsuranceCopayRequest(value: unknown): InsuranceCopayRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('insurance request not found');
  const request = value as Record<string, unknown>;
  const id = typeof request.id === 'string' ? request.id.trim() : '';
  const bookingId = typeof request.booking_id === 'string' ? request.booking_id.trim() : '';
  const state = typeof request.state === 'string' ? request.state : '';
  const price = Number(request.price);
  const copay = Number(request.copay_amount ?? 0);
  const selfPay = Number(request.self_pay_amount ?? 0);
  const allowed = new Set<InsuranceCopayState>(['PENDING_PROVIDER_REVIEW', 'APPROVED_FULL', 'COPAY_PENDING', 'COPAY_PAID', 'REJECTED', 'SELF_PAY_PENDING', 'SELF_PAY_PAID', 'EXPIRED', 'CANCELLED', 'APPEAL_PENDING']);
  if (!id || !bookingId || !allowed.has(state as InsuranceCopayState) || !Number.isFinite(price) || price <= 0 || !Number.isFinite(copay) || copay < 0 || !Number.isFinite(selfPay) || selfPay < 0) {
    throw new Error('invalid insurance request contract');
  }
  const resubmissions = Number(request.resubmission_count);
  return { id, booking_id: bookingId, booking_kind: typeof request.booking_kind === 'string' ? request.booking_kind : '', state: state as InsuranceCopayState, price, copay_amount: copay, self_pay_amount: selfPay, policy: request.policy as InsuranceCopayRequest['policy'], ...insuranceDecisionOf(request), ...(Number.isFinite(resubmissions) && resubmissions >= 0 ? { resubmission_count: Math.floor(resubmissions) } : {}), ...(request.appeal && typeof request.appeal === 'object' ? { appeal_filed: true } : {}) };
}

export function insurancePaymentAction(request: InsuranceCopayRequest): 'provider_review' | 'covered' | 'checkout_copay' | 'accept_self_pay' | 'checkout_self_pay' | 'paid' | 'unavailable' | 'appeal_pending' {
  if (request.state === 'APPEAL_PENDING') return 'appeal_pending';
  if (request.state === 'PENDING_PROVIDER_REVIEW') return 'provider_review';
  if (request.state === 'APPROVED_FULL' && request.copay_amount === 0) return 'covered';
  if (request.state === 'COPAY_PENDING' && request.copay_amount > 0) return 'checkout_copay';
  if (request.state === 'REJECTED') return 'accept_self_pay';
  if (request.state === 'SELF_PAY_PENDING' && request.self_pay_amount > 0) return 'checkout_self_pay';
  if (request.state === 'COPAY_PAID' || request.state === 'SELF_PAY_PAID') return 'paid';
  return 'unavailable';
}

export function insuranceSelfPayHeaders(requestId: string): Record<string, string> {
  const random = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
  return { 'Idempotency-Key': `insurance-self-pay-${requestId}-${random}`.slice(0, 128) };
}
