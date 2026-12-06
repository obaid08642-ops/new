import { mongoDirectConnection } from './mongo-uri';
import { processRole } from '../process-role';

/** The driver appName: mongod lists it per connection (currentOp, the log, the 99n report), so a connection count can be traced to the process that opened it. A label, never a secret. */
export function mongoAppName(env: NodeJS.ProcessEnv = process.env): string {
  return `nabd-${processRole(env)}`;
}

/** The options of the one application connection (used by AppModule, and by the reconnect test so the test exercises the real options). */
export function mongoConnectionOptions(env: NodeJS.ProcessEnv = process.env) {
  return {
    uri: env.MONGO_URL || 'mongodb://localhost:27017',
    dbName: env.DB_NAME || 'nabd_nestjs',
    directConnection: mongoDirectConnection(env.MONGO_URL),
    // ── High-concurrency connection pool (default Mongoose pool = 5, insufficient) ──
    maxPoolSize: parseInt(env.MONGO_MAX_POOL_SIZE || '200', 10),
    minPoolSize: parseInt(env.MONGO_MIN_POOL_SIZE || '20', 10),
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
