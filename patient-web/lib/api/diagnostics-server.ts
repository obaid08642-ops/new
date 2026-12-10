import type { DiagnosticDomain } from "@/lib/api/diagnostics";
import { callPatientApi } from "@/lib/api/upstream";
import { patientApiUrl } from "@/lib/api/patient-api-url";
import { publicReadSignal } from "@/lib/api/public-timeout";

/** Server-only BFF boundary for private lab and radiology booking reads. */
export function getDiagnosticBookings(accessToken: string, domain: DiagnosticDomain) {
  return callPatientApi(`/${domain}/bookings/mine`, {}, accessToken);
}

export function getDiagnosticBooking(accessToken: string, domain: DiagnosticDomain, bookingId: string) {
  return callPatientApi(`/${domain}/bookings/${bookingId}`, {}, accessToken);
}

export function getDiagnosticTracking(accessToken: string, domain: DiagnosticDomain, bookingId: string) {
  return callPatientApi(`/${domain}/bookings/${bookingId}/tracking`, {}, accessToken);
}

export async function getCompatibleLabProviders(serviceId: string): Promise<any[]> {
  try {
    const response = await fetch(patientApiUrl(`/labs/compatible-providers?testIds=${encodeURIComponent(serviceId)}`), { signal: publicReadSignal(), headers: { Accept: "application/json" }, cache: "no-store" });
    if (!response.ok) return [];
    const data = await response.json().catch(() => []);
    return Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : []);
  } catch { return []; }
}
