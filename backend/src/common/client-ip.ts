import type { Request } from 'express';

/**
 * The address of the caller, for per-IP limits (SMS-pumping guard, login throttles) and audit rows.
 *
 * Uses `req.ip`: Express resolves it from `X-Forwarded-For` counting `trust proxy` hops (TRUST_PROXY_HOPS, default 2) from the RIGHT, so only
 * the entries our own proxies appended count. The FIRST `X-Forwarded-For` entry is not used: nginx appends to whatever the client sent
 * (`$proxy_add_x_forwarded_for`), so the first entry is client-chosen and a rotating fake value there would defeat every per-IP limit.
 */
/** Cloudflare + nginx = 2 hops today; 4 leaves room for one more own proxy, never an open-ended chain. */
export const MAX_TRUST_PROXY_HOPS = 4;
export const DEFAULT_TRUST_PROXY_HOPS = 2;

/**
 * Parse TRUST_PROXY_HOPS strictly (Phase 2 item 28). Raw parseInt accepted
 * 999 (every X-Forwarded-For entry trusted -> client-spoofable per-IP
 * limits), -5 and "2abc". Only a plain integer 0..MAX is honoured; unset
 * or anything else falls back to the documented Cloudflare+nginx topology
 * (2), never to an unbounded or collapsed chain. The owner still confirms
 * the real hop count on the server before SEC-5 relies on it.
 */
export function parseTrustProxyHops(raw: string | undefined): number {
  const v = String(raw ?? '').trim();
  if (!/^\d+$/.test(v)) return DEFAULT_TRUST_PROXY_HOPS;
  const n = Number(v);
  return n <= MAX_TRUST_PROXY_HOPS ? n : DEFAULT_TRUST_PROXY_HOPS;
}

export function clientIp(req: Pick<Request, 'ip'> & { socket?: { remoteAddress?: string } }): string | undefined {
  const ip = String(req?.ip || req?.socket?.remoteAddress || '').trim();
  return ip || undefined;
}
