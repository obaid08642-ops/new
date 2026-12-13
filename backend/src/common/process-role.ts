import { DynamicModule, Provider } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

/**
 * P14.26: which work a backend process does.
 *  - `api`: serves HTTP and sockets only. No cron job, interval, queue consumer or index sync runs, so a cluster of
 *    API workers (main.ts) never runs the same job N times and a heavy job never slows a request.
 *  - `worker`: runs cron jobs, queue consumers and the search sync, once, in its own container (compose `worker`).
 *  - `all` (default, dev and tests): both, as before.
 * Producers (Queue.add, events) work in every role; only consumers move.
 *
 * SCHEDULER=off (deploy/SCALING.md step 3): a second `worker` added for queue
 * throughput must not become a second cron runner. With the scheduler off the
 * process still registers queue consumers and background sync, but
 * ScheduleModule is never imported, so every `@Cron`/`@Interval` is inert.
 * Exactly one worker in the fleet keeps the scheduler on (the default).
 * `@ScheduledOnce` leases remain the second line of defence, not the plan.
 */
export type ProcessRole = 'api' | 'worker' | 'all';

export function processRole(env: NodeJS.ProcessEnv = process.env): ProcessRole {
  const v = String(env.PROCESS_ROLE || '').trim().toLowerCase();
  return v === 'api' || v === 'worker' ? v : 'all';
}

/** True when this process runs cron jobs, queue consumers and background sync. */
export function runsBackgroundWork(env: NodeJS.ProcessEnv = process.env): boolean {
  return processRole(env) !== 'api';
}

const SCHEDULER_OFF = new Set(['off', 'false', '0', 'no']);
const SCHEDULER_ON = new Set(['on', 'true', '1', 'yes']);

/** Accepted SCHEDULER values (empty = on). Anything else is a typo that production refuses to boot with. */
export function schedulerValueValid(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.SCHEDULER || '').trim().toLowerCase();
  return v === '' || SCHEDULER_OFF.has(v) || SCHEDULER_ON.has(v);
}

/** True unless SCHEDULER is explicitly off/false/0/no. An unrecognised value keeps the scheduler ON here;
 *  production boot validation (env.validation) refuses it, so a typo can never silently double-run cron. */
export function schedulerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !SCHEDULER_OFF.has(String(env.SCHEDULER || '').trim().toLowerCase());
}

/** The scheduler, only where background work runs and SCHEDULER is not off: without it `@Cron`/`@Interval` are inert metadata. */
export function backgroundImports(env: NodeJS.ProcessEnv = process.env): DynamicModule[] {
  return runsBackgroundWork(env) && schedulerEnabled(env) ? [ScheduleModule.forRoot()] : [];
}

/** Queue consumers (`@Processor` classes), only where background work runs. */
export function backgroundProviders(providers: Provider[], env: NodeJS.ProcessEnv = process.env): Provider[] {
  return runsBackgroundWork(env) ? providers : [];
}
