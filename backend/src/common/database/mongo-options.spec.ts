import { clusterWorkerShare, mongoConnectionOptions } from './mongo-options';

const BASE_ENV = { MONGO_URL: 'mongodb://127.0.0.1:27017/?replicaSet=rs0' } as NodeJS.ProcessEnv;

describe('clusterWorkerShare', () => {
  it('is 1 outside cluster mode and for unusable values', () => {
    expect(clusterWorkerShare(BASE_ENV)).toBe(1);
    expect(clusterWorkerShare({ ...BASE_ENV, CLUSTER_EFFECTIVE_WORKERS: '0' })).toBe(1);
    expect(clusterWorkerShare({ ...BASE_ENV, CLUSTER_EFFECTIVE_WORKERS: '-2' })).toBe(1);
    expect(clusterWorkerShare({ ...BASE_ENV, CLUSTER_EFFECTIVE_WORKERS: 'many' })).toBe(1);
  });
  it('reads the effective worker count the cluster primary exported', () => {
    expect(clusterWorkerShare({ ...BASE_ENV, CLUSTER_EFFECTIVE_WORKERS: '4' })).toBe(4);
  });
});

describe('mongoConnectionOptions pool split', () => {
  it('keeps the configured pool whole for a single process', () => {
    const o = mongoConnectionOptions({ ...BASE_ENV, MONGO_MAX_POOL_SIZE: '55', MONGO_MIN_POOL_SIZE: '20' });
    expect(o.maxPoolSize).toBe(55);
    expect(o.minPoolSize).toBe(20);
  });
  it('keeps the driver defaults whole for a single process', () => {
    const o = mongoConnectionOptions(BASE_ENV);
    expect(o.maxPoolSize).toBe(200);
    expect(o.minPoolSize).toBe(20);
  });
  it('splits the configured pool across cluster workers so the service total is unchanged', () => {
    const o = mongoConnectionOptions({ ...BASE_ENV, MONGO_MAX_POOL_SIZE: '55', MONGO_MIN_POOL_SIZE: '20', CLUSTER_EFFECTIVE_WORKERS: '4' });
    expect(o.maxPoolSize).toBe(14); // ceil(55 / 4); 4 workers x 14 = 56 ~= the budgeted 55
    expect(o.minPoolSize).toBe(5);
    const even = mongoConnectionOptions({ ...BASE_ENV, MONGO_MAX_POOL_SIZE: '200', CLUSTER_EFFECTIVE_WORKERS: '4' });
    expect(even.maxPoolSize).toBe(50);
    expect(even.maxPoolSize * 4).toBe(200);
  });
  it('never lets the minimum exceed the maximum after the split', () => {
    const o = mongoConnectionOptions({ ...BASE_ENV, MONGO_MAX_POOL_SIZE: '10', MONGO_MIN_POOL_SIZE: '20', CLUSTER_EFFECTIVE_WORKERS: '4' });
    expect(o.maxPoolSize).toBe(3);
    expect(o.minPoolSize).toBeLessThanOrEqual(o.maxPoolSize);
  });
});
