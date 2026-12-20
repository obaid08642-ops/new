import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from './common/auth.guard';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { RedisService } from './modules/redis/redis.service';
import { processRole } from './common/process-role';
import { WORKER_HEARTBEAT_KEY } from './common/worker-heartbeat.service';

@SkipThrottle()
@Controller()
export class HealthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly redis: RedisService,
  ) {}

  @Public()
  @Get()
  root() {
    return {
      app: 'Nabd Healthcare OS (NestJS)',
      status: 'ok',
      time: new Date().toISOString(),
      version: '1.0.0',
    };
  }

  @Public()
  @Get('health/liveness')
  liveness() {
    return { status: 'up' };
  }

  @Public()
  @Get('health/readiness')
  async health(@Res({ passthrough: true }) res: any) {
    let mongoOk = false;
    let redisOk = false;

    try {
      mongoOk = this.connection.readyState === 1;
    } catch {}

    try {
      const pong = await this.redis.getClient().ping();
      redisOk = pong === 'PONG';
    } catch {}

    const status = mongoOk && redisOk ? 'ok' : 'degraded';
    // Readiness must be able to FAIL a probe: a degraded instance (Mongo or
    // Redis down) answers 503 so load balancers stop routing to it. The body
    // shape is unchanged — only the status code now tells the truth.
    if (status === 'degraded') res.status(HttpStatus.SERVICE_UNAVAILABLE);
    // P14.26: whether a worker process runs the cron jobs and queue consumers (reported, not part of `status`, so a
    // missing worker never takes the API out of rotation)
    const backgroundWorker = processRole() === 'api'
      ? ((await this.redis.get(WORKER_HEARTBEAT_KEY).catch(() => null)) ? 'up' : 'down')
      : 'in-process';

    return {
      status,
      time: new Date().toISOString(),
      // Process uptime in seconds — consumed by the admin dashboard health widget.
      uptime: Math.round(process.uptime()),
      details: {
        mongodb: mongoOk ? 'up' : 'down',
        redis: redisOk ? 'up' : 'down',
        background_worker: backgroundWorker,
      },
    };
  }
}
