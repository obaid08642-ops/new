/**
 * The pure half of the patient API boundary: building the upstream URL. It reads no request
 * data, so the static/ISR public pages may import it (tests/static-public-pages.test.ts).
 * The authenticated call, which forwards the proven client IP from the request headers, lives in
 * lib/api/upstream.ts; keeping the two apart is what keeps a static page's import graph
 * free of request-scoped modules.
 */
const API_BASE_URL = (
  process.env.NABD_API_BASE_URL ||
  process.env.INTERNAL_API_BASE_URL ||
  process.env.BACKEND_INTERNAL_URL ||
  (process.env.NODE_ENV === "production" ? "http://nabdah-backend:8002/api/v1" : "http://localhost:8002/api/v1")
).replace(/\/$/, "");

export function patientApiUrl(path: string) {
  if (!path.startsWith("/") || path.includes("..")) throw new Error("invalid_patient_api_path");
  return `${API_BASE_URL}${path}`;
}
