/**
 * Admin Notification Center — full marketing/operations notification engine.
 *
 * Capabilities:
 *  - Immediate broadcasts: all users / role segments / single user
 *  - Campaigns: create, schedule, send-now, cancel
 *  - Deep links: every payload carries { screen, params } the apps route to
 *  - Automatic event-based notifications: already covered by
 *    NotificationsService + PushService @OnEvent hooks (booking/order/lab/...)
 *  - Reminders: appointment reminders (24h before) via cron
 *  - Retargeting: users with stale carts / unpaid orders (48h cooldown)
 *  - Analytics: delivery rate, open rate, CTR per campaign + overall
 *    (PushLog = delivery, PushEngagement = received/opened/clicked)
 */
import {
  Module, Injectable, Controller, Post, Get, Delete, Body, Param, Query,
  UseGuards, Logger, NotFoundException, BadRequestException,
} from '@nestjs/common';
import { BroadcastDto, CreateCampaignDto } from './admin-notification-center.dto';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { Cron, CronExpression, Interval } from '@nestjs/schedule';
import { CurrentUser, JwtAuthGuard, Roles } from '../../../common/auth.guard';
import { UserRole } from '../../../common/enums';
import { PushModule, PushService } from '../../push/push.module';
import { compileSegment } from '../enterprise/segments.engine';

import { Permission, RequirePermissions } from '../../../common/permissions';
import { ScheduledOnce } from '../../../common/scheduled-once';
// ── Schema ────────────────────────────────────────────────────────────

@Schema({ timestamps: true })
export class Campaign {
  @Prop({ required: true, index: true }) id: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) title: string;
  @Prop({ required: true }) body: string;
  /** all | patients | providers | role:<role> | user:<userId> */
  @Prop({ required: true }) segment: string;
  @Prop({ type: Object }) deep_link?: { route: string; params?: Record<string, any> };
  @Prop() scheduled_at?: Date;
  @Prop({ default: 'draft', enum: ['draft', 'scheduled', 'sending', 'sent', 'failed', 'cancelled'], index: true }) status: string;
  @Prop({ type: Object, default: {} }) stats: {
    targeted?: number; sent?: number; failed?: number;
  };
  @Prop() sent_at?: Date;
  @Prop() created_by?: string;
  @Prop() last_error?: string;
}
export type CampaignDocument = Campaign & Document;
export const CampaignSchema = SchemaFactory.createForClass(Campaign);

// ── Service ───────────────────────────────────────────────────────────

