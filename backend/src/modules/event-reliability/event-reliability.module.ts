/**
 * ╔════════════════════════════════════════════════════════════════╗
 * ║   EVENT RELIABILITY SYSTEM                                     ║
 * ║   Delivery confirmation + dead-letter + retry/replay endpoints ║
 * ╚════════════════════════════════════════════════════════════════╝
 */
import { Module, Controller, Get, Post, Param, Query, UseGuards, Injectable } from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Schema, Prop, SchemaFactory } from '@nestjs/mongoose';
import { Document, Model } from 'mongoose';
import { JwtAuthGuard, Roles } from '../../common/auth.guard';
import { UserRole } from '../../common/enums';
import { SystemEvent, SystemEventSchema } from '../events/system-event.schema';
import { OnEvent, EventEmitter2 } from '@nestjs/event-emitter';
import { Injectable as Inj } from '@nestjs/common';
import { ReconciliationService } from './reconciliation.service';
import { Cron } from '@nestjs/schedule';
import { setEventQueueGauges } from '../../common/event-queue-gauges';

import { Permission, RequirePermissions } from '../../common/permissions';
@Schema({ collection: 'event_dlq', timestamps: true })
export class EventDlq extends Document {
  @Prop({ required: true, index: true }) original_event_id: string;
  @Prop({ required: true, index: true }) type: string;
  @Prop() entity_type: string;
  @Prop({ index: true }) entity_id: string;
  @Prop({ type: Object }) payload: any;
  @Prop({ default: 0 }) attempts: number;
  @Prop() last_error: string;
  @Prop({ default: 'pending', enum: ['pending', 'retried', 'replayed', 'dead'], index: true }) status: string;
}
export const EventDlqSchema = SchemaFactory.createForClass(EventDlq);

@Schema({ collection: 'event_delivery_log', timestamps: true })
export class EventDelivery extends Document {
  @Prop({ required: true, index: true }) event_id: string;
  @Prop({ required: true }) type: string;
  @Prop({ index: true }) listener: string;
  @Prop({ default: 'delivered', enum: ['delivered', 'failed'] }) status: string;
  @Prop() error: string;
}
export const EventDeliverySchema = SchemaFactory.createForClass(EventDelivery);

@Inj()
export class EventReliabilityService {
  constructor(
    @InjectModel('SystemEvent') private events: Model<any>,
    @InjectModel('EventDlq') private dlq: Model<EventDlq>,
    @InjectModel('EventDelivery') private delivery: Model<EventDelivery>,
    private bus: EventEmitter2,
  ) {}

  /**
   * All service.* events are OBSERVED by the reliability logger.
   * F-EH-8: the row used to claim status 'delivered' merely because this
   * logger received the event — the log recorded the logger's own receipt,
   * not any real listener's. The status is now 'observed', which is all the
   * logger can honestly attest.
   */
  @OnEvent('service.*')
  async onAnyServiceEvent(payload: any, ...args: any[]) {
    try {
      await this.delivery.create({
        event_id: payload?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        type: payload?.type || 'service.unknown',
        listener: 'reliability_logger',
        status: 'observed',
      });
    } catch { /* swallow */ }
  }

  /** Send-to-dead-letter helper for downstream listeners that fail. */
  async pushToDlq(event: any, error: string) {
    return this.dlq.create({
      original_event_id: event?.id || '',
      type: event?.type || 'unknown',
      entity_type: event?.entity_type,
      entity_id: event?.entity_id,
      payload: event,
      attempts: 0,
      last_error: error,
      status: 'pending',
    });
  }

  /** Once a minute, in every API process: the dead-letter and stuck-outbox counts for the scrape (nabd_event_dlq_*, nabd_domain_outbox_stuck). A read problem keeps the last value and never throws. */
  @Cron('* * * * *', { timeZone: 'UTC' })
  async refreshGauges(): Promise<void> {
    const stuckSince = new Date(Date.now() - 30 * 60_000);
    const count = (read: () => Promise<number>) => read().catch(() => -1);
    const [dead, pending, stuck] = await Promise.all([
      count(() => this.dlq.countDocuments({ status: 'dead' })),
      count(() => this.dlq.countDocuments({ status: 'pending' })),
      count(() => this.events.db.collection('domain_outbox').countDocuments({ state: 'pending', created_at: { $lt: stuckSince } })),
    ]);
    setEventQueueGauges({ dead, pending, stuck });
  }

