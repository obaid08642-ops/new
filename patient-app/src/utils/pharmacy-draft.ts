export type CartDraftLine = { id?: string; sku?: string; name?: string; name_ar?: string; qty?: number; quantity?: number; [key: string]: unknown };
/** A line of a request, as the cart and the prescription mapper give it. */
export type DraftLine = { id: string; sku?: string; name: string; qty: number; intake_source: string };
export type DeliveryAddress = { label?: string; street?: string; city?: string; lat?: number; lng?: number; short_address?: string };

export function buildPatientPharmacyDraft(items: CartDraftLine[], deliveryAddress: DeliveryAddress, prescriptionAttachment?: string, opts?: { fulfillment?: 'delivery' | 'pickup'; payment_mode?: 'cash' | 'insurance'; prescription_id?: string; family_member_id?: string }) {
  return {
    items: items.map((item) => ({
      raw_name: String(item.name_ar || item.name || '').trim(),
      qty: Math.max(1, Number(item.qty ?? item.quantity) || 1),
      sku: item.sku || item.id,
      intake_source: typeof item.intake_source === 'string' ? item.intake_source : 'cart',
    })).filter((item) => item.raw_name),
    delivery_address: {
      label: deliveryAddress.label || 'المنزل', street: deliveryAddress.street || '', city: deliveryAddress.city || '',
      lat: Number(deliveryAddress.lat), lng: Number(deliveryAddress.lng),
      ...(deliveryAddress.short_address ? { short_address: deliveryAddress.short_address } : {}),
    },
    prescription_attachments: prescriptionAttachment ? [prescriptionAttachment] : [],
    // F73: draft fulfillment + payment mode travel end-to-end. Decision 30: insurance or self-pay is chosen before the
    // request goes out; `payment_method` is what the broadcast reads to reach only in-network pharmacies (D-30 contract).
    fulfillment: opts?.fulfillment === 'pickup' ? 'pickup' : 'delivery',
    payment_mode: opts?.payment_mode === 'insurance' ? 'insurance' : 'cash',
    payment_method: opts?.payment_mode === 'insurance' ? 'insurance' : 'cash',
    // the saved prescription the order is for (backend CreateDto `prescription_id`), the same link the web sends
    ...(opts?.prescription_id ? { prescription_id: opts.prescription_id } : {}),
    // audit5 F-05 (owner decision 1): the family member this order is FOR, when the patient picked one at checkout;
    // self sends nothing, exactly as before (backend CreateDto `family_member_id`, checked against the caller's members)
    ...(opts?.family_member_id ? { family_member_id: opts.family_member_id } : {}),
  };
}

export function extractPatientPharmacyOrderId(response: any): string | null {
  const id = response?.data?.id || response?.id;
  return typeof id === 'string' && id.trim() ? id : null;
}
