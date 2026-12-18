// class-transformer @Type decorators (e.g. articles.dto) call Reflect.getMetadata at
// class-definition time; production loads reflect-metadata in main.ts, tests must too —
// otherwise suites importing a DTO fail unless an earlier suite in the chunk loaded it.
require('reflect-metadata');
// Unit tests never call the breached-password range API (16.2); the lookup has its own tests with a mocked fetch.
process.env.PASSWORD_BREACH_LOOKUP = 'off';
// SEC-2: production hash paths fail closed without JWT_SECRET; unit tests run
// with this clearly test-only value (never a real environment's secret).
process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-only-jwt-secret';
// mongodb-memory-server's default launchTimeout is 10 s, and most suites call
// MongoMemoryServer.create() bare (84 call sites; 37 already pass 60–120 s
// explicitly). On a loaded shared CI runner mongod legitimately takes longer
// than 10 s to accept connections inside a 22-suite chunk process, and the
// suite then fails in beforeAll with "Instance failed to start within
// 10000ms" (observed locally in radiology-packaged, chunk 15) — a timing
// failure, not an assertion. Default every create() to the same 120 s the
// explicit call sites use; an explicit launchTimeout always wins.
try {
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const create = MongoMemoryServer.create.bind(MongoMemoryServer);
  MongoMemoryServer.create = (opts = {}) =>
    create({ ...opts, instance: { launchTimeout: 120_000, ...(opts.instance || {}) } });
} catch {
  // mongodb-memory-server is a devDependency; suites that need it fail loudly on their own import.
}
// mongodb driver >= 7.6 under jest: resolveRuntimeAdapters dynamic-imports
// 'os', which jest's module registry cannot do, so client metadata builds
// empty and mongod rejects the handshake ("Missing required sub-document
// 'driver' in the client metadata document", NODE-7832). Production Node
// resolves it fine; tests inject the os adapter explicitly on every
// mongoose connection. Remove when the driver fix lands.
try {
  const mongoose = require('mongoose');
  const os = require('os');
  const withAdapters = (opts) => ({ ...(opts || {}), runtimeAdapters: { os, ...((opts || {}).runtimeAdapters || {}) } });
  const origCreateConnection = mongoose.createConnection.bind(mongoose);
  // A uri-less createConnection() is a deliberately disconnected connection
  // (specs compile schemas on it); mongoose 9 openUri()s whenever it receives
  // any argument, so forwarding (undefined, opts) throws. Keep it disconnected.
  mongoose.createConnection = (uri, opts) =>
    uri == null ? origCreateConnection() : origCreateConnection(uri, withAdapters(opts));
  const origConnect = mongoose.connect.bind(mongoose);
  mongoose.connect = (uri, opts) => origConnect(uri, withAdapters(opts));
  // Same handshake failure hits specs/services using the raw driver client
  // (mongoose.mongo.MongoClient.connect / new MongoClient) instead of a
  // mongoose connection — catalog migration specs failed exactly this way
  // once the tsc OOM stopped masking Jest. Inject the os adapter there too.
  const OrigMongoClient = mongoose.mongo && mongoose.mongo.MongoClient;
  if (OrigMongoClient && !OrigMongoClient.__nabdAdapters) {
    class PatchedMongoClient extends OrigMongoClient {
      constructor(url, opts) {
        super(url, withAdapters(opts));
      }
      static connect(url, opts) {
        return OrigMongoClient.connect(url, withAdapters(opts));
      }
    }
    PatchedMongoClient.__nabdAdapters = true;
    Object.defineProperty(mongoose.mongo, 'MongoClient', {
      value: PatchedMongoClient,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
} catch {
  // mongoose is a runtime dependency; suites that need it fail loudly on import.
}
