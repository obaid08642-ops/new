import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

/**
 * The deployed public base URL already contains the URI version. Nest's
 * Swagger scanner emits `/v1/...` paths for URI-versioned controllers, so the
 * document normalizes that prefix before it is served. This keeps every
 * documented operation resolvable as `https://api.nabd.plus/api/v1` + path.
 */
export const NABDAH_PUBLIC_API_V1_URL = 'https://api.nabd.plus/api/v1';
export const NABDAH_LOCAL_API_V1_URL = 'http://localhost:8002/api/v1';
export const NABDAH_ACCESS_TOKEN_SECURITY_SCHEME = 'access-token';

export function buildNabdahOpenApiConfig() {
  return new DocumentBuilder()
    .setTitle('Nabd+ Enterprise API')
    .setDescription([
      'The Nabd+ versioned backend API.',
      '',
      '**Authentication.** Protected operations require an `Authorization: Bearer <JWT>` header using the `access-token` scheme.',
      '**Authorization.** JWT authentication does not carry OAuth scopes in this API. Each operation documents its required account role and ownership constraints; clients must not infer authorization from authentication alone.',
      '**Compatibility.** Legacy operations remain documented only while supported and are marked deprecated with their canonical replacement.',
    ].join('\n'))
    .setVersion('2.0.0')
    .addServer(NABDAH_PUBLIC_API_V1_URL, 'Production API v1')
    .addServer(NABDAH_LOCAL_API_V1_URL, 'Local development API v1')
    .addBearerAuth({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description: 'A valid Nabdah access token. Roles and record ownership are enforced by the endpoint.',
    }, NABDAH_ACCESS_TOKEN_SECURITY_SCHEME)
    .build();
}

export function createNabdahOpenApiDocument(app: INestApplication): OpenAPIObject {
  const document = SwaggerModule.createDocument(app, buildNabdahOpenApiConfig());
  // F-A8: two scanned paths can normalise to the same key (e.g. `/api/v1/x` and
  // `/v1/x`). Building the map with fromEntries silently dropped the earlier
  // path item's operations. Merge per method instead: every operation from
  // every raw path survives; for a method present in both, the first scanned
  // registration wins (they are the same route registered under two prefixes).
  const mergedPaths: Record<string, any> = {};
  for (const [path, item] of Object.entries(document.paths)) {
    const key = path.replace(/^\/api\/v1(?=\/|$)|^\/v1(?=\/|$)/, '') || '/';
    const existing = mergedPaths[key];
    if (!existing) {
      mergedPaths[key] = { ...(item as any) };
      continue;
    }
    for (const [method, operation] of Object.entries(item as any)) {
      if (!(method in existing)) existing[method] = operation;
    }
  }

  document.paths = mergedPaths;
  addPatientContractPackPaths(document);
  declareTemplatedPathParams(document);
  return document;
}

/**
 * Every `{name}` in a path is a required path parameter. Swagger only documents the ones a
 * handler reads with @Param(), so stub routes (retired endpoints that answer a fixed error)
 * and wildcards came out with undeclared parameters, which makes the spec invalid for
 * clients and fuzzers. Declare the missing ones as plain strings.
 */
function declareTemplatedPathParams(document: OpenAPIObject) {
  const methods = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head'];
  for (const [path, item] of Object.entries(document.paths) as [string, any][]) {
    const names = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    if (!names.length) continue;
    const atPath = new Set((item.parameters || []).filter((p: any) => p?.in === 'path').map((p: any) => p.name));
    for (const method of methods) {
      const op = item[method];
      if (!op) continue;
      const declared = new Set([...atPath, ...(op.parameters || []).filter((p: any) => p?.in === 'path').map((p: any) => p.name)]);
      const missing = names.filter((n) => !declared.has(n));
      if (missing.length) {
        op.parameters = [...(op.parameters || []), ...missing.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } }))];
      }
    }
  }
}

/**
 * Explicit documentation for the contract-pack routes that are implemented in
 * this branch. Do not add aspirational endpoints here: the OpenAPI document is
 * a deployable client contract, not a roadmap.
 */
function addPatientContractPackPaths(document: OpenAPIObject) {
  const paths: any = document.paths;
  const json = { 'application/json': { schema: { type: 'object' } } };
  const bearer = [{ [NABDAH_ACCESS_TOKEN_SECURITY_SCHEME]: [] }];
  const idempotency = [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', format: 'uuid' } }];
  // F-A8: Object.assign overwrote any Swagger-scanned operation for these paths
  // with the generic {type:'object'} schemas below, losing the real DTO schemas.
  // Add per path+method only what the scan did not already produce.
  const contractPack: Record<string, any> = {
    '/auth/otp/request': {
      post: { summary: 'Request an opaque patient OTP', requestBody: { required: true, content: json }, responses: { 200: { description: 'Opaque delivery result', content: json }, 429: { description: 'Rate limited', content: json } } },
    },
    '/auth/otp/verify': {
      post: { summary: 'Verify a patient OTP and issue a 60-second exchange token', requestBody: { required: true, content: json }, responses: { 200: { description: 'Exchange token', content: json }, 401: { description: 'Invalid OTP', content: json }, 410: { description: 'Expired OTP', content: json }, 429: { description: 'Locked', content: json } } },
    },
    '/auth/session/exchange': {
      post: { summary: 'Exchange the one-time token for HttpOnly cookies', requestBody: { required: true, content: json }, responses: { 200: { description: 'Authenticated; no tokens in response body', content: json }, 401: { description: 'Invalid or consumed exchange token', content: json } } },
    },
    '/users/me/display': {
      get: { summary: 'Get bounded patient display DTO', security: bearer, responses: { 200: { description: 'Display DTO without PII', content: json }, 401: { description: 'Unauthenticated', content: json } } },
    },
    '/users/me': {
      patch: { summary: 'Update allowlisted patient display and health profile', security: bearer, requestBody: { required: true, content: json }, responses: { 200: { description: 'Display DTO', content: json }, 400: { description: 'Invalid allowlist field', content: json }, 401: { description: 'Unauthenticated', content: json } } },
    },
    '/users/me/health-id': {
      get: { summary: 'Issue a signed five-minute health ID QR payload', security: bearer, responses: { 200: { description: 'Health ID DTO', content: json }, 401: { description: 'Unauthenticated', content: json } } },
    },
    '/health/vitals-log': {
      get: { summary: 'List real patient vital readings only', security: bearer, responses: { 200: { description: 'Vital log items', content: json }, 401: { description: 'Unauthenticated', content: json } } },
    },
    '/health/vitals': {
      post: { summary: 'Create a patient-owned vital reading', security: bearer, parameters: idempotency, requestBody: { required: true, content: json }, responses: { 201: { description: 'Reading identifier', content: json }, 400: { description: 'Invalid reading or idempotency key', content: json }, 401: { description: 'Unauthenticated', content: json } } },
    },
    '/cart/items': {
      post: { summary: 'Add a pharmacy cart item resolved by the server catalog', security: bearer, requestBody: { required: true, content: json }, responses: { 201: { description: 'Cart result', content: json }, 404: { description: 'Medicine not found', content: json } } },
    },
  };
  for (const [path, item] of Object.entries(contractPack)) {
    const existing = paths[path];
    if (!existing) {
      paths[path] = item;
      continue;
    }
    for (const [method, operation] of Object.entries(item)) {
      if (!(method in existing)) existing[method] = operation;
    }
  }
}
