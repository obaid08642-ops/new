/**
 * Passkey step-up for sensitive admin actions (ban/unban/delete user, loyalty writes, ...).
 * The backend answers 403 `step_up_required` (or `step_up_invalid`) when the signed-in admin has a passkey and sent
 * no valid `X-Step-Up-Token`. The token is bound to `METHOD:/api/v1/<path>` (what the backend reads as req.method + req.path)
 * and, when the call carries a JSON body, to that body's hash (`#body=<sha256>`, stepUpActionWithBody),
 * so it is asked for the exact call that was refused, and the call is retried once with it.
 */
export const STEP_UP_HEADER = 'x-step-up-token';

export function isStepUpRefusal(status: number, payload: unknown): boolean {
  if (status !== 403 || !payload || typeof payload !== 'object') return false;
  const p = payload as { message?: unknown; code?: unknown };
  const code = typeof p.message === 'string' ? p.message : typeof p.code === 'string' ? p.code : '';
  return code === 'step_up_required' || code === 'step_up_invalid';
}

/** The action string the backend binds the token to: `METHOD:/api/v1/<path>`, no query, segments encoded as the proxy sends them. */
export function stepUpAction(method: string, bffPath: string): string {
  const withoutQuery = bffPath.split('?')[0];
  const rest = withoutQuery.replace(/^\/api\/admin\//, '');
  const encoded = rest.split('/').map((segment) => {
    try { return encodeURIComponent(decodeURIComponent(segment)); } catch { return segment; }
  }).join('/');
  return `${method.toUpperCase()}:/api/v1/${encoded}`;
}

/** Canonical JSON body, byte-identical to the backend's canonicalStepUpBody. */
export function canonicalStepUpBody(body: unknown): string {
  if (body === null || typeof body !== 'object') return JSON.stringify(body) ?? 'null';
  if (Array.isArray(body)) return `[${body.map((v) => canonicalStepUpBody(v === undefined ? null : v)).join(',')}]`;
  const entries = Object.entries(body as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStepUpBody(v)}`).join(',')}}`;
}

/**
 * The action for a call WITH a JSON body: `METHOD:/api/v1/path#body=<sha256>`
 * over the canonical body, so the minted token cannot be replayed against
 * the same route with a different payload. Falls back to the legacy
 * body-less action when there is no JSON body (DELETE, export, FormData)
 * or WebCrypto is unavailable — the backend accepts both forms, so the
 * fallback weakens binding for that call but never breaks it.
 */
export async function stepUpActionWithBody(method: string, bffPath: string, body?: string): Promise<string> {
  const legacy = stepUpAction(method, bffPath);
  if (!body || !globalThis.crypto?.subtle) return legacy;
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { return legacy; }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalStepUpBody(parsed)));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${legacy}#body=${hex}`;
}

interface StepUpDeps {
  post: (path: string, body?: unknown) => Promise<any>;
  email: () => Promise<string>;
  assert: (optionsJSON: any) => Promise<any>;
}

/** Runs the passkey ceremony and returns a short-lived token for `action`. */
export async function requestStepUpToken(action: string, deps: StepUpDeps): Promise<string> {
  const options = await deps.post('/api/admin/auth/step-up/options');
  const response = await deps.assert(options);
  const identifier = await deps.email();
  const issued = await deps.post('/api/admin/auth/step-up/issue', { identifier, action, response });
  if (!issued || typeof issued.token !== 'string' || !issued.token) throw new Error('step_up_token_missing');
  return issued.token;
}
