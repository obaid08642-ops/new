import type { NextApiRequest, NextApiResponse } from 'next';
import { Readable } from 'node:stream';
import { UpstreamError, upstreamFailure, upstreamFetch } from '../../../lib/upstream';

const ACCESS_COOKIE = 'admin_access';
const REFRESH_COOKIE = 'admin_refresh';
const CSRF_COOKIE = 'admin_csrf';
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// x-market (M-06b): the admin shell's market selection; the backend's market middleware
// validates it (a hint naming an unserved market answers 400, never a silent default).
const FORWARDED_HEADERS = ['accept', 'content-type', 'if-match', 'if-none-match', 'x-step-up-token', 'x-market'];

function upstreamBase() {
  const value = process.env.ADMIN_BACKEND_URL;
  if (!value) throw new Error('ADMIN_BACKEND_URL is required');
  return value.replace(/\/$/, '');
}

function cookieValue(req: NextApiRequest, name: string) {
  return req.cookies[name] || null;
}

function csrfValid(req: NextApiRequest) {
  const sent = req.headers['x-admin-csrf'];
  const expected = cookieValue(req, CSRF_COOKIE);
  return typeof sent === 'string' && !!expected && sent === expected;
}

function incomingBody(req: NextApiRequest) {
  if (!WRITE_METHODS.has(req.method || 'GET')) return undefined;
  if (typeof req.body === 'string') return req.body;
  if (req.body === undefined || req.body === null) return undefined;
  return JSON.stringify(req.body);
}

function apiPath(req: NextApiRequest) {
  const segments = Array.isArray(req.query.path) ? req.query.path : [];
  const decoded = segments.map((segment) => decodeURIComponent(String(segment)));
  const query = new URLSearchParams();
  for (const [key, raw] of Object.entries(req.query)) {
    if (key === 'path') continue;
    for (const value of Array.isArray(raw) ? raw : [raw]) {
      if (typeof value === 'string') query.append(key, value);
    }
  }
  const suffix = query.toString();
  const encoded = segments.map((segment) => encodeURIComponent(String(segment))).join('/');
  // R6-2: pure 1:1 mapping — /api/admin/<x> → /api/v1/<x>. Admin pages call the
  // real backend paths (e.g. /api/admin/admin/finance/... for /api/v1/admin/...).
  // Server-side RBAC still applies; no rewrite rules live here.
  void decoded;
  return `/api/v1/${encoded}${suffix ? `?${suffix}` : ''}`;
}

