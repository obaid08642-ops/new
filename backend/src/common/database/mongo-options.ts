import { mongoDirectConnection } from './mongo-uri';
import { processRole } from '../process-role';

/** The driver appName: mongod lists it per connection (currentOp, the log, the 99n report), so a connection count can be traced to the process that opened it. A label, never a secret. */
export function mongoAppName(env: NodeJS.ProcessEnv = process.env): string {
  return `nabd-${processRole(env)}`;
}

/**
 * How many processes of this service share the configured pool. In cluster mode the primary sets
 * CLUSTER_EFFECTIVE_WORKERS before forking and the workers inherit it (main.ts); every other process —
 * single-process API, the worker role, scripts, tests — sees 1 and keeps the configured pool whole.
 * The configured MONGO_MAX_POOL_SIZE is the SERVICE's total (that is what deploy/ and the R7 budget in
 * tools/ops/mongo_pool_budget.py account for), so each cluster worker takes its share of it: without the
 * division, CLUSTER_WORKERS=4 would silently ask mongod for 4x the budgeted connections and mongod would
 * start refusing new ones at the busiest moment (maxIncomingConnections, deploy/mongo/mongod.conf).
 */
export function clusterWorkerShare(env: NodeJS.ProcessEnv = process.env): number {
  const n = parseInt(env.CLUSTER_EFFECTIVE_WORKERS || '1', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

/** The options of the one application connection (used by AppModule, and by the reconnect test so the test exercises the real options). */
export function mongoConnectionOptions(env: NodeJS.ProcessEnv = process.env) {
  const share = clusterWorkerShare(env);
  const maxPoolSize = Math.max(1, Math.ceil(parseInt(env.MONGO_MAX_POOL_SIZE || '200', 10) / share));
  const minPoolSize = Math.min(maxPoolSize, Math.max(1, Math.ceil(parseInt(env.MONGO_MIN_POOL_SIZE || '20', 10) / share)));
  return {
    uri: env.MONGO_URL || 'mongodb://localhost:27017',
    dbName: env.DB_NAME || 'nabd_nestjs',
    directConnection: mongoDirectConnection(env.MONGO_URL),
    // ── High-concurrency connection pool (default Mongoose pool = 5, insufficient), split across cluster workers ──
    maxPoolSize,
    minPoolSize,
    maxIdleTimeMS: 60_000,
    serverSelectionTimeoutMS: 5_000,
    socketTimeoutMS: 45_000,
    heartbeatFrequencyMS: 10_000,
    appName: mongoAppName(env),
    connectTimeoutMS: 10_000,
    // D-7 (FP-A-27): autoIndex pinned explicitly. `true` is the Mongoose 8 default this connection has
    // always run with (the option was previously absent, so the library default applied — verified
    // against mongoose 8.24.7, whose connection docs default autoIndex to true with no NODE_ENV flip),
    // so this pin changes no behaviour today; it removes the ambiguity the audit flagged, where prod
    // deployments commonly disable autoIndex out-of-band and schema indexes silently stop materialising.
    // Flipping this to false is a behaviour change, not a tidy-up: it is only safe once the index
    // manifest (tools/ci/index-manifest.mjs) proves every collection's indexes are ensured at runtime.
    autoIndex: true,
  };
}
