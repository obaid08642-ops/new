import { HealthController } from './health.controller';

// Readiness semantics: 200 only when Mongo AND Redis are up; a degraded
// instance must answer 503 so orchestrators/load balancers stop routing to
// it (it previously returned HTTP 200 with status 'degraded'). The payload
// shape is unchanged. Liveness never depends on dependencies.
describe('HealthController readiness', () => {
  function makeController(mongoUp: boolean, redisUp: boolean) {
    const connection: any = { readyState: mongoUp ? 1 : 0 };
    const redis: any = {
      getClient: () => ({ ping: jest.fn().mockResolvedValue(redisUp ? 'PONG' : 'NOPE') }),
      get: jest.fn().mockResolvedValue('1'),
    };
    const res: any = { status: jest.fn() };
    return { controller: new HealthController(connection, redis), res };
  }

  it('all dependencies up → no error status, body status ok', async () => {
    const { controller, res } = makeController(true, true);
    const body: any = await controller.health(res);
    expect(res.status).not.toHaveBeenCalled();
    expect(body.status).toBe('ok');
    expect(body.details).toEqual({ mongodb: 'up', redis: 'up', background_worker: expect.any(String) });
  });

  it('Mongo down → 503 with the same payload shape', async () => {
    const { controller, res } = makeController(false, true);
    const body: any = await controller.health(res);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(body.status).toBe('degraded');
    expect(body.details.mongodb).toBe('down');
    expect(body.details.redis).toBe('up');
    expect(typeof body.uptime).toBe('number');
    expect(typeof body.time).toBe('string');
  });

  it('Redis down → 503 degraded', async () => {
    const { controller, res } = makeController(true, false);
    const body: any = await controller.health(res);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(body.status).toBe('degraded');
    expect(body.details.redis).toBe('down');
  });

  it('liveness stays dependency-free', () => {
    const { controller } = makeController(false, false);
    expect(controller.liveness()).toEqual({ status: 'up' });
  });
});