/** One-shot refresh: returns fresh tokens + Set-Cookie headers, or null. */
async function tryRefresh(req: NextApiRequest): Promise<{ accessToken: string; cookies: string[] } | null> {
  const refreshToken = cookieValue(req, REFRESH_COOKIE);
  if (!refreshToken) return null;
  try {
    const r = await upstreamFetch(`${upstreamBase()}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
      redirect: 'manual',
    });
    if (!r.ok) return null;
    const payload: any = await r.json().catch(() => null);
    const accessToken = payload?.token?.accessToken || payload?.access_token || payload?.token;
    const refresh = payload?.token?.refreshToken || payload?.refresh_token;
    if (!accessToken) return null;
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    const cookies = [`${ACCESS_COOKIE}=${encodeURIComponent(accessToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60}${secure}`];
    if (refresh) cookies.push(`${REFRESH_COOKIE}=${encodeURIComponent(refresh)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 14}${secure}`);
    return { accessToken, cookies };
  } catch {
    return null;
  }
}

function copyResponseHeaders(response: Response, res: NextApiResponse) {
  const contentType = response.headers.get('content-type');
  const contentDisposition = response.headers.get('content-disposition');
  const cacheControl = response.headers.get('cache-control');
  res.setHeader('cache-control', cacheControl || 'no-store');
  if (contentType) res.setHeader('content-type', contentType);
  if (contentDisposition) res.setHeader('content-disposition', contentDisposition);
  if (cacheControl) res.setHeader('cache-control', cacheControl);
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!req.method) return res.status(405).json({ code: 'method_not_allowed' });
  if (WRITE_METHODS.has(req.method) && !csrfValid(req)) {
    return res.status(403).json({ code: 'csrf_validation_failed' });
  }

  const accessToken = cookieValue(req, ACCESS_COOKIE);
  if (!accessToken) return res.status(401).json({ code: 'admin_session_required' });

  // 15.1: the browser going away cancels the call to the backend, and the call has a timeout (none for an event stream).
  const gone = new AbortController();
  res.on('close', () => { if (!res.writableEnded) gone.abort(); });
  const stream = String(req.headers.accept || '').includes('text/event-stream');
  try {
    const headers = new Headers();
    for (const header of FORWARDED_HEADERS) {
      const value = req.headers[header];
      if (typeof value === 'string') headers.set(header, value);
    }
    headers.set('authorization', `Bearer ${accessToken}`);
    // Routes marked @RequireIdempotency reject writes without a key: keep the page's key, else mint one.
    if (WRITE_METHODS.has(req.method)) {
      const sentKey = req.headers['idempotency-key'];
      headers.set('idempotency-key', typeof sentKey === 'string' && sentKey.trim() ? sentKey.trim() : `admin-${crypto.randomUUID()}`);
    }
    headers.set('x-forwarded-for', req.socket.remoteAddress || '');
    headers.set('x-admin-bff', 'next-pages-router');
    // 7C-C3: the backend network-gate check needs this on every /api/v1/admin/* call.
    if (process.env.ADMIN_GATE_TOKEN) headers.set('x-admin-gate-token', process.env.ADMIN_GATE_TOKEN);
    // Device binding (NOT IP binding — mobile IPs rotate): stable per-browser id.
    let deviceId = cookieValue(req, 'admin_device');
    let setDeviceCookie: string | null = null;
    if (!deviceId || deviceId.length < 16) {
      deviceId = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
      setDeviceCookie = `admin_device=${deviceId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 365}`;
    }
    headers.set('x-admin-device', deviceId);

    const sentKey = req.headers['idempotency-key'];
    const upstreamInit = {
      method: req.method,
      headers,
      body: incomingBody(req),
      redirect: 'manual' as const,
      signal: gone.signal,
      callerKey: typeof sentKey === 'string' && !!sentKey.trim(),
      ...(stream ? { timeoutMs: 0 } : {}),
    };
    const response = await upstreamFetch(`${upstreamBase()}${apiPath(req)}`, upstreamInit);

    copyResponseHeaders(response, res);
    if (setDeviceCookie) res.appendHeader('set-cookie', setDeviceCookie);
    // BFF refresh flow: on 401, use the admin_refresh cookie → /auth/refresh → retry once.
    if (response.status === 401) {
      const refreshed = await tryRefresh(req);
      if (refreshed) {
        for (const c of refreshed.cookies) res.appendHeader('set-cookie', c);
        headers.set('authorization', `Bearer ${refreshed.accessToken}`);
        const retry = await upstreamFetch(`${upstreamBase()}${apiPath(req)}`, { ...upstreamInit, headers });
        copyResponseHeaders(retry, res);
        res.statusCode = retry.status;
        if (!retry.body) return res.end();
        const bytes = Buffer.from(await retry.arrayBuffer());
        return res.end(bytes);
      }
      res.setHeader('set-cookie', [
        `${ACCESS_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
        `${REFRESH_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
        `${CSRF_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`,
      ]);
    }

    res.statusCode = response.status;
    if (!response.body) return res.end();
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      res.setHeader('cache-control', 'no-cache, no-transform');
      res.setHeader('connection', 'keep-alive');
      Readable.fromWeb(response.body as never).pipe(res);
      return;
    }

    const bytes = Buffer.from(await response.arrayBuffer());
    return res.end(bytes);
  } catch (error) {
    if (error instanceof UpstreamError && error.kind === 'aborted') return; // the browser left; nobody to answer
    console.error('admin_bff_upstream_error', error);
    const failure = upstreamFailure(error);
    res.setHeader('retry-after', '2');
    return res.status(failure.status).json({ code: failure.code });
  }
}
