// IMPORTANT: instrument.ts must be the first import (tracing setup).
import './instrument';
import './config/strip-placeholder-secrets';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger, VersioningType, RequestMethod } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { createNabdahOpenApiDocument } from './config/openapi.config';
import { ConfiguredIoAdapter } from './config/configured-io.adapter';
import helmet from 'helmet';
import { contentSecurityPolicy, newCspNonce } from './common/security-headers';

// Fastify adapter — activated only when USE_FASTIFY=true (staging test, opt-in)
const useFastify = process.env.USE_FASTIFY === 'true';
let FastifyAdapter: any = null;
let fastifyCookie: any = null;
let fastifyMultipart: any = null;
if (useFastify) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  FastifyAdapter = require('@nestjs/platform-fastify').FastifyAdapter;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  fastifyCookie = require('@fastify/cookie');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  fastifyMultipart = require('@fastify/multipart');
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const cluster = require('node:cluster');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const os = require('node:os');
// Phase 5.3: NoSQL injection guard — strips $-operators/dots from req payloads
// eslint-disable-next-line @typescript-eslint/no-var-requires
const mongoSanitize = require('express-mongo-sanitize');
import { SentryExceptionFilter } from './common/sentry.filter';
import { processRole } from './common/process-role';
import { affordableWorkers, clusterAllowedForRole, requestedClusterWorkers, restartDelayMs, shouldFork } from './common/cluster-config';
import { capListLimitValues, listLimitMiddleware, stripLineSeparatorsFromValues } from './common/list-limit.middleware';
const cookieParser = require('cookie-parser');
const compression = require('compression');
import { WinstonModule } from 'nest-winston';
import { bootstrapWinstonOptions } from './common/winston-logger';
import { LoggerService } from './common/logger.service';
import { logEvent } from './common/structured-logger';

// ── Cluster mode (docs/perf/CLUSTER_MODE.md) ─────────────────────────────────
// OFF unless CLUSTER_WORKERS >= 2 (default 1 = one process, as in production today). The owner turns it on together with the RAM upgrade.
// Workers only fit when there is free RAM for them, and only the API role forks (PROCESS_ROLE=api): with the default role every worker
// would run every cron job and queue consumer N times.
const clusterRole = processRole();
let clusterWorkers = requestedClusterWorkers(process.env, os.cpus().length);
let clusterNote: string | null = null;
if ((cluster as any).isPrimary && clusterWorkers >= 2) {
  if (!clusterAllowedForRole(clusterRole)) {
    clusterNote = `cluster off: CLUSTER_WORKERS=${clusterWorkers} needs PROCESS_ROLE=api (this process runs background work, role ${clusterRole})`;
    clusterWorkers = 1;
  } else {
    const fit = affordableWorkers(clusterWorkers, os.freemem());
    if (fit < clusterWorkers) clusterNote = `cluster workers cut from ${clusterWorkers} to ${fit}: free RAM ${Math.round(os.freemem() / 1048576)} MB`;
    clusterWorkers = fit;
  }
  if (clusterNote) logEvent('warn', 'cluster_adjusted', { note: clusterNote }, 'cluster');
}
if ((cluster as any).isPrimary) process.env.CLUSTER_EFFECTIVE_WORKERS = String(clusterWorkers);

const clusterEnabled = shouldFork(clusterWorkers, { isPrimary: !!(cluster as any).isPrimary, nodeEnv: process.env.NODE_ENV, role: clusterRole });

if (clusterEnabled) {
  logEvent('info', 'cluster_starting', { workers: clusterWorkers, cpu_cores: os.cpus().length, free_ram_mb: Math.round(os.freemem() / 1048576) }, 'cluster');

  for (let i = 0; i < clusterWorkers; i++) {
    (cluster as any).fork();
  }

  const exits: number[] = [];
  (cluster as any).on('exit', (worker: any, code: number, signal: string) => {
    const now = Date.now();
    exits.push(now);
    while (exits.length && now - exits[0] > 60_000) exits.shift();
    const delay = restartDelayMs(exits.length - 1);
    logEvent('warn', 'cluster_worker_exited', { pid: worker.process.pid, exit_code: code, signal, restart_in_ms: delay, exits_last_minute: exits.length }, 'cluster');
    // a worker that dies on boot must not spin: the delay doubles with each exit inside the last minute
    setTimeout(() => (cluster as any).fork(), delay).unref?.();
  });

  (cluster as any).on('online', (worker: any) => {
    logEvent('info', 'cluster_worker_online', { pid: worker.process.pid }, 'cluster');
  });
} else {
  // Worker process or single process: run the NestJS app normally
  bootstrap().catch((err) => {
    logEvent('error', 'bootstrap_failed', { error: (err as Error)?.message, stack: String((err as Error)?.stack ?? '').split('\n').slice(0, 8).join('\n') }, 'bootstrap');
    process.exit(1);
  });
}