@Injectable()
export class AdminNotificationCenterService {
  private readonly logger = new Logger('AdminNotificationCenter');

  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly push: PushService,
  ) {}

  private get campaigns() { return this.conn.collection('campaigns'); }
  private get users() { return this.conn.collection('users'); }
  private get engagements() { return this.conn.collection('pushengagements'); }
  private get pushLogs() { return this.conn.collection('pushlogs'); }

  private validateCampaignInput(body: any) {
    const title = String(body?.title || '').trim();
    const message = String(body?.body || '').trim();
    const segment = String(body?.segment || '').trim();
    if (!title || !message || !segment) throw new BadRequestException('title, body, segment are required');
    if (title.length > 140 || message.length > 2000) throw new BadRequestException('notification content exceeds permitted length');
    const allowedSegments = new Set(['all', 'patients', 'providers', 'role:pharmacy', 'role:doctor', 'role:lab', 'role:radiology', 'role:nurse', 'role:hospital', 'role:driver']);
    if (!allowedSegments.has(segment) && !/^user:[A-Za-z0-9_-]{1,128}$/.test(segment) && !/^segment:[A-Za-z0-9_-]{1,128}$/.test(segment)) {
      throw new BadRequestException('unsupported notification segment');
    }
    if (!segment.startsWith('user:') && body?.audience_confirmed !== true) {
      throw new BadRequestException('audience confirmation required');
    }
    const route = body?.deep_link?.route;
    if (route && (typeof route !== 'string' || !route.startsWith('/') || route.includes('//') || route.includes('..') || route.length > 160)) {
      throw new BadRequestException('unsafe deep link route');
    }
    if (body?.scheduled_at) {
      const scheduled = new Date(body.scheduled_at);
      if (Number.isNaN(scheduled.getTime()) || scheduled.getTime() <= Date.now() || scheduled.getTime() > Date.now() + 31 * 24 * 3600 * 1000) {
        throw new BadRequestException('scheduled time must be within the next 31 days');
      }
    }
    const variants = Array.isArray(body?.variants) ? body.variants.map((item: any, index: number) => ({
      id: String(item?.id || String.fromCharCode(65 + index)).slice(0, 20),
      title: String(item?.title || '').trim(),
      body: String(item?.body || '').trim(),
    })).filter((item: any) => item.title && item.body) : [];
    if (variants.length > 2) throw new BadRequestException('campaign_supports_at_most_two_variants');
    if (variants.some((item: any) => item.title.length > 140 || item.body.length > 2000)) throw new BadRequestException('notification content exceeds permitted length');
    return { title, message, segment, variants };
  }

  // ── Segment resolution ────────────────────────────────────────────

  /**
   * The users of a segment as a Mongo filter (P14.4: the fan-out pages through it, so there is no cap; the old list
   * stopped at 100,000 users without saying so).
   */
  async segmentFilter(segment: string): Promise<any> {
    if (!segment || segment === 'all') return {};
    if (segment === 'patients') return this.roleFilter('patient');
    if (segment === 'providers') {
      return { role: { $in: Object.values(AdminNotificationCenterService.ROLE_ALIASES).flat().concat('provider') } };
    }
    if (segment.startsWith('role:')) return this.roleFilter(segment.slice(5));
    if (segment.startsWith('segment:')) {
      const id = segment.slice('segment:'.length);
      const saved: any = await this.conn.collection('segments').findOne({ id });
      if (!saved) throw new NotFoundException('saved_segment_not_found');
      return compileSegment(saved.definition);
    }
    if (segment.startsWith('user:')) {
      const id = segment.slice(5);
      const user = await this.users.findOne({ id }, { projection: { id: 1, _id: 0 } });
      if (!user?.id) throw new NotFoundException('target user not found');
      return { id: user.id };
    }
    throw new BadRequestException(`Unknown segment: ${segment}`);
  }

  /** Segment role → stored user roles (onboarding stores nurses as home_care/nursing, labs as lab/laboratory). */
  static readonly ROLE_ALIASES: Record<string, string[]> = {
    pharmacy: ['pharmacy'], doctor: ['doctor'], lab: ['lab', 'laboratory'], radiology: ['radiology'],
    nurse: ['nurse', 'home_care', 'nursing'], hospital: ['hospital'], driver: ['driver'],
  };

  private roleFilter(role: string): any {
    return { role: { $in: AdminNotificationCenterService.ROLE_ALIASES[role] || [role] } };
  }

  async segmentCounts() {
    const roles = await this.users.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]).toArray();
    const by_role: Record<string, number> = {};
    let total = 0;
    for (const r of roles) { by_role[r._id || 'unknown'] = r.count; total += r.count; }
    return {
      all: total,
      patients: by_role['patient'] || 0,
      providers: ['provider', 'doctor', 'pharmacy', 'lab', 'radiology', 'nurse', 'driver'].reduce((s, r) => s + (by_role[r] || 0), 0),
      by_role,
    };
  }

  // ── Campaigns ───────────────────────────────────────────────────────

  async createCampaign(adminId: string, body: any) {
    const { title, message, segment, variants } = this.validateCampaignInput(body);
    const id = `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const scheduled = body.scheduled_at ? new Date(body.scheduled_at) : null;
    const doc = {
      id,
      name: String(body.name || title).slice(0, 140),
      title,
      body: message,
      segment,
      deep_link: body.deep_link || null,
      variants,
      scheduled_at: scheduled || undefined,
      status: scheduled && scheduled.getTime() > Date.now() ? 'scheduled' : 'draft',
      stats: {},
      created_by: adminId,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await this.campaigns.insertOne(doc);
    return { ok: true, campaign: doc };
  }

  async listCampaigns(page = 1, limit = 20): Promise<any> {
    const skip = (Math.max(page, 1) - 1) * Math.min(limit, 100);
    const [items, total] = await Promise.all([
      this.campaigns.find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).skip(skip).limit(Math.min(limit, 100)).toArray(),
      this.campaigns.countDocuments({}),
    ]);
    return { data: items, total, page, total_pages: Math.ceil(total / Math.min(limit, 100)) };
  }

  async getCampaign(id: string) {
    const c = await this.campaigns.findOne({ id }, { projection: { _id: 0 } });
    if (!c) throw new NotFoundException('Campaign not found');
    const engagement = await this.campaignEngagementStats(id);
    return { ...c, engagement };
  }

  private async campaignEngagementStats(campaignId: string) {
    const rows = await this.engagements.aggregate([
      { $match: { campaign_id: campaignId } },
      { $group: { _id: '$event', count: { $sum: 1 } } },
    ]).toArray();
    const by: Record<string, number> = {};
    for (const r of rows) by[r._id] = r.count;
    return { received: by['received'] || 0, opened: by['opened'] || 0, clicked: by['clicked'] || 0 };
  }

  /**
   * Start a campaign now (admin "send", a broadcast, or the scheduler). P14.4: the request only claims the campaign
   * (draft/scheduled -> sending, once) and counts its audience; the worker queues the pushes (runFanouts), so a large
   * audience never holds an HTTP request open and a crash resumes where it stopped.
   */
  async sendCampaign(id: string) {
    const c: any = await this.campaigns.findOne({ id });
    if (!c) throw new NotFoundException('Campaign not found');
    if (c.status === 'sent' || c.status === 'sending') return { ok: false, reason: `already_${c.status}` };
    const filter = await this.segmentFilter(c.segment);
    // $and, not a spread: a `user:<id>` audience is { id }, and `{ ...filter, id: {...} }` replaced it with the paging condition,
    // so a message meant for one person was counted for, and sent to, every user
    const targeted = await this.users.countDocuments({ $and: [filter, { id: { $exists: true } }] });
    if (targeted === 0) {
      await this.campaigns.updateOne({ id }, { $set: { status: 'failed', last_error: 'campaign audience is empty', updatedAt: new Date() } });
      throw new BadRequestException('campaign audience is empty');
    }
    const claimed = await this.campaigns.updateOne(
      { id, status: { $in: ['draft', 'scheduled'] } },
      { $set: { status: 'sending', stats: { targeted, sent: 0, failed: 0, variants: {} }, fanout: { cursor: null, lease_until: new Date(0) }, updatedAt: new Date() } },
    );
    if (claimed.modifiedCount === 0) return { ok: false, reason: 'already_started' };
    this.logger.log(`Campaign ${id} started for ${targeted} users (segment=${c.segment})`);
    return { ok: true, status: 'sending', targeted };
  }

  static readonly FANOUT_PAGE = 1000;
  static readonly FANOUT_LEASE_MS = 60_000;
  static readonly FANOUT_MAX_ERRORS = 5;
  private fanoutRunning = false;

  /**
   * P14.4: the worker queues the pushes of every campaign in `sending`, a page of users at a time (ordered by id, one
   * addBulk per page). After each page it saves the cursor and the counts and renews its lease, so a worker that dies
   * mid-campaign is replaced by the next one after the lease (60 s) and continues from the last saved page: at most the
   * one page in flight is queued again (same job ids, so the queue skips those it still holds).
   */
  @Interval(10_000)
  @ScheduledOnce({ holdMs: 4000 })
  async runFanouts(): Promise<void> {
    if (this.fanoutRunning) return;
    this.fanoutRunning = true;
    try {
      for (let n = 0; n < 10; n++) {
        const now = new Date();
        const c: any = await this.campaigns.findOneAndUpdate(
          { status: 'sending', 'fanout.lease_until': { $lt: now } },
          { $set: { 'fanout.lease_until': new Date(now.getTime() + AdminNotificationCenterService.FANOUT_LEASE_MS) } },
          { returnDocument: 'after' },
        ).then((r: any) => (r && 'value' in r ? r.value : r));
        if (!c) return;
        await this.fanout(c).catch(async (e: any) => {
          // a queue or database error: the saved cursor stays, the next tick after the lease continues from it;
          // only an error that keeps coming back fails the campaign
          const errors = Number(c.fanout?.errors || 0) + 1;
          this.logger.error(`Campaign ${c.id} fan-out error ${errors}/${AdminNotificationCenterService.FANOUT_MAX_ERRORS}: ${e.message}`);
          await this.campaigns.updateOne({ id: c.id }, {
            $set: errors >= AdminNotificationCenterService.FANOUT_MAX_ERRORS
              ? { status: 'failed', last_error: e.message, 'fanout.errors': errors, updatedAt: new Date() }
              : { last_error: e.message, 'fanout.errors': errors, updatedAt: new Date() },
          });
        });
      }
    } finally {
      this.fanoutRunning = false;
    }
  }

  private async fanout(c: any): Promise<void> {
    const filter = await this.segmentFilter(c.segment);
    const data: any = { type: 'campaign', campaign_id: c.id };
    if (c.deep_link?.route) {
      data.screen = c.deep_link.route;
      if (c.deep_link.params) data.params = c.deep_link.params;
    }
    const variants = Array.isArray(c.variants) && c.variants.length ? c.variants : [{ id: 'A', title: c.title, body: c.body }];
    let cursor: string | null = c.fanout?.cursor ?? null;
    for (;;) {
      const page = await this.users.find(
        { $and: [filter, { id: cursor === null ? { $exists: true } : { $gt: cursor } }] },
        { projection: { id: 1, _id: 0 } },
      ).sort({ id: 1 }).limit(AdminNotificationCenterService.FANOUT_PAGE).toArray();
      const ids = page.map((u: any) => String(u.id)).filter(Boolean);
      const perVariant: Record<string, number> = {};
      await this.push.queueNotifications(ids.map((uid) => {
        const hash = [...uid].reduce((sum, char) => sum + char.charCodeAt(0), 0);
        const variant = variants[hash % variants.length];
        perVariant[variant.id] = (perVariant[variant.id] || 0) + 1;
        return { userId: uid, title: variant.title, body: variant.body, data: { ...data, ab_variant: variant.id }, jobId: `campaign-${c.id}-${uid}` };
      }), 'normal');
      if (ids.length) cursor = ids[ids.length - 1];
      const inc: Record<string, number> = { 'stats.sent': ids.length };
      for (const [v, k] of Object.entries(perVariant)) inc[`stats.variants.${v}`] = k;
      const done = page.length < AdminNotificationCenterService.FANOUT_PAGE;
      await this.campaigns.updateOne({ id: c.id }, {
        $inc: inc,
        $set: {
          'fanout.cursor': cursor,
          'fanout.errors': 0,
          'fanout.lease_until': new Date(Date.now() + AdminNotificationCenterService.FANOUT_LEASE_MS),
          updatedAt: new Date(),
          ...(done ? { status: 'sent', sent_at: new Date() } : {}),
        },
      });
      if (done) {
        this.logger.log(`Campaign ${c.id} queued for its audience (segment=${c.segment})`);
        return;
      }
    }
  }

  async cancelCampaign(id: string) {
    const r = await this.campaigns.updateOne(
      { id, status: { $in: ['draft', 'scheduled'] } },
      { $set: { status: 'cancelled', updatedAt: new Date() } },
    );
    if (r.matchedCount === 0) throw new BadRequestException('Only draft/scheduled campaigns can be cancelled');
    return { ok: true };
  }

  /** Immediate broadcast (no campaign record needed, but we log one for stats). */
  async broadcast(adminId: string, body: any) {
    const created = await this.createCampaign(adminId, { ...body, name: body.name || `broadcast_${Date.now()}` });
    const id = created.campaign.id;
    return this.sendCampaign(id);
  }

  // ── Scheduler: due scheduled campaigns every minute ─────────────────

  @Cron(CronExpression.EVERY_MINUTE, { timeZone: 'UTC' })
  @ScheduledOnce()
  async runScheduledCampaigns() {
    const due = await this.campaigns.find({
      status: 'scheduled',
      scheduled_at: { $lte: new Date() },
    }).limit(10).toArray();
    for (const c of due) {
      await this.sendCampaign(c.id).catch((e) => this.logger.error(`Scheduled campaign ${c.id} failed: ${e.message}`));
    }
  }

  // ── Reminders: appointments 24h ahead ───────────────────────────────

  @Cron(CronExpression.EVERY_HOUR, { timeZone: 'UTC' })
  @ScheduledOnce()
  async appointmentReminders() {
    const now = Date.now();
    const in24h = new Date(now + 24 * 3600 * 1000);
    const in23h = new Date(now + 23 * 3600 * 1000);
    // EPIC4/S20 fix: the appointments schema uses `slot_start` (not
    // `scheduled_time`) and states PENDING/CONFIRMED (no 'SCHEDULED') — the
    // old query matched nothing, so reminders never fired.
    const appts = await this.conn.collection('appointments').find({
      slot_start: { $gte: in23h, $lt: in24h },
      status: { $in: ['PENDING', 'CONFIRMED'] },
      reminder_24h_sent: { $ne: true },
    }).limit(500).toArray();
    // A-28 (D-8): the doctor names for the whole batch are read in ONE query and
    // the sent flags written by bulkWrite — this loop used to run a findOne and
    // an updateOne per appointment (up to 1,000 round trips an hour). The join
    // prefers the appointment's own doctor_id, then its doctor_user_id, as the
    // per-row $or did; the flags flush every 100 so a failed run re-sends at
    // most one chunk, as the per-row writes bounded it before.
    const doctorIds = [...new Set(appts.map((a: any) => a.doctor_id).filter(Boolean))];
    const doctorUserIds = [...new Set(appts.map((a: any) => a.doctor_user_id).filter(Boolean))];
    const profiles = doctorIds.length || doctorUserIds.length
      ? await this.conn.collection('provider_profiles').find(
          { $or: [...(doctorIds.length ? [{ id: { $in: doctorIds } }] : []), ...(doctorUserIds.length ? [{ user_id: { $in: doctorUserIds } }] : [])] } as any,
          { projection: { id: 1, user_id: 1, name: 1, name_ar: 1 } },
        ).toArray()
      : [];
    const profileById = new Map(profiles.map((p: any) => [p.id, p]));
    const profileByUserId = new Map(profiles.filter((p: any) => p.user_id).map((p: any) => [p.user_id, p]));
    let markOps: any[] = [];
    const flushMarks = async () => {
      if (!markOps.length) return;
      const ops = markOps;
      markOps = [];
      await this.conn.collection('appointments').bulkWrite(ops, { ordered: false });
    };
    for (const a of appts) {
      const pid = (a as any).patient_id || (a as any).patient_account_id;
      if (!pid) continue;
      // Resolve the real doctor name (appointments store doctor_id, not a name)
      let doctorName = '';
      if ((a as any).doctor_id) {
        const prov: any = profileById.get((a as any).doctor_id)
          || ((a as any).doctor_user_id ? profileByUserId.get((a as any).doctor_user_id) : undefined);
        doctorName = prov?.name_ar || prov?.name || '';
      }
      await this.push.queueTemplated(
        pid,
        'push.appointment.reminder.title',
        'push.appointment.reminder.body',
        { type: 'reminder', screen: '/consultations/appointments', appointment_id: (a as any).id },
        { doctor: doctorName || '' },
        'normal',
      );
      markOps.push({ updateOne: { filter: { _id: a._id }, update: { $set: { reminder_24h_sent: true } } } });
      if (markOps.length >= 100) await flushMarks();
    }
    await flushMarks();
    if (appts.length) this.logger.log(`Sent ${appts.length} appointment reminders`);
  }

  // ── Retargeting: stale carts / unpaid orders (48h cooldown) ─────────

  @Cron(CronExpression.EVERY_6_HOURS, { timeZone: 'UTC' })
  @ScheduledOnce()
  async retargetIncompleteOrders() {
    const cooldown = new Date(Date.now() - 48 * 3600 * 1000);
    const staleSince = new Date(Date.now() - 24 * 3600 * 1000);

    // 1) Carts untouched for 24h+
    const carts = await this.conn.collection('carts').find({
      updatedAt: { $lt: staleSince },
      $or: [{ retargeted_at: null }, { retargeted_at: { $lt: cooldown } }],
    }).limit(300).toArray();
    let sent = 0;
    for (const cart of carts) {
      const uid = (cart as any).user_id || (cart as any).patient_id;
      if (!uid) continue;
      await this.push.queueTemplated(
        uid,
        'push.cart.reminder.title',
        'push.cart.reminder.body',
        { type: 'retarget', screen: '/pharmacy/cart', campaign_id: 'auto_retarget_cart' },
        undefined,
        'normal',
      );
      await this.conn.collection('carts').updateOne({ _id: cart._id }, { $set: { retargeted_at: new Date() } });
      sent++;
    }

    // 2) Orders created but never paid (24h+ old)
    const unpaid = await this.conn.collection('orders').find({
      status: { $in: ['PENDING_PAYMENT', 'CREATED', 'PENDING'] },
      createdAt: { $lt: staleSince },
      $or: [{ retargeted_at: null }, { retargeted_at: { $lt: cooldown } }],
    }).limit(300).toArray();
    for (const o of unpaid) {
      const uid = (o as any).patient_id || (o as any).user_id;
      if (!uid) continue;
      await this.push.queueTemplated(
        uid,
        'push.order.reminder.title',
        'push.order.reminder.body',
        { type: 'retarget', screen: '/pharmacy/order-tracking', params: { orderId: (o as any).id }, campaign_id: 'auto_retarget_order' },
        undefined,
        'normal',
      );
      await this.conn.collection('orders').updateOne({ _id: o._id }, { $set: { retargeted_at: new Date() } });
      sent++;
    }
    if (sent) this.logger.log(`Retargeting: ${sent} reminders queued`);
  }

  // ── Analytics ───────────────────────────────────────────────────────

  async overviewStats() {
    // Delivery from push logs (last 30 days)
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const delivery = await this.pushLogs.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: null, sent: { $sum: '$sent_count' }, failed: { $sum: '$failed_count' }, notifications: { $sum: 1 } } },
    ]).toArray();
    const d = delivery[0] || { sent: 0, failed: 0, notifications: 0 };

    const engagement = await this.engagements.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$event', count: { $sum: 1 } } },
    ]).toArray();
    const ev: Record<string, number> = {};
    for (const r of engagement) ev[r._id] = r.count;

    const delivered = d.sent || 0;
    const opened = ev['opened'] || 0;
    const clicked = ev['clicked'] || 0;
    return {
      window_days: 30,
      notifications_created: d.notifications,
      delivered,
      failed: d.failed || 0,
      delivery_rate: delivered + d.failed > 0 ? +(delivered / (delivered + d.failed) * 100).toFixed(1) : null,
      opened,
      clicked,
      open_rate: delivered > 0 ? +(opened / delivered * 100).toFixed(1) : null,
      ctr: opened > 0 ? +(clicked / opened * 100).toFixed(1) : null,
    };
  }
}

// ── Controller ────────────────────────────────────────────────────────

@Controller('admin/notification-center')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
export class AdminNotificationCenterController {
  constructor(private readonly svc: AdminNotificationCenterService) {}

  /** Available segments + audience sizes */
  @RequirePermissions(Permission.NOTIFICATIONS_SEND)
  @Get('segments')
  segments() { return this.svc.segmentCounts(); }

  /** Overall analytics: delivery/open/CTR (30 days) */
  @RequirePermissions(Permission.NOTIFICATIONS_SEND)
  @Get('stats/overview')
  statsOverview() { return this.svc.overviewStats(); }

  /** Immediate broadcast to a segment */
  @RequirePermissions(Permission.NOTIFICATIONS_SEND)
  @Post('broadcasts')
  broadcast(@CurrentUser() admin: any, @Body() body: BroadcastDto) { return this.svc.broadcast(String(admin?.id), body); }

  /** Create campaign (draft or scheduled when scheduled_at provided) */
  @RequirePermissions(Permission.NOTIFICATIONS_SEND)
  @Post('campaigns')
  createCampaign(@CurrentUser() admin: any, @Body() body: CreateCampaignDto) { return this.svc.createCampaign(String(admin?.id), body); }

  /** List campaigns (paginated) */
  @RequirePermissions(Permission.NOTIFICATIONS_SEND)
  @Get('campaigns')
  listCampaigns(@Query('page') page?: string, @Query('limit') limit?: string) {
    return this.svc.listCampaigns(parseInt(page || '1'), parseInt(limit || '20'));
  }

  /** Campaign detail + engagement stats */
  @RequirePermissions(Permission.NOTIFICATIONS_SEND)
  @Get('campaigns/:id')
  getCampaign(@Param('id') id: string) { return this.svc.getCampaign(id); }

  /** Send a draft/scheduled campaign immediately */
  @RequirePermissions(Permission.NOTIFICATIONS_SEND)
  @Post('campaigns/:id/send')
  sendCampaign(@Param('id') id: string) { return this.svc.sendCampaign(id); }

  /** Cancel a draft/scheduled campaign */
  @RequirePermissions(Permission.NOTIFICATIONS_SEND)
  @Delete('campaigns/:id')
  cancelCampaign(@Param('id') id: string) { return this.svc.cancelCampaign(id); }

  /** Manual retargeting run (also runs automatically every 6h) */
  @RequirePermissions(Permission.NOTIFICATIONS_SEND)
  @Post('retarget/run')
  retarget() { return this.svc.retargetIncompleteOrders(); }
}

// ── Module ────────────────────────────────────────────────────────────