  /** Status overview. */
  async status() {
    const since24 = new Date(Date.now() - 86400000);
    const stuckSince = new Date(Date.now() - 30 * 60_000);
    const [delivered24, failed24, dlqPending, dlqDead, totalEvents, stuckOutbox] = await Promise.all([
      this.delivery.countDocuments({ status: 'delivered', createdAt: { $gte: since24 } }),
      this.delivery.countDocuments({ status: 'failed', createdAt: { $gte: since24 } }),
      this.dlq.countDocuments({ status: 'pending' }),
      this.dlq.countDocuments({ status: 'dead' }),
      this.events.estimatedDocumentCount(),
      // R70: stuck domain outbox (pending > 30min) — propagation failures outside the DLQ.
      this.events.db.collection('domain_outbox').countDocuments({ state: 'pending', created_at: { $lt: stuckSince } }).catch(() => -1),
    ]);
    const recentDlq = await this.dlq.find({ status: 'pending' }, { _id: 0, __v: 0 }).sort({ createdAt: -1 }).limit(20).lean();
    return {
      window: '24h',
      delivered: delivered24,
      failed: failed24,
      dlq_pending: dlqPending,
      dlq_dead: dlqDead,
      stuck_outbox: stuckOutbox,
      events_total: totalEvents,
      recent_dlq: recentDlq,
      generated_at: new Date(),
    };
  }

  /** Re-emit all pending DLQ events. */
  async retryFailed() {
    const pending = await this.dlq.find({ status: 'pending' }).limit(200);
    let retried = 0, deadlined = 0;
    for (const d of pending) {
      // F-EH-8: emitAsync resolves successfully even when NO listener is
      // registered for the type, so rows used to be marked 'retried' that
      // nothing consumed (e.g. refund.execution_failed has no consumer) and
      // the failure vanished from the pending list. A type with no listener
      // stays pending with last_error 'no_listener' instead.
      if (this.bus.listenerCount(d.type) === 0) {
        d.last_error = 'no_listener';
        await d.save();
        continue;
      }
      try {
        await this.bus.emitAsync(d.type, d.payload);
        d.attempts = (d.attempts || 0) + 1;
        d.status = 'retried';
        await d.save();
        retried++;
      } catch (e: any) {
        d.attempts = (d.attempts || 0) + 1;
        d.last_error = String(e?.message || e);
        if (d.attempts >= 5) { d.status = 'dead'; deadlined++; }
        await d.save();
      }
    }
    return { retried, deadlined, remaining_pending: await this.dlq.countDocuments({ status: 'pending' }) };
  }

  /** Replay a single event by its system-event id. */
  async replayOne(eventId: string) {
    const evt: any = await this.events.findOne({ id: eventId }, { _id: 0, __v: 0 }).lean();
    if (!evt) return { ok: false, error: 'event_not_found' };
    // F-EH-8: same no-listener honesty as retryFailed — a replay that nothing
    // consumed is not a successful replay.
    if (this.bus.listenerCount(evt.type) === 0) return { ok: false, error: 'no_listener' };
    try {
      await this.bus.emitAsync(evt.type, evt);
      return { ok: true, replayed: evt.type };
    } catch (e: any) { return { ok: false, error: String(e?.message || e) }; }
  }
}

@Controller('events')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
export class EventReliabilityController {
  constructor(private svc: EventReliabilityService, private recon: ReconciliationService) {}
  @RequirePermissions(Permission.SYSTEM_LOGS_VIEW)
  @Get('status') status() { return this.svc.status(); }
  @RequirePermissions(Permission.OPS_QUEUES_MANAGE)
  @Post('retry-failed') retry() { return this.svc.retryFailed(); }
  @RequirePermissions(Permission.OPS_QUEUES_MANAGE)
  @Post('replay/:eventId') replay(@Param('eventId') id: string) { return this.svc.replayOne(id); }
  // P13-R13: failed-propagation list + reconciliation reports.
  @RequirePermissions(Permission.SYSTEM_LOGS_VIEW)
  @Get('failed') failed(@Query('limit') limit?: string, @Query('status') status?: string): Promise<any> {
    return this.recon.failedList({ limit: limit === undefined ? undefined : Number(limit), status });
  }
  @RequirePermissions(Permission.OPS_QUEUES_MANAGE)
  @Post('reconciliation/run') runRecon(@Query('limit') limit?: string) {
    return this.recon.reconcile({ limit: limit === undefined ? undefined : Number(limit) });
  }
  @RequirePermissions(Permission.SYSTEM_LOGS_VIEW)
  @Get('reconciliation/latest') latestRecon() { return this.recon.latest(); }
}

@Module({
  imports: [MongooseModule.forFeature([
    { name: 'SystemEvent', schema: SystemEventSchema },
    { name: 'EventDlq', schema: EventDlqSchema },
    { name: 'EventDelivery', schema: EventDeliverySchema },
  ])],
  controllers: [EventReliabilityController],
  providers: [EventReliabilityService, ReconciliationService],
  exports: [EventReliabilityService, ReconciliationService],
})
export class EventReliabilityModule {}