async function bootstrap() {
  // 20.3: while Nest boots, winston at LOG_LEVEL (debug in development, info in production) prints the same JSON as the
  // app logger; as soon as the app exists `app.useLogger(LoggerService)` takes over every Logger in the process.
  const bootLogger = () => WinstonModule.createLogger(bootstrapWinstonOptions());

  if (process.env.USE_MEMORY_MONGO === 'true') {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('FATAL: USE_MEMORY_MONGO must not be enabled in production');
    }
    logEvent('info', 'memory_mongo_starting', {}, 'bootstrap');
    try {
      const { MongoMemoryServer } = await import('mongodb-memory-server');
      const mongod = await MongoMemoryServer.create();
      process.env.MONGO_URL = mongod.getUri();
      logEvent('info', 'memory_mongo_started', {}, 'bootstrap');
    } catch (e) {
      // F-A6: fail fast — booting on with MONGO_URL unset would silently run against the
      // default/configured Mongo (or fail later, confusingly) instead of the requested
      // in-memory instance.
      logEvent('error', 'memory_mongo_failed', { error: (e as Error)?.message }, 'bootstrap');
      throw e;
    }
  }

  const configuredOrigins = process.env.ALLOWED_ORIGINS?.split(',').map((origin) => origin.trim()).filter(Boolean);
  if (process.env.NODE_ENV === 'production' && !configuredOrigins?.length) {
    throw new Error('FATAL: ALLOWED_ORIGINS is required in production');
  }
  const allowedOrigins = configuredOrigins?.length ? configuredOrigins : true;

  const app = useFastify
    ? await NestFactory.create(AppModule, new FastifyAdapter({
        logger: false, trustProxy: true, connectionTimeout: 30000, keepAliveTimeout: 65000, bodyLimit: 10 * 1024 * 1024,
      }), {
        cors: typeof allowedOrigins === 'boolean' ? allowedOrigins : {
          origin: allowedOrigins, credentials: true,
          methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        },
        logger: bootLogger(),
      })
    : await NestFactory.create(AppModule, {
        cors: typeof allowedOrigins === 'boolean' ? allowedOrigins : {
          origin: allowedOrigins, credentials: true,
          methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        },
        logger: bootLogger(),
      });
  // every `new Logger(...)`, Nest's own lines and logEvent now go through one logger: JSON, masked, with the request id
  app.useLogger(app.get(LoggerService));
  const logger = new Logger('Bootstrap');

  if (useFastify) {
    await (app as any).register(fastifyCookie);
    await (app as any).register(fastifyMultipart, { limits: { fileSize: 10 * 1024 * 1024 } });
    // F-A5: parity with the Express branch below — the Phase 5.3 NoSQL
    // sanitisation and the P14.25 list limit used to be installed only as
    // Express middleware, so the opt-in Fastify path ran without either.
    // These preHandler hooks perform the same cap + sanitize on the parsed
    // request parts (Fastify has no URL-rewriting middleware stage).
    const fastifyInstance = (app as any).getHttpAdapter().getInstance();
    fastifyInstance.addHook('preHandler', (request: any, _reply: any, done: () => void) => {
      if (request.query && typeof request.query === 'object') {
        capListLimitValues(request.query);
        stripLineSeparatorsFromValues(request.query);
        mongoSanitize.sanitize(request.query, { replaceWith: '_' });
      }
      if (request.params && typeof request.params === 'object') {
        mongoSanitize.sanitize(request.params, { replaceWith: '_' });
      }
      if (request.body && typeof request.body === 'object') {
        mongoSanitize.sanitize(request.body, { replaceWith: '_' });
      }
      done();
    });
    logger.log('Fastify adapter enabled (USE_FASTIFY=true)');
  } else {
    const trustProxyHops = Number.parseInt(process.env.TRUST_PROXY_HOPS || '2', 10);
    app.getHttpAdapter().getInstance().set('trust proxy', Number.isFinite(trustProxyHops) ? trustProxyHops : 2);
    // P14.25: no list endpoint can be asked for an unbounded page
    app.use(listLimitMiddleware);
    app.use((req: any, _res: any, next: any) => {
      if (req.body && typeof req.body === 'object') {
        mongoSanitize.sanitize(req.body, { replaceWith: '_' });
      }
      if (req.params && typeof req.params === 'object') {
        mongoSanitize.sanitize(req.params, { replaceWith: '_' });
      }
      if (req.query && typeof req.query === 'object') {
        mongoSanitize.sanitize(req.query, { replaceWith: '_' });
      }
      next();
    });
  }
  // F68: helmet for the transport/header defaults, plus a real CSP. The previous
  // policy allowed 'unsafe-inline' for scripts, so an injected <script> still ran.
  // A per-request nonce is issued and attached to the request (no controller
  // renders inline script today, so strict CSP is safe to adopt).
  app.use((req: any, res: any, next: any) => {
    const nonce = newCspNonce();
    req.cspNonce = nonce;
    res.setHeader(
      'Content-Security-Policy',
      contentSecurityPolicy({
        nonce,
        isProduction: process.env.NODE_ENV === 'production',
        // `allowedOrigins` is `true` when nothing was configured (reflect the
        // request origin); the CSP only needs the explicit list.
        allowedOrigins: Array.isArray(allowedOrigins) ? allowedOrigins : configuredOrigins ?? [],
      }),
    );
    next();
  });
  app.use(helmet({
    // The policy above is set explicitly, per request, with a nonce.
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    // 16.4: the same HSTS the security middleware sets (two years, every subdomain, preload-eligible).
    strictTransportSecurity: { maxAge: 63072000, includeSubDomains: true, preload: true },
  }));
  // P14.25: behind nginx (gzip on, gzip_proxied any) compression belongs at the edge, not on the API's event loop;
  // HTTP_COMPRESSION=edge (production compose) turns it off here. Without a proxy (dev) Node still compresses.
  if (process.env.HTTP_COMPRESSION !== 'edge') app.use(compression());
  app.use(cookieParser());
  // P14.13: Socket.IO across processes and nodes through Redis (skipped in unit/boot tests, which run without one).
  const ioAdapter = new ConfiguredIoAdapter(app, allowedOrigins);
  if (process.env.NODE_ENV !== 'test' || process.env.SOCKET_REDIS_ADAPTER === 'on') {
    await ioAdapter.connectToRedis(process.env.REDIS_URL || (process.env.REDIS_HOST ? `redis://${process.env.REDIS_PASSWORD ? `:${encodeURIComponent(process.env.REDIS_PASSWORD)}@` : ''}${process.env.REDIS_HOST}:${process.env.REDIS_PORT || 6379}` : undefined));
  }
  app.useWebSocketAdapter(ioAdapter);
  app.useGlobalFilters(new SentryExceptionFilter(app.getHttpAdapter()));

  // P14.23: the web reports web-vitals with navigator.sendBeacon as text/plain (no CORS preflight); only this path
  // reads a text body, small, and turns it into the JSON the DTO validates.
  app.use('/api/v1/rum/vitals', require('express').text({ type: 'text/plain', limit: '4kb' }), (req: any, _res: any, next: any) => {
    if (typeof req.body === 'string') {
      try { req.body = JSON.parse(req.body); } catch { req.body = {}; }
    }
    next();
  });
  app.use(require('express').json({
    limit: '25mb',
    verify: (req: any, res: any, buf: any) => {
      req.rawBody = buf.toString();
    }
  }));
  // LiveKit posts its webhooks as application/webhook+json: parsed here, with the raw bytes kept for the signature check
  app.use(require('express').json({
    type: 'application/webhook+json',
    limit: '1mb',
    verify: (req: any, res: any, buf: any) => {
      req.rawBody = buf.toString();
    }
  }));
  app.use(require('express').urlencoded({ limit: '25mb', extended: true }));
  // AC-1: OAuth discovery documents live at the host root (RFC 8414, RFC 9728).
  app.setGlobalPrefix('api', {
    exclude: [
      { path: '.well-known/oauth-authorization-server', method: RequestMethod.GET },
      { path: '.well-known/oauth-protected-resource', method: RequestMethod.GET },
      { path: '.well-known/oauth-protected-resource/api/v1/mcp', method: RequestMethod.GET },
    ],
  });
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });
  
  app.useGlobalPipes(new ValidationPipe({ 
    whitelist: true, 
    forbidNonWhitelisted: true, 
    transform: true 
  }));

  const swaggerEnabled = process.env.SWAGGER_ENABLED === 'true' || process.env.NODE_ENV !== 'production';
  if (swaggerEnabled) {
    const document = createNabdahOpenApiDocument(app);
    SwaggerModule.setup('api/docs', app, document, {
      jsonDocumentUrl: 'api/docs-json',
      yamlDocumentUrl: 'api/docs-yaml',
    });
  }

  app.enableShutdownHooks();

  const port = parseInt(process.env.PORT || '8002', 10);
  const workerId = (cluster as any).worker?.id ?? 'standalone';
  await app.listen(port, '0.0.0.0');
  logger.log(`Nabd NestJS Backend [worker ${workerId}, role ${processRole()}] listening on http://0.0.0.0:${port}`);
  if (swaggerEnabled) logger.log(`Swagger UI available at http://0.0.0.0:${port}/api/docs`);

  // Cache Warming (non-blocking) — fills Redis so first requests are cache hits
  if (process.env.NODE_ENV === 'production' && !(cluster as any).isPrimary) {
    setImmediate(async () => {
      try {
        const warmLogger = new Logger('CacheWarming');
        warmLogger.log('Starting cache warming...');
        // Dynamic imports to avoid circular deps at startup
        try {
          const { MedicinesService } = await import('./modules/medicines/medicines.service');
          const medSvc = app.get(MedicinesService, { strict: false });
          await Promise.allSettled([
            medSvc?.list?.('', 'all'),
            medSvc?.list?.('', 'pharma'),
          ]);
        } catch { /* medicines warming optional */ }
        try {
          const { LabsService } = await import('./modules/labs/labs.service');
          const labSvc = app.get(LabsService, { strict: false });
          await labSvc?.list?.({});
        } catch { /* labs warming optional */ }
        warmLogger.log('Cache warming complete');
      } catch (e) {
        new Logger('CacheWarming').warn(`Cache warming failed (non-critical): ${String((e as Error)?.message || e)}`);
      }
    });
  }
}
