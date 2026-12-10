import { isIP } from "node:net";

/**
 * SEC-5 (F6): the real client address behind our own proxies, for forwarding to the backend so its
 * per-IP rate-limit buckets are per visitor, not one bucket for every web user (the BFF container).
 *
 * Chain in production (deploy/nginx/conf.d/nabd-web.conf + deploy/.env.production.example):
 * client -> Cloudflare -> nginx -> patient-web BFF -> backend (direct, internal).
 * Cloudflare appends the connecting client address to X-Forwarded-For and nginx appends the
 * Cloudflare edge address ($proxy_add_x_forwarded_for), so the LAST `hops` entries were appended by
 * proxies we control and the first of those is the client. Anything to the LEFT of that window was
 * supplied by the client itself and is never trusted (a rotating fake value there must not mint a
 * fresh rate-limit bucket). If the header carries fewer entries than the configured hops, the
 * address cannot be proven and nothing is forwarded (the backend then buckets by the BFF address,
 * the old behaviour) rather than trusting a client-chosen value.
 */
export function trustedProxyHops(env: Record<string, string | undefined> = process.env): number {
  const raw = Number.parseInt(env.PATIENT_WEB_TRUSTED_PROXY_HOPS || "2", 10);
  return Number.isFinite(raw) ? Math.min(5, Math.max(0, raw)) : 2;
}

export function isIpAddress(value: string): boolean {
  return isIP(value) !== 0;
}

/** The client address proven by the trusted-hop window of X-Forwarded-For, or null when unprovable. */
export function trustedClientIp(forwardedFor: string | null | undefined, hops: number = trustedProxyHops()): string | null {
  if (!forwardedFor || hops < 1) return null;
  const entries = forwardedFor.split(",").map((e) => e.trim()).filter(Boolean);
  if (entries.length < hops) return null;
  const candidate = entries[entries.length - hops];
  return isIpAddress(candidate) ? candidate : null;
}

/**
 * Headers that carry the proven client address to the backend as a SINGLE X-Forwarded-For entry.
 * The backend counts TRUST_PROXY_HOPS=2 from the right (Cloudflare + nginx on the direct API path,
 * where two appends push any client-supplied value out of the trusted window); on the BFF path the
 * socket peer is this BFF and the single entry is the client, so req.ip is the visitor either way.
 * A direct caller cannot forge this: reaching the backend through Cloudflare+nginx appends two
 * entries after anything they sent.
 */
export function clientIpHeaders(forwardedFor: string | null | undefined, hops?: number): Record<string, string> {
  const ip = trustedClientIp(forwardedFor, hops);
  return ip ? { "x-forwarded-for": ip } : {};
}
