import { delayCreditText } from '../loyalty/guaranteed-appointment';
import { pushChannel, NEW_ORDER_SOUND } from '../../common/push-channel';
import { BadGatewayException, BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { I18nService } from '../i18n/i18n.service';
import { Model } from 'mongoose';
import { NotFoundException } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Notification, NotificationDocument } from '../../schemas/notification.schema';
import { NotificationTemplate, NotificationTemplateDocument, TEMPLATE_LANGS } from '../../schemas/notification-template.schema';
import { InjectModel } from '@nestjs/mongoose';
import { NotificationPriority, NotificationType } from '../../common/enums';
import { maskPii } from '../../common/structured-logger';
import { EVENTS } from '../../common/events';
import { resolveNotificationTarget } from './notification-target';
import { NotificationRepository } from "./repositories/notification.repository";
import { initializeApp, getApps, cert } from 'firebase-admin';
import { getMessaging } from 'firebase-admin/messaging';
import { MailService } from '../mail/mail.module';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import axios from 'axios';
import { PushService } from '../push/push.module';
import { inMarketHours, marketTimezone } from '../../common/market-time';
import { Cron } from '@nestjs/schedule';
import { ScheduledOnce } from '../../common/scheduled-once';

/** The patient's notification category of each type (Settings > Notifications; users.service NOTIFICATION_CATEGORIES). */
const NOTIFICATION_CATEGORY: Record<string, string> = {
  order: 'orders', appointment: 'appointments', prescription: 'health', labs: 'health', medication: 'health', promo: 'marketing',
};

/** Which provider notices ring. */
export const PROVIDER_PUSH_PRIORITY: Record<string, 'HIGH' | 'NORMAL'> = { new_request: 'HIGH', request_cancelled: 'HIGH', payout: 'NORMAL' };

@Injectable()
export class NotificationsService {
  private logger = new Logger('Notifications');
  constructor(
    @Inject('NotificationRepository') private model: NotificationRepository,
    @InjectModel(NotificationTemplate.name) private templateModel: Model<NotificationTemplateDocument>,
    private events: EventEmitter2,
    private mail: MailService,
    @InjectQueue('notifications-delivery') private queue: Queue,
    private readonly i18n: I18nService,
    @Optional() private readonly push?: PushService,
  ) {}

  /**
   * batch-0-web#16: the patient's own switches (Settings > Notifications, stored on the patient profile). A category
   * turned off, or a channel turned off, stops that push/email; the in-app list keeps every notification. Emergencies
   * and account/security notices always go out.
   */
  private async deliveryPrefs(n: any): Promise<{ push: boolean; email: boolean }> {
    const all = { push: true, email: true };
    if (!n.user_id || n.type === NotificationType.EMERGENCY || n.priority === NotificationPriority.CRITICAL) return all;
    let settings: any = null;
    let privacy: any = null;
    try {
      const profile: any = await this.model.db.collection('patient_profiles').findOne({ user_id: n.user_id }, { projection: { notification_settings: 1, privacy_settings: 1 } });
      settings = profile?.notification_settings || null;
      privacy = profile?.privacy_settings || null;
    } catch { return all; }
    // Owner decision 2026-12-11 (audit5 F-12): the privacy marketing switch is real
    // consent, opt-in — PROMO push/email only reach a patient who turned it on,
    // whatever the notification switches say. The in-app list is unaffected.
    if (n.type === NotificationType.PROMO && privacy?.marketing !== true) return { push: false, email: false };
    if (!settings) return all;
    const category = String(n.title_key || '').startsWith('notif.chat_') ? 'chat' : NOTIFICATION_CATEGORY[String(n.type)] ?? null;
    if (category && settings.categories?.[category] === false) return { push: false, email: false };
    // Design parity (#1819): the master switch, and the medication / doctor-message switches of the flat settings.
    const prefs = settings.preferences || {};
    if (prefs.general === false) return { push: false, email: false };
    if (n.type === NotificationType.PROMO && prefs.offers === false) return { push: false, email: false };
    if (n.type === NotificationType.MEDICATION && prefs.medications === false) return { push: false, email: false };
    if (category === 'chat' && prefs.doctorMessages === false) return { push: false, email: false };
    return { push: settings.channels?.push !== false, email: settings.channels?.email !== false };
  }

  async create(data: {
    user_id?: string; role?: string;
    title_key?: string; body_key?: string;
    title?: string; body?: string; // ad-hoc admin broadcasts send raw text
    params?: any; type?: NotificationType; priority?: NotificationPriority;
    action?: any;
    scheduled_at?: Date | string; // M6/ER-8: scheduled delivery
  }) {
    const sched = data.scheduled_at ? new Date(data.scheduled_at) : null;
    const delay = sched ? sched.getTime() - Date.now() : 0;
    const titleKey = data.title_key || data.title;
    const bodyKey = data.body_key || data.body;
    if (!titleKey || !bodyKey) throw new BadRequestException('title/body (or title_key/body_key) are required');
    const n = await this.model.create({
      user_id: data.user_id,
      role: data.role,
      title_key: titleKey,
      body_key: bodyKey,
      params: data.params || {},
      type: data.type || NotificationType.INFO,
      priority: data.priority || NotificationPriority.NORMAL,
      action: data.action,
      scheduled_at: sched || undefined,
      status: delay > 5000 ? 'SCHEDULED' : 'PENDING',
    });
    this.events.emit(EVENTS.NOTIFICATION_CREATED, { id: n.id, user_id: n.user_id, role: n.role, title_key: n.title_key, body_key: n.body_key, priority: n.priority });

    // M6/ER-8: delivery via BullMQ (retry + delay); direct fallback if queue is down
    await this.enqueueDelivery(n.id, Math.max(delay, 0));
    return n.toObject();
  }

  private async enqueueDelivery(id: string, delayMs = 0) {
    try {
      await this.queue.add('deliver', { id }, {
        // F33: BullMQ rejects a custom id with one ":" ("Custom Id cannot contain :"), which sent every
        // notification to the direct fallback (no retry, no delay). "-" keeps the dedup key valid.
        jobId: `deliver-${id}`, // E5-F5: BullMQ dedup — a second enqueue for the same notification is dropped
        delay: delayMs,
        attempts: 4,
        backoff: { type: 'exponential', delay: 30000 },
        removeOnComplete: 100,
        removeOnFail: 500,
      });
    } catch (e: any) {
      this.logger.error(`Delivery queue unavailable (${e.message}) — falling back to direct delivery`);
      await this.deliverById(id).catch((err: any) => this.logger.error(`Direct delivery failed: ${err.message}`));
    }
  }

  /**
   * R6-3: senders resolve the admin-edited template by key in the user's
   * language, falling back to the built-in text. Editing a template changes
   * the next real notification.
   */
  async resolveNotificationText(n: any, lang: string): Promise<{ title: string; body: string }> {
    const fallback = () => {
      try {
        return { title: this.i18n.t(n.title_key, lang as any, n.params), body: this.i18n.t(n.body_key, lang as any, n.params) };
      } catch {
        return { title: String(n.title_key || ''), body: String(n.body_key || '') };
      }
    };
    try {
      const tpl: any = await this.templateModel.findOne({ key: { $eq: n.title_key }, active: { $ne: false } }).lean();
      if (tpl) {
        const pick = (m: any) => (m && typeof m === 'object' && (m[lang] || m.en || m.ar)) || '';
        const fill = (text: string) => String(text).replace(/\{\{(\w+)\}\}/g, (_m, k) => (n.params?.[k] ?? ''));
        const title = fill(pick(tpl.title));
        const body = fill(pick(tpl.body));
        if (title || body) return { title: title || n.title_key, body: body || n.body_key };
      }
    } catch {
      // template store unreachable — fall through to built-in text.
    }
    return fallback();
  }

  /** Processor entry: deliver + record per-channel status; throws when ALL channels failed (→ retry). */
  async deliverById(id: string) {
    let n: any = await this.model.findOne({ id });
    if (!n) { this.logger.warn(`deliverById: notification ${id} not found`); return; }
    const prev = n.delivery || {};
    const bump = (ch: string, ok: boolean, err?: string) => ({
      status: ok ? 'SENT' : 'FAILED',
      attempts: (prev[ch]?.attempts || 0) + 1,
      ...(err ? { last_error: String(err).slice(0, 300) } : {}),
      ...(ok ? { sent_at: new Date() } : {}),
    });

    const delivery: any = {};
    // N6: quiet hours — non-transactional notifications are deferred during the
    // user's quiet hours. Transactional notices (order/payment/appointment) bypass.
    const isTransactional = [NotificationType.ORDER, NotificationType.APPOINTMENT, NotificationType.PRESCRIPTION].includes(n.type);
    if (!isTransactional && n.user_id) {
      try {
        const settings = await this.model.db.model('User').findOne({ id: n.user_id }, { projection: { notification_settings: 1 } }).lean();
        const qh = settings?.notification_settings?.quiet_hours;
        if (qh) {
          const now = new Date();
          if (inMarketHours(now, qh.start, qh.end)) {   // the user's quiet hours are market clock time (common/market-time.ts); the container runs in UTC
            // Defer: mark as pending and skip delivery
            await this.model.updateOne({ id }, { $set: { status: 'DEFERRED', delivery } });
            return;
          }
        }
      } catch { /* fail open — deliver anyway */ }
    }
    // R6-3: resolve the admin template (or built-in text) once per delivery.
    // 18.2: no stored locale means no Arabic. English is the specified last resort.
    let lang = 'en';
    try {
      if (n.user_id) {
        const u: any = await this.model.db.model('User').findOne({ id: n.user_id }, { lang: 1 }).lean();
        if (u?.lang) lang = u.lang;
      }
    } catch { /* default language */ }
    const text = await this.resolveNotificationText(n.toObject ? n.toObject() : n, lang);
    n = { ...(n.toObject ? n.toObject() : n), title: text.title, body: text.body };
    const prefs = await this.deliveryPrefs(n);
    // Push
    if (prefs.push) {
      try { const sent = await this.sendPush(n); delivery.push = bump('push', sent !== false); }
      catch (e: any) { delivery.push = bump('push', false, e.message); }
    }
    // User-targeted channels. Email must be sent at most once per delivery: users
    // with both phone and email otherwise get the same message twice.
    let emailSent = !prefs.email; // the patient turned email off (or the category): no email
    if (n.user_id) {
      try {
        const user = (await this.model.db.model('User').findOne({ id: n.user_id }).lean()) as any;
        if (user?.phone) {
          // Phone users are served by email (if on file) + push + WhatsApp.
          if (user?.email && !emailSent) {
            try {
              await this.sendEmail(n, user.email);
              delivery.email = bump('email', true);
              emailSent = true;
            } catch (e: any) { delivery.email = bump('email', false, e.message); }
          }
          // B5-M14: sendWhatsApp reports what actually happened — an unconfigured channel is
          // SKIPPED, a provider failure is FAILED; only a real send may record SENT.
          const wa = await this.sendWhatsApp(n, user.phone);
          delivery.whatsapp = wa === 'sent' ? bump('whatsapp', true)
            : wa === 'skipped' ? { status: 'SKIPPED', attempts: (prev.whatsapp?.attempts || 0) + 1, last_error: 'whatsapp_not_configured' }
            : bump('whatsapp', false, 'whatsapp_send_failed');
        }
        if (user?.email && !emailSent) {
          try {
            await this.sendEmail(n, user.email);
            delivery.email = bump('email', true);
            emailSent = true;
          } catch (e: any) { delivery.email = bump('email', false, e.message); }
        }
      } catch (e: any) {
        this.logger.error('Failed resolving user channels', e.message);
      }
    }

    const vals = Object.values(delivery) as any[];
    const anySent = vals.some(v => v.status === 'SENT');
    const anyFailed = vals.some(v => v.status === 'FAILED');
    // A notification whose only attempted channels were SKIPPED (e.g. WhatsApp unconfigured)
    // is SKIPPED, not FAILED — nothing was attempted and failed.
    const status = vals.length === 0 ? 'SENT' : anySent && anyFailed ? 'PARTIAL' : anySent ? 'SENT' : anyFailed ? 'FAILED' : 'SKIPPED';
    await this.model.updateOne({ id }, { $set: { delivery, status, sent_push: delivery.push?.status === 'SENT' } });
    if (status === 'FAILED') throw new BadGatewayException(`notification ${id}: all channels failed`);
  }

  /**
   * B5-M13: quiet-hours deferrals were a dead end — deliverById marks the row DEFERRED and
   * returns, and nothing ever delivered it (the queue job that called deliverById has already
   * completed by then). This sweeper re-runs delivery for deferred rows on the codebase's
   * cron idiom; deliverById itself re-checks quiet hours, so a user still inside their
   * window is simply deferred again and a user whose window has ended is delivered — one
   * implementation of the rule. Bounded, oldest first.
   */
  @Cron('*/15 * * * *', { timeZone: 'UTC' })
  @ScheduledOnce()
  async flushDeferredNotifications(): Promise<number> {
    let rows: any[] = [];
    try {
      rows = await this.model.find({ status: 'DEFERRED' }, { _id: 0, id: 1 }).sort({ createdAt: 1 }).limit(100);
    } catch (e: any) {
      this.logger.warn(`deferred flush skipped: ${e?.message || e}`);
      return 0;
    }
    let attempted = 0;
    for (const row of rows || []) {
      if (!row?.id) continue;
      attempted++;
      await this.deliverById(row.id).catch((err: any) => this.logger.error(`Deferred delivery ${row.id} failed: ${err.message}`));
    }
    return attempted;
  }

  /** M6/ER-8: admin delivery analytics. */
  /** P6.x-7: template CRUD + preview + test-send. */
  async listTemplates() {
    return this.templateModel.find({}).sort({ key: 1 }).lean();
  }

  async upsertTemplate(user: any, dto: { key: string; title?: any; body?: any; active?: boolean }) {
    if (!dto?.key || !/^[a-z0-9_.:-]{2,80}$/i.test(dto.key)) throw new BadRequestException('bad_template_key');
    const clean = (m: any) => {
      const out: any = {};
      for (const lang of TEMPLATE_LANGS) {
        const v = m?.[lang];
        if (typeof v === 'string' && v.trim()) out[lang] = v.slice(0, 2000);
      }
      return out;
    };
    const doc = await this.templateModel.findOneAndUpdate(
      { key: { $eq: String(dto.key) } },
      { $set: { title: clean(dto.title), body: clean(dto.body), active: dto.active !== false, updated_by: user?.id } },
      { new: true, upsert: true },
    );
    return doc.toObject ? doc.toObject() : doc;
  }

  renderTemplate(tpl: any, lang: string, params: any = {}) {
    const pick = (m: any) => (m && typeof m === 'object' && (m[lang] || m.en || m.ar)) || '';
    const fill = (text: string) => String(text).replace(/\{\{(\w+)\}\}/g, (_m, k) => (params?.[k] ?? ''));
    return { title: fill(pick(tpl?.title)), body: fill(pick(tpl?.body)) };
  }

  async previewTemplate(key: string, lang: string, params: any = {}) {
    const tpl: any = await this.templateModel.findOne({ key: { $eq: key } }).lean();
    if (!tpl) throw new NotFoundException('template_not_found');
    return { key, lang, ...this.renderTemplate(tpl, lang, params) };
  }

  async testSendTemplate(user: any, key: string, lang: string, params: any = {}) {
    const tpl: any = await this.templateModel.findOne({ key: { $eq: key } }).lean();
    if (!tpl) throw new NotFoundException('template_not_found');
    const rendered = this.renderTemplate(tpl, lang, params);
    return this.create({ user_id: user?.id, title: rendered.title, body: rendered.body, type: 'info' as any });
  }

  async deliveryStats() {
    const rows = await this.model.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
    const by_status: any = {};
    for (const r of rows) by_status[r._id || 'UNKNOWN'] = r.count;
    return { by_status, total: rows.reduce((s: number, r: any) => s + r.count, 0) };
  }

  async broadcast(n: any) {
    // R6-3: resolve template text before fanning out.
    try {
      const text = await this.resolveNotificationText(n, 'ar');
      n = { ...n, title: text.title, body: text.body };
    } catch { /* built-in keys pass through */ }
    // 1. Broadcast Push Notification
    await this.sendPush(n);

    // 2. Broadcast to user specific channels (Email, WhatsApp) if user_id is set
    if (n.user_id) {
      try {
        const user = (await this.model.db.model('User').findOne({ id: n.user_id }).lean()) as any;
        if (user) {
          if (user.phone) {
            await this.sendWhatsApp(n, user.phone);
          }
          if (user.email) {
            await this.sendEmail(n, user.email);
          }
        }
      } catch (err) {
        this.logger.error('Failed to broadcast to multi-channel adapters', err);
      }
    }
  }

  /**
   * M6/ER-8: push payload carries the deep-link contract — every notification
   * opens its exact screen even when the app is terminated:
   *   data = { type, screen (action.route), params (action.payload), action }
   * Tokens are routed by type: Expo tokens → Expo Push API, native → FCM.
   * Returns true when at least one channel accepted the message.
   */
  async sendPush(n: any) {
    const dataPayload: any = {
      type: String(n.type || 'info'),
      action: JSON.stringify(n.action || {}),
    };
    // the channel the phone shows it on (loud for a new order) and what the tap should open
    dataPayload.channel = pushChannel(n.type, n.channel);
    for (const [k, v] of Object.entries(n.data || {})) if (v != null && dataPayload[k] === undefined) dataPayload[k] = String(v);
    if (n.action?.route) dataPayload.screen = String(n.action.route);
    if (n.action?.payload) dataPayload.params = JSON.stringify(n.action.payload);

    let sent = false;

    if (n.user_id) {
      // PushToken is the single source of truth (registered via /push/register
      // or /notifications/register-token). The old DeviceToken model never
      // existed as a schema — querying it threw MissingSchemaError.
      const userTokens = await this.model.db.model('PushToken').find({ user_id: n.user_id, active: true }).lean();
      const tokens = userTokens.map((t: any) => ({ token: t.token, provider: t.provider })).filter((t: any) => t.token);
      const expoTokens = tokens.filter((t: any) => t.provider === 'expo' || t.token.startsWith('ExponentPushToken')).map((t: any) => t.token);
      const fcmTokens = tokens.filter((t: any) => t.provider === 'fcm' && !t.token.startsWith('ExponentPushToken')).map((t: any) => t.token);

      if (expoTokens.length > 0) {
        sent = (await this.sendExpoPush(expoTokens, n, dataPayload)) || sent;
      }
      if (fcmTokens.length > 0) {
        sent = (await this.sendFcmPush(fcmTokens, n, dataPayload)) || sent;
      }
      // batch-0-web#9: the browsers the patient turned web push on in; a tap opens the web page of the target.
      if (this.push) {
        const target = resolveNotificationTarget(n.action?.route);
        sent = (await this.push.sendWebToUser(n.user_id, n.title || n.title_key, n.body || n.body_key, { ...dataPayload, url: target?.web_path || '/' }).catch(() => false)) || sent;
      }
    } else if (n.role) {
      sent = (await this.sendFcmPush(null, n, dataPayload, n.role)) || sent;
    }
    return sent;
  }

  private async sendFcmPush(tokens: string[] | null, n: any, dataPayload: any, topic?: string): Promise<boolean> {
    const fbProjectId = process.env.FIREBASE_PROJECT_ID || process.env.FCM_PROJECT_ID;
    const fbClientEmail = process.env.FIREBASE_CLIENT_EMAIL || process.env.FCM_CLIENT_EMAIL;
    const fbPrivateKey = process.env.FIREBASE_PRIVATE_KEY || process.env.FCM_PRIVATE_KEY;
    if (!fbProjectId || !fbClientEmail || !fbPrivateKey) {
      this.logger.debug(`Push payload: ${n.title_key} → ${n.user_id || n.role}`);
      return false;
    }
    if (getApps().length === 0) {
      initializeApp({
        credential: cert({
          projectId: fbProjectId,
          clientEmail: fbClientEmail,
          privateKey: fbPrivateKey?.replace(/\\n/g, '\n'),
        }),
      });
    }
    // High priority wakes a dozing phone (normal priority is held back until the next maintenance window), and the channel
    // decides how loud it is: without them every provider notice arrived quietly and late.
    const loud = dataPayload.channel === 'new_order';
    const payload = {
      notification: { title: n.title || n.title_key, body: n.body || n.body_key },
      data: dataPayload,
      android: { priority: 'high' as const, notification: { channelId: String(dataPayload.channel || 'default'), ...(loud ? { sound: NEW_ORDER_SOUND } : { sound: 'default' }) } },
      apns: { headers: { 'apns-priority': '10' }, payload: { aps: { sound: loud ? NEW_ORDER_SOUND : 'default' } } },
    };
    if (tokens && tokens.length > 0) {
      const res = await getMessaging().sendEachForMulticast({ tokens, ...payload });
      return res.successCount > 0;
    }
    if (topic) {
      await getMessaging().send({ topic, ...payload });
      return true;
    }
    return false;
  }

  private async sendExpoPush(tokens: string[], n: any, dataPayload: any): Promise<boolean> {
    try {
      const messages = tokens.map((to) => ({
        to,
        title: n.title || n.title_key,
        body: n.body || n.body_key,
        data: dataPayload,
        sound: dataPayload.channel === 'new_order' ? NEW_ORDER_SOUND : n.priority === 'HIGH' || n.priority === 'CRITICAL' ? 'default' : undefined,
        priority: 'high',
        channelId: String(dataPayload.channel || 'default'),
      }));
      const res = await axios.post('https://exp.host/--/api/v2/push/send', messages, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 8000,
      });
      const receipts = Array.isArray(res.data?.data) ? res.data.data : [];
      return receipts.some((r: any) => r.status === 'ok');
    } catch (e: any) {
      this.logger.error('Expo push failed', e.message);
      return false;
    }
  }

  async sendEmail(n: any, email: string) {
    // Unified pipeline: Resend primary → Amazon SES automatic fallback (MailModule).
    try {
      const result = await this.mail.send(
        email,
        n.title || n.title_key,
        `<div dir="rtl" style="font-family: system-ui, sans-serif; text-align: right;"><h3>${n.title || n.title_key}</h3><p>${n.body || n.body_key}</p></div>`,
        n.body || n.body_key,
      );
      if (!result.ok) throw new BadGatewayException(result.error || 'mail_failed');
    } catch (e) {
      this.logger.error('Failed to send Email', e.stack);
      throw e;
    }
  }

  /**
   * Returns what actually happened: 'sent' | 'skipped' | 'failed'.
   * B5-M14: this used to return void — with INFOBIP_API_KEY unset it logged "queued" (nothing
   * is queued) and with the provider down it swallowed the error — while the caller recorded
   * SENT either way. Callers now record the honest per-channel status.
   */
  async sendWhatsApp(n: any, phone: string): Promise<'sent' | 'skipped' | 'failed'> {
    if (!process.env.INFOBIP_API_KEY) {
      this.logger.debug(`WhatsApp skipped (not configured) to ${maskPii(phone)} for event: ${n.title_key}`);
      return 'skipped';
    }
    try {
      await axios.post(`https://${process.env.INFOBIP_URL}/whatsapp/1/message/template`, {
        messages: [{
          from: process.env.INFOBIP_SENDER,
          to: phone,
          content: { templateName: n.title_key, templateData: { body: { placeholders: [n.body_key] } }, language: 'ar' }
        }]
      }, { headers: { Authorization: `App ${process.env.INFOBIP_API_KEY}` }, timeout: 8000 });
      return 'sent';
    } catch(e) {
      this.logger.error('Failed to send WhatsApp', e.message);
      return 'failed';
    }
  }

  /**
   * #417/#443: the texts come in the language the app or web asked for (`?lang=`, else Accept-Language). The token
   * carries no language, so the old `user.lang` was always Arabic. ar and ur have their own texts; every other
   * language gets English.
   */
  static listLang(requested?: string, acceptLanguage?: string): 'ar' | 'en' | 'ur' {
    const first = String(requested || acceptLanguage || '').split(',')[0].trim().toLowerCase().slice(0, 2);
    if (first === 'ar' || first === 'ur') return first;
    return first ? 'en' : 'ar';
  }

  async listForUser(user: any, lang: 'ar' | 'en' | 'ur' = 'ar') {
    const rows: any[] = await this.model.find(
      { $or: [{ user_id: user.id }, { role: user.role }, { role: 'all' }] },
      { _id: 0, __v: 0 },
    ).sort({ createdAt: -1 }).limit(200);
    // Resolve i18n keys to readable text; creators that stored plain Arabic pass through unchanged
    return rows.map((r: any) => {
      const o = typeof r.toObject === 'function' ? r.toObject() : r;
      // read_by of a role-wide notice holds other accounts' ids: never sent back, only this user's `read`.
      const { read_by, ...rest } = o;
      // 446: platform-neutral target (kind + id) and web path next to the app route.
      const target = resolveNotificationTarget((o as any)?.action?.route);
      return {
        ...rest,
        title: this.i18n.t(o.title_key, lang, o.params),
        body: this.i18n.t(o.body_key, lang, o.params),
        read: Array.isArray(read_by) ? read_by.includes(user.id) : false,
        target,
        web_path: target?.web_path ?? null,
      };
    });
  }

  /** The bell's number: notifications this user can see and has not read (the list's scope), not capped by the list window. */
  async unreadCount(user: any): Promise<{ unread: number }> {
    const unread = await this.model.countDocuments({
      $and: [
        { $or: [{ user_id: user.id }, { role: user.role }, { role: 'all' }] },
        { read_by: { $ne: user.id } },
      ],
    });
    return { unread: Number(unread) || 0 };
  }

  async markRead(id: string, user: any) {
    // S-7: the ownership filter and the write are one atomic operation. The
    // repository's updateOne returns the document (not a write result), so the
    // only honest "did it match" signal is whether a document came back.
    const updated: any = await this.model.findOneAndUpdate(
      { id, $or: [{ user_id: user.id }, { role: user.role }, { role: 'all' }] },
      { $addToSet: { read_by: user.id } },
      { new: true },
    );
    if (!updated) throw new NotFoundException('notification_not_found');
    return { ok: true };
  }

  async markAllRead(user: any) {
    await this.model.updateMany(
      { $or: [{ user_id: user.id }, { role: user.role }, { role: 'all' }] },
      { $addToSet: { read_by: user.id } },
    );
    return { ok: true };
  }

  // ============ EVENT HOOKS (auto-create notifications) ============

  /**
   * UNIFIED LIFECYCLE LISTENERS — the engine emits these for every domain.
   * Routes notifications to patient + provider + admin from one source.
   */
  @OnEvent('service.requested')
  async onServiceRequested(p: any) {
    const pid = p.patient_account_id || p.actor_account_id;
    if (pid) await this.create({ user_id: pid, title_key: 'notif.service.requested.title', body_key: 'notif.service.requested.body', type: NotificationType.ORDER, action: { route: `/tracking/${this.routeKind(p)}/${p.entity_id}` } });
  }
  @OnEvent('service.matched')
  async onServiceMatched(p: any) {
    const pid = p.patient_account_id;
    if (pid) await this.create({ user_id: pid, title_key: 'notif.service.matched.title', body_key: 'notif.service.matched.body', type: NotificationType.ORDER, action: { route: `/tracking/${this.routeKind(p)}/${p.entity_id}` } });
  }
  @OnEvent('service.assigned')
  async onServiceAssigned(p: any) {
    if (p.patient_account_id) await this.create({ user_id: p.patient_account_id, title_key: 'notif.service.assigned.title', body_key: 'notif.service.assigned.body', type: NotificationType.ORDER, action: { route: `/tracking/${this.routeKind(p)}/${p.entity_id}` } });
    // LJ-07: notify the assigned provider account only — never a role-wide broadcast.
    await this.notifyBookingProvider(p, 'booking_update');
  }

  @OnEvent('service.requested')
  async onServiceRequestedTargeted(p: any) {
    // LJ-07: direct bookings already name their provider — notify that account only.
    if (p?.entity_type && p?.entity_id) await this.notifyBookingProvider(p, 'new_request').catch(() => null);
  }

  @OnEvent('service.confirmed')
  async onServiceConfirmedTargeted(p: any) {
    if (p?.entity_type && p?.entity_id) await this.notifyBookingProvider(p, 'booking_update').catch(() => null);
  }

  @OnEvent('insurance.requested')
  async onInsuranceRequestedTargeted(p: any) {
    if (!p?.request_id) return;
    const accountId = await this.resolveProviderAccount(p.provider_id);
    if (!accountId) return;
    await this.notifyProviderAccount(accountId, {
      type: 'booking_update',
      title_ar: 'طلب تأمين جديد للمراجعة', title_en: 'New insurance request to review',
      body_ar: `طلب تأمين ${String(p.request_id).slice(0, 8)} بانتظار قرارك`, body_en: `Insurance request ${String(p.request_id).slice(0, 8)} awaits your decision`,
      related_id: String(p.request_id), related_type: 'insurance_request',
    });
  }

  /** 19.3: the provider is told why it disappeared from the app, and what to do. */
  @OnEvent('provider.license_lapsed')
  async onProviderLicenseLapsed(p: any) {
    if (!p?.provider_id) return;
    const expired = p.outcome === 'expired';
    await this.notifyProviderAccount(String(p.provider_id), {
      type: 'booking_update',
      title_ar: expired ? 'انتهت صلاحية ترخيص هيئة التخصصات الصحية' : 'تعذّر التحقق من ترخيص هيئة التخصصات الصحية',
      title_en: expired ? 'Your SCFHS licence has expired' : 'Your SCFHS licence could not be verified',
      body_ar: 'أُخفي حسابك من التطبيق إلى أن يُجدَّد الترخيص ويراجعه فريق نبض بلس.',
      body_en: 'Your account is hidden from the app until the licence is renewed and the Nabd Plus team reviews it.',
      related_id: p.profile_id ? String(p.profile_id) : undefined, related_type: 'provider_license',
    });
  }

  /** PV-12: a facility invited a clinician: the invitee finds out in the app and answers from the invitations screen. */
  @OnEvent('hospital.invitation_created')
  async onFacilityInvitation(p: any) {
    if (!p?.invitee_id) return;
    await this.notifyProviderAccount(String(p.invitee_id), {
      type: 'admin_message',
      title_ar: 'دعوة للانضمام إلى منشأة', title_en: 'You are invited to join a facility',
      body_ar: 'وصلتك دعوة للعمل ضمن منشأة. افتح الدعوات لقبولها أو رفضها.', body_en: 'A facility invited you to work with it. Open invitations to accept or decline.',
      related_id: String(p.invitation_id), related_type: 'facility_invitation',
    });
  }

  /** PV-12: the invitee answered: the facility is told. */
  @OnEvent('hospital.invitation_answered')
  async onFacilityInvitationAnswered(p: any) {
    if (!p?.facility_id) return;
    await this.notifyProviderAccount(String(p.facility_id), {
      type: 'admin_message',
      title_ar: p.accepted ? 'قُبلت دعوتك' : 'رُفضت دعوتك', title_en: p.accepted ? 'Your invitation was accepted' : 'Your invitation was declined',
      body_ar: p.accepted ? 'انضم مقدّم الخدمة إلى منشأتك.' : 'اعتذر مقدّم الخدمة عن الانضمام.',
      body_en: p.accepted ? 'The provider joined your facility.' : 'The provider declined to join.',
      related_id: String(p.invitation_id), related_type: 'facility_invitation_answered',
    });
  }

  /** PV-08: the licence ends soon (30/14/7/3/1 days): the provider is told in the app, with a push, before bookings stop. */
  @OnEvent('provider.license_expiring')
  async onProviderLicenseExpiring(p: any) {
    if (!p?.account_id) return;
    await this.notifyProviderAccount(String(p.account_id), {
      type: 'kyc_update',
      title_ar: `ترخيصك ينتهي خلال ${p.days_left} يوم`, title_en: `Your licence ends in ${p.days_left} days`,
      body_ar: `ينتهي ترخيصك المهني في ${p.expiry}. جدّده وارفعه من الملف الشخصي قبل ذلك التاريخ، وإلا أُوقف حسابك تلقائياً.`,
      body_en: `Your professional licence ends on ${p.expiry}. Renew it and upload it from your profile before then, or your account is suspended automatically.`,
      related_id: `${p.profile_id}:${p.bucket}:${p.expiry}`, related_type: 'provider_license_expiring',
    });
  }

  /** PV-09: the licence has ended and the account was suspended: the provider is told why and what to do. */
  @OnEvent('provider.license_suspended')
  async onProviderLicenseSuspended(p: any) {
    if (!p?.account_id) return;
    await this.notifyProviderAccount(String(p.account_id), {
      type: 'kyc_update',
      title_ar: 'أُوقف حسابك لانتهاء الترخيص', title_en: 'Your account is suspended: the licence has ended',
      body_ar: 'جدّد ترخيصك المهني وارفعه ليراجعه فريق نبض بلس ويعيد تفعيل حسابك.',
      body_en: 'Renew your professional licence and upload it; the Nabd Plus team reviews it and reactivates your account.',
      related_id: String(p.profile_id), related_type: 'provider_license_suspended',
    });
  }

  /** 19.11 step 6: the copay is paid, or the insurer covered everything, so the provider is told the service continues. */
  private async tellProviderInsuranceReady(p: any, coveredInFull: boolean) {
    if (!p?.request_id) return;
    const accountId = await this.resolveProviderAccount(p.provider_id);
    if (!accountId) return;
    const short = String(p.request_id).slice(0, 8);
    await this.notifyProviderAccount(accountId, {
      type: 'booking_update',
      title_ar: coveredInFull ? 'التأمين يغطي الخدمة بالكامل' : 'تم دفع تحمّل المريض',
      title_en: coveredInFull ? 'Insurance covers the service in full' : 'The patient paid the copay',
      body_ar: `طلب التأمين ${short}: يمكن متابعة الخدمة`, body_en: `Insurance request ${short}: the service can continue`,
      // its own type: the bell keeps one row per (type, id), and the request already has its "new request" row
      related_id: String(p.request_id), related_type: 'insurance_request_ready',
    });
  }

  @OnEvent('insurance.copay.paid')
  async onInsuranceCopayPaidTargeted(p: any) {
    // A full approval already told the provider when it was decided; the zero-copay confirmation is not a second news item.
    if (p?.covered_in_full) return;
    await this.tellProviderInsuranceReady(p, false);
  }

  @OnEvent('insurance.decided')
  async onInsuranceDecidedProviderTargeted(p: any) {
    if (p?.state === 'APPROVED_FULL') await this.tellProviderInsuranceReady(p, true);
  }

  @OnEvent('chat.message_sent')
  async onChatMessageTargeted(p: any) {
    const threadId = p?.thread_id || p?.meta?.thread_id;
    const sender = p?.sender_id || p?.actor_account_id;
    const participants: string[] = p?.participant_ids || p?.meta?.participant_ids || [];
    if (!threadId || !sender) return;
    let thread: any = undefined;
    for (const participant of participants.filter((id: string) => id && id !== sender)) {
      const accountId = await this.resolveProviderAccount(participant).catch(() => null);
      if (!accountId) {
        // The patient of a consultation hears that the doctor wrote (the "chat" switch of Settings > Notifications).
        if (thread === undefined) thread = await this.model.db.model('ChatThread').findOne({ id: { $eq: String(threadId) } }, { type: 1, booking_kind: 1, booking_id: 1 }).lean().catch(() => null);
        if (thread?.type === 'booking' && thread.booking_kind === 'consultation' && thread.booking_id) {
          await this.create({
            user_id: participant, title_key: 'notif.chat_doctor.title', body_key: 'notif.chat_doctor.body', type: NotificationType.INFO,
            action: { route: `/consultations/appointments/${thread.booking_id}` },
          }).catch(() => null);
        }
        continue;
      }
      await this.notifyProviderAccount(accountId, {
        type: 'booking_update',
        title_ar: 'رسالة جديدة من مريض', title_en: 'New patient message',
        body_ar: String(p?.body || p?.meta?.body || '').slice(0, 120), body_en: 'You have a new patient message',
        related_id: String(p?.msg_id || p?.entity_id || threadId), related_type: 'chat_message',
      }).catch(() => null);
    }
  }

  /**
   * LJ-07: one bell row per provider account per job, with related_type/
   * related_id so the bell opens the job, plus a device push to that account.
   * Idempotent on (provider_account_id, related_type, related_id).
   */
  async notifyProviderAccount(providerAccountId: string, input: {
    type: 'new_request' | 'booking_update' | 'request_status' | 'request_cancelled' | 'admin_message' | 'kyc_update' | 'bank_update' | 'payout';
    title_ar: string; title_en: string; body_ar?: string; body_en?: string;
    related_id?: string; related_type?: string; action?: any;
  }): Promise<any> {
    if (!providerAccountId) return null;
    const col = this.model.db.collection('provider_notifications');
    if (input.related_id) {
      const dup = await col.findOne({ provider_account_id: providerAccountId, related_type: input.related_type, related_id: input.related_id });
      if (dup) return dup;
    }
    const { v4: uuidv4 } = require('uuid');
    const doc: any = {
      id: uuidv4(), provider_account_id: providerAccountId, type: input.type,
      title_ar: input.title_ar, title_en: input.title_en,
      body_ar: input.body_ar, body_en: input.body_en,
      related_id: input.related_id, related_type: input.related_type,
      read: false, createdAt: new Date(), updatedAt: new Date(),
    };
    await col.insertOne(doc);
    // Device push to that account only (best-effort; bell row is the record).
    try {
      // The bell row carries the text; the push needs it too (it was sent with no title/body).
      await this.sendPush({
        user_id: providerAccountId, type: 'info',
        title: input.title_ar || input.title_en, body: input.body_ar || input.body_en || '',
        channel: input.type === 'new_request' || input.type === 'request_cancelled' ? 'new_order' : 'default',
        data: { related_type: input.related_type, related_id: input.related_id },
        action: input.action || (input.related_id ? { route: `/provider/job/${input.related_id}` } : {}),
        // A new request or a cancellation is time-critical work: HIGH makes the Expo push play its sound on iOS too (sendExpoPush sets
        // `sound` only for HIGH and CRITICAL; without it a provider's phone was silent for every new order).
        priority: PROVIDER_PUSH_PRIORITY[input.type] ?? 'NORMAL',
      });
    } catch (e: any) {
      this.logger.debug(`provider push best-effort failed for ${providerAccountId}: ${e?.message}`);
    }
    return doc;
  }

  /** Resolve any provider-side id (account id, user id, profile id) to the provider account id. */
  async resolveProviderAccount(id: any): Promise<string | null> {
    if (!id) return null;
    const raw = String(id);
    const account: any = await this.model.db.collection('provider_accounts').findOne({ $or: [{ id: raw }, { user_id: raw }] });
    if (account) return String(account.id || account.user_id);
    return null;
  }

  /** LJ-07: notify the provider named on a service booking (assigned/requested/confirmed). */
  async notifyBookingProvider(p: any, type: 'new_request' | 'booking_update' | 'request_cancelled', relatedSuffix = ''): Promise<any> {
    const entityType = String(p?.entity_type || '');
    const entityId = String(p?.entity_id || '');
    if (!entityType || !entityId) return null;
    const lookups: Record<string, { collection: string; fields: string[] }> = {
      appointment: { collection: 'appointments', fields: ['doctor_user_id'] },
      lab_booking: { collection: 'labbookings', fields: ['lab_id', 'facility_id', 'provider_account_id'] },
      radiology_booking: { collection: 'radiologybookings', fields: ['radiology_center_id', 'provider_id', 'provider_account_id'] },
      nursing_booking: { collection: 'homecarebookings', fields: ['provider_id', 'nurse_id', 'provider_account_id'] },
      order: { collection: 'orders', fields: ['pharmacy_account_id', 'pharmacy_id', 'selected_pharmacy_account_id'] },
    };
    const lookup = lookups[entityType];
    if (!lookup) return null;
    const booking: any = await this.model.db.collection(lookup.collection).findOne({ id: entityId });
    if (!booking) return null;
    // R8: the first field that names a real provider account wins. A lab booking can carry a facility id that is no account
    // (a branch or a catalogue id) next to the account id, and taking the first non-empty field told nobody.
    let accountId: string | null = null;
    for (const f of lookup.fields) {
      if (!booking[f]) continue;
      accountId = await this.resolveProviderAccount(booking[f]);
      if (accountId) break;
    }
    if (!accountId) return null;
    const titles = type === 'new_request'
      ? { title_ar: 'حجز جديد بانتظارك', title_en: 'New booking assigned to you' }
      : type === 'request_cancelled'
        ? { title_ar: 'ألغى المريض الحجز', title_en: 'The patient cancelled the booking' }
        : { title_ar: 'تحديث على حجزك', title_en: 'Update on your booking' };
    return this.notifyProviderAccount(accountId, {
      type, ...titles,
      body_ar: `رقم الحجز ${entityId.slice(0, 8)}`, body_en: `Booking ${entityId.slice(0, 8)}`,
      // the bell de-duplicates on (provider, related_type, related_id); a cancel or a new time is a new notice, so it carries its own suffix
      related_id: entityId, related_type: entityType + relatedSuffix,
      action: { route: `/tracking/${this.routeKind(p)}/${entityId}` },
    });
  }
  @OnEvent('service.confirmed')
  async onServiceConfirmed(p: any) {
    if (p.patient_account_id) await this.create({ user_id: p.patient_account_id, title_key: 'notif.service.confirmed.title', body_key: 'notif.service.confirmed.body', type: NotificationType.ORDER, action: { route: `/tracking/${this.routeKind(p)}/${p.entity_id}` } });
  }
  @OnEvent('service.started')
  async onServiceStarted(p: any) {
    if (p.patient_account_id) await this.create({ user_id: p.patient_account_id, title_key: 'notif.service.started.title', body_key: 'notif.service.started.body', type: NotificationType.ORDER, action: { route: `/tracking/${this.routeKind(p)}/${p.entity_id}` } });
  }
  @OnEvent('service.completed')
  async onServiceCompleted(p: any) {
    if (p.patient_account_id) await this.create({ user_id: p.patient_account_id, title_key: 'notif.service.completed.title', body_key: 'notif.service.completed.body', type: NotificationType.ORDER, action: { route: `/tracking/${this.routeKind(p)}/${p.entity_id}` } });
  }
  @OnEvent('service.cancelled')
  async onServiceCancelled(p: any) {
    if (p.patient_account_id) await this.create({ user_id: p.patient_account_id, title_key: 'notif.service.cancelled.title', body_key: 'notif.service.cancelled.body', type: NotificationType.ORDER });
    // The provider is told too when the patient is the one who cancelled (they had it in their list, maybe accepted, and may be on the way).
    if (p.actor_role === 'patient') await this.notifyBookingProvider(p, 'request_cancelled', '_cancelled').catch(() => null);
  }

  /**
   * A booking's time changed. Whoever did not change it is told: the patient when the provider moved it, the provider when the patient did.
   * Emitted by the lab, radiology and unified-booking reschedules with { entity_type, entity_id, actor_role, patient_account_id, meta.new_date }.
   */
  @OnEvent('booking.rescheduled')
  async onBookingRescheduled(p: any) {
    const when = p?.meta?.new_date ? new Date(p.meta.new_date).toISOString() : '';
    if (p?.actor_role === 'patient') {
      await this.notifyBookingProvider({ ...p }, 'booking_update', `_rescheduled_${when}`).catch(() => null);
    } else if (p?.patient_account_id) {
      await this.create({ user_id: p.patient_account_id, title_key: 'notif.booking_rescheduled.title', body_key: 'notif.booking_rescheduled.body', params: { date: when.slice(0, 16).replace('T', ' ') }, type: NotificationType.ORDER });
    }
  }
  /**
   * F-04: a doctor issued a referral/prescription. The issue route's response
   * has always claimed the patient was alerted instantly; this handler is what
   * finally makes that true.
   */
  @OnEvent('doctor_referral.issued')
  async onDoctorReferralIssued(p: any) {
    if (!p?.patient_account_id) return;
    await this.create({ user_id: p.patient_account_id, title_key: 'notif.doctor_referral.issued.title', body_key: 'notif.doctor_referral.issued.body', type: NotificationType.APPOINTMENT }).catch(() => null);
  }

  /** F-04: diagnostic results were linked back to a referral — tell the treating doctor (the callback response claimed this too). */
  @OnEvent('doctor_referral.results_returned')
  async onDoctorReferralResultsReturned(p: any) {
    if (!p?.doctor_account_id) return;
    await this.create({ user_id: p.doctor_account_id, title_key: 'notif.doctor_referral.results.title', body_key: 'notif.doctor_referral.results.body', type: NotificationType.LABS }).catch(() => null);
  }

  /**
   * F-06: a cancellation or reschedule frees a slot — offer it to the patients
   * waiting on that doctor+date. Waitlist rows live in `waitlist_entries`
   * (written by AppointmentsService.joinWaitlist, read by the admin waitlist
   * view). Each waiting patient is notified once; the row is then marked
   * 'notified' so a second freeing does not re-offer the same slot.
   */
  @OnEvent('appointment.cancelled')
  async onWaitlistSlotFreedOnCancel(p: any) { await this.offerFreedSlotToWaitlist(p).catch(() => null); }

  @OnEvent('appointment.rescheduled')
  async onWaitlistSlotFreedOnReschedule(p: any) { await this.offerFreedSlotToWaitlist(p).catch(() => null); }

  private async offerFreedSlotToWaitlist(p: any) {
    if (!p?.id) return;
    const db = (this.model as any)?.db;
    if (!db) return;
    const appt: any = await db.collection('appointments').findOne({ id: p.id }, { projection: { doctor_id: 1, slot_start: 1 } });
    if (!appt?.doctor_id || !appt?.slot_start) return;
    // Waitlist dates are the client's booking-day strings (yyyy-mm-dd) in the
    // market's timezone, so the freed slot's day is computed the same way.
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: marketTimezone() }).format(new Date(appt.slot_start));
    const col = db.collection('waitlist_entries');
    const waiting: any[] = await col.find({ doctor_id: appt.doctor_id, date, status: 'waiting' }).limit(20).toArray();
    for (const entry of waiting) {
      await this.create({ user_id: entry.patient_id, title_key: 'notif.waitlist.slot_available.title', body_key: 'notif.waitlist.slot_available.body', params: { date }, type: NotificationType.APPOINTMENT }).catch(() => null);
      await col.updateOne({ _id: entry._id }, { $set: { status: 'notified', notified_at: new Date(), updatedAt: new Date() } });
    }
  }

  @OnEvent('service.rollback')
  async onServiceRollback(p: any) {
    await this.create({ role: 'admin', title_key: 'notif.service.rollback.title', body_key: 'notif.service.rollback.body', type: NotificationType.ALERT, priority: NotificationPriority.CRITICAL });
  }

  private routeKind(p: any): string {
    const k = p?.meta?.kind || p?.entity_type;
    if (!k) return 'pharmacy';
    if (['order', 'pharmacy'].includes(k)) return 'pharmacy';
    if (['lab_booking', 'lab'].includes(k)) return 'lab';
    if (['radiology_booking', 'radiology'].includes(k)) return 'radiology';
    if (['nursing_booking', 'nursing'].includes(k)) return 'nursing';
    if (['appointment', 'consultation'].includes(k)) return 'consultation';
    return 'pharmacy';
  }

  @OnEvent('order.created')
  async onOrderCreated(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.order_created.title', body_key: 'notif.order_created.body', type: NotificationType.ORDER, action: { route: `/orders/${p.order_id}` } });
  }
  @OnEvent('order.pharmacy_received')
  async onOrderPharm(p: any) {
    await this.create({ role: 'pharmacy', title_key: 'notif.new_order.title', body_key: 'notif.new_order.body', type: NotificationType.ORDER, priority: NotificationPriority.CRITICAL });
  }
  @OnEvent('order.accepted')
  async onOrderAccepted(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.order_accepted.title', body_key: 'notif.order_accepted.body', type: NotificationType.ORDER });
  }
  @OnEvent('order.rejected')
  async onOrderRejected(p: any) {
    await this.create({ role: 'admin', title_key: 'notif.order_rejected.title', body_key: 'notif.order_rejected.body', type: NotificationType.ORDER, priority: NotificationPriority.HIGH });
  }
  @OnEvent('order.delivered')
  async onOrderDelivered(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.order_delivered.title', body_key: 'notif.order_delivered.body', type: NotificationType.ORDER });
  }
  @OnEvent('order.escalated')
  async onOrderEscalated(p: any) {
    await this.create({ role: 'admin', title_key: 'notif.order_escalated.title', body_key: 'notif.order_escalated.body', type: NotificationType.ALERT, priority: NotificationPriority.CRITICAL });
  }
  @OnEvent('order.preparing')
  async onOrderPreparing(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.order_preparing.title', body_key: 'notif.order_preparing.body', type: NotificationType.ORDER, action: { route: `/orders/${p.order_id}/tracking` } });
  }
  @OnEvent('order.ready')
  async onOrderReady(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.order_ready.title', body_key: 'notif.order_ready.body', type: NotificationType.ORDER, priority: NotificationPriority.HIGH, action: { route: `/orders/${p.order_id}/tracking` } });
  }
  @OnEvent('order.assigned_to_delivery')
  async onOrderAssignedDelivery(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.order_driver_assigned.title', body_key: 'notif.order_driver_assigned.body', type: NotificationType.ORDER, action: { route: `/orders/${p.order_id}/tracking` } });
  }
  @OnEvent('order.out_for_delivery')
  async onOrderOutForDelivery(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.order_out_for_delivery.title', body_key: 'notif.order_out_for_delivery.body', type: NotificationType.ORDER, priority: NotificationPriority.HIGH, action: { route: `/orders/${p.order_id}/tracking` } });
  }
  @OnEvent('order.cancelled')
  async onOrderCancelled(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.order_cancelled.title', body_key: 'notif.order_cancelled.body', type: NotificationType.ORDER, priority: NotificationPriority.HIGH });
  }
  @OnEvent('order.partially_fulfilled')
  async onOrderPartial(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.order_partial.title', body_key: 'notif.order_partial.body', type: NotificationType.ORDER, action: { route: `/orders/${p.order_id}` } });
  }

  // ============ N4: Dead events wired — each creates a notification ============
  @OnEvent('call.missed')
  async onCallMissed(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.call_missed.title', body_key: 'notif.call_missed.body', type: NotificationType.INFO, priority: NotificationPriority.HIGH });
  }
  @OnEvent('report.ready')
  async onReportReady(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.report_ready.title', body_key: 'notif.report_ready.body', type: NotificationType.LABS, action: { route: `/reports/${p.report_id}` } });
  }
  @OnEvent('refund.requested')
  async onRefundRequested(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.refund_requested.title', body_key: 'notif.refund_requested.body', type: NotificationType.INFO });
  }
  @OnEvent('refund.decided')
  async onRefundDecided(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.refund_decided.title', body_key: 'notif.refund_decided.body', type: NotificationType.INFO, priority: NotificationPriority.HIGH });
  }
  /** #939: the provider app's bell reads provider_notifications, so the admin's decision is written there too. */
  private async providerDecisionBell(providerAccountId: string, key: string) {
    await this.notifyProviderAccount(providerAccountId, {
      type: 'kyc_update',
      title_ar: this.i18n.t(`notif.${key}.title`, 'ar'), title_en: this.i18n.t(`notif.${key}.title`, 'en'),
      body_ar: this.i18n.t(`notif.${key}.body`, 'ar'), body_en: this.i18n.t(`notif.${key}.body`, 'en'),
    }).catch(() => null);
  }
  @OnEvent('provider.approved')
  async onProviderApproved(p: any) {
    if (p.provider_id) await this.create({ user_id: p.provider_id, title_key: 'notif.provider_approved.title', body_key: 'notif.provider_approved.body', type: NotificationType.INFO, priority: NotificationPriority.HIGH });
    if (p.provider_id) await this.providerDecisionBell(p.provider_id, 'provider_approved');
  }
  @OnEvent('provider.rejected')
  async onProviderRejected(p: any) {
    if (p.provider_id) await this.create({ user_id: p.provider_id, title_key: 'notif.provider_rejected.title', body_key: 'notif.provider_rejected.body', type: NotificationType.INFO, priority: NotificationPriority.HIGH });
    if (p.provider_id) await this.providerDecisionBell(p.provider_id, 'provider_rejected');
  }
  @OnEvent('provider.changes_requested')
  async onProviderChangesRequested(p: any) {
    if (p.provider_id) await this.create({ user_id: p.provider_id, title_key: 'notif.provider_changes_requested.title', body_key: 'notif.provider_changes_requested.body', type: NotificationType.INFO, priority: NotificationPriority.HIGH });
    if (p.provider_id) await this.providerDecisionBell(p.provider_id, 'provider_changes_requested');
  }
  // B-4 (#940): per-document licence decisions reach the provider too.
  @OnEvent('provider.document_reviewed')
  async onProviderDocumentReviewed(p: any) {
    if (!p.provider_id) return;
    const key = p.decision === 'approve' ? 'provider_document_approved' : 'provider_document_rejected';
    await this.create({ user_id: p.provider_id, title_key: `notif.${key}.title`, body_key: `notif.${key}.body`, params: { doc_type: p.doc_type || '' }, type: NotificationType.INFO, priority: NotificationPriority.HIGH });
    await this.providerDecisionBell(p.provider_id, key);
  }
  // ============ APPOINTMENT Lifecycle (EventBus payload shape: patient_account_id) ============
  @OnEvent('doctor_appointment.created')
  async onApptCreated(p: any) {
    const uid = p.patient_account_id || p.patient_id;
    if (!uid) return;
    await this.create({ user_id: uid, title_key: 'notif.appt_created.title', body_key: 'notif.appt_created.body', type: NotificationType.APPOINTMENT, action: { route: `/consultations/appointments` } });
    // Notify the doctor about the new booking
    if (p.meta?.doctor_id) {
      await this.create({ user_id: p.meta.doctor_id, title_key: 'notif.appt_new_for_doctor.title', body_key: 'notif.appt_new_for_doctor.body', type: NotificationType.APPOINTMENT, priority: NotificationPriority.HIGH });
    }
  }
  @OnEvent('rating.replied')
  async onRatingReplied(p: any) {
    if (!p?.user_id) return;
    await this.create({ user_id: p.user_id, title_key: 'notif.review_reply.title', body_key: 'notif.review_reply.body', type: NotificationType.INFO, priority: NotificationPriority.NORMAL });
  }
  @OnEvent('doctor_appointment.confirmed')
  async onApptConfirmed(p: any) {
    const uid = p.patient_account_id || p.patient_id;
    if (!uid) return;
    await this.create({ user_id: uid, title_key: 'notif.appt_confirmed.title', body_key: 'notif.appt_confirmed.body', type: NotificationType.APPOINTMENT, priority: NotificationPriority.HIGH, action: { route: `/consultations/appointments` } });
  }
  @OnEvent('doctor_appointment.cancelled')
  async onApptCancelled(p: any) {
    const uid = p.patient_account_id || p.patient_id;
    if (!uid) return;
    await this.create({ user_id: uid, title_key: 'notif.appt_cancelled.title', body_key: 'notif.appt_cancelled.body', type: NotificationType.APPOINTMENT, priority: NotificationPriority.HIGH });
  }
  @OnEvent('doctor_appointment.no_show')
  async onApptNoShow(p: any) {
    const uid = p.patient_account_id || p.patient_id;
    if (!uid) return;
    await this.create({ user_id: uid, title_key: 'notif.appt_no_show.title', body_key: 'notif.appt_no_show.body', type: NotificationType.APPOINTMENT, priority: NotificationPriority.HIGH, action: { route: `/consultations/appointments` } });
  }
  @OnEvent('doctor_appointment.completed')
  async onApptCompleted(p: any) {
    const uid = p.patient_account_id || p.patient_id;
    if (!uid) return;
    await this.create({ user_id: uid, title_key: 'notif.appt_completed.title', body_key: 'notif.appt_completed.body', type: NotificationType.APPOINTMENT, action: { route: `/consultations/appointments` } });
  }

  // ============ HOME NURSING Lifecycle ============
  @OnEvent('homecare.booking_created')
  async onHomecareCreated(p: any) {
    if (!p.patient_id) return;
    await this.create({ user_id: p.patient_id, title_key: 'notif.homecare_created.title', body_key: 'notif.homecare_created.body', type: NotificationType.INFO });
  }
  @OnEvent('homecare.booking_state_changed')
  async onHomecareState(p: any) {
    if (!p.patient_id) return;
    const key = ({
      PROVIDER_ASSIGNED: 'assigned', IN_TRANSIT: 'transit', ARRIVED: 'arrived',
      CARE_IN_PROGRESS: 'care', COMPLETED: 'completed', CANCELLED: 'cancelled', NO_SHOW: 'no_show',
      ESCALATED_EMERGENCY: 'emergency',
    } as any)[p.state] || 'state';
    await this.create({
      user_id: p.patient_id,
      title_key: `notif.homecare_${key}.title`,
      body_key: `notif.homecare_${key}.body`,
      type: NotificationType.INFO,
      priority: ['ARRIVED', 'COMPLETED', 'CANCELLED', 'ESCALATED_EMERGENCY'].includes(p.state) ? NotificationPriority.HIGH : NotificationPriority.NORMAL,
      action: { route: `/nursing/tracking/${p.booking_id}` },
    });
  }
  /** The referring doctor hears that the home-nursing visit report is ready (home-care.controller completeVisit). */
  @OnEvent('homecare.report_for_doctor')
  async onHomecareReportForDoctor(p: any) {
    if (!p.doctor_id) return;
    await this.create({ user_id: p.doctor_id, title_key: 'notif.homecare_report_doctor.title', body_key: 'notif.homecare_report_doctor.body', type: NotificationType.INFO });
  }

  // ============ RADIOLOGY Lifecycle ============
  /** Radiology events may carry the patient's Mongo _id instead of the app UUID — resolve. */
  private async resolveUserId(raw: any): Promise<string | null> {
    if (!raw) return null;
    const s = String(raw);
    if (s.includes('-')) return s; // app-level UUID already
    try {
      const u: any = await this.model.db.model('User').findOne({ _id: s }, { id: 1 }).lean();
      return u?.id || null;
    } catch { return null; }
  }

  @OnEvent('radiology.new_booking')
  async onRadBooking(p: any) {
    const uid = await this.resolveUserId(p.patientId || p.patient_id);
    if (!uid) return;
    await this.create({ user_id: uid, title_key: 'notif.rad_booked.title', body_key: 'notif.rad_booked.body', type: NotificationType.INFO });
  }
  /** Preparation reminders before a confirmed scan (radiology-reminder.cron: 24, 12 and 2 hours before). */
  @OnEvent('radiology.prep_reminder')
  async onRadPrepReminder(p: any) {
    if (![24, 12, 2].includes(p.hours)) return;
    const uid = await this.resolveUserId(p.patient_id);
    if (!uid) return;
    await this.create({
      user_id: uid,
      title_key: 'notif.rad_reminder.title',
      body_key: `notif.rad_reminder_${p.hours}h.body`,
      type: NotificationType.APPOINTMENT,
      priority: NotificationPriority.HIGH,
      action: { route: `/diagnostics/results-history` },
    });
  }
  @OnEvent('radiology.state_changed')
  async onRadState(p: any) {
    const key = p.state === 'REPORT_READY' ? 'ready' : p.state === 'CANCELLED' ? 'cancelled' : 'state';
    if (key === 'state') return; // only meaningful transitions notify the patient
    const uid = await this.resolveUserId(p.patientId || p.patient_id);
    if (!uid) return;
    await this.create({
      user_id: uid,
      title_key: `notif.rad_${key}.title`,
      body_key: `notif.rad_${key}.body`,
      type: NotificationType.INFO,
      priority: NotificationPriority.HIGH,
      action: { route: `/diagnostics/results-history` },
    });
  }

  @OnEvent('prescription.created')
  async onRx(p: any) {
    if (p.patient_id) await this.create({ user_id: p.patient_id, title_key: 'notif.prescription_new.title', body_key: 'notif.prescription_new.body', type: NotificationType.PRESCRIPTION });
  }
  @OnEvent('medicine.pending_review')
  async onMedPending(p: any) {
    await this.create({ role: 'admin', title_key: 'notif.medicine_pending.title', body_key: 'notif.medicine_pending.body', type: NotificationType.INFO });
  }
  @OnEvent('medication.missed')
  async onMissed(p: any) {
    if (!p.patient_id) return;
    await this.create({ user_id: p.patient_id, title_key: 'notif.medication_missed.title', body_key: 'notif.medication_missed.body', type: NotificationType.MEDICATION, priority: NotificationPriority.HIGH });
    // #1078: family members who may see this patient's medicines (the group owner, or a member granted meds / view_health).
    const group: any = await this.model.db.collection('family_groups').findOne(
      { is_deleted: { $ne: true }, $or: [{ owner_id: p.patient_id }, { 'members.user_id': p.patient_id }] },
      { projection: { _id: 0, owner_id: 1, members: 1 } },
    ).catch(() => null);
    if (!group) return;
    const members: any[] = Array.isArray(group.members) ? group.members : [];
    const name = members.find((m) => m?.user_id === p.patient_id)?.display_name || '';
    const recipients = new Set<string>();
    if (group.owner_id && group.owner_id !== p.patient_id) recipients.add(group.owner_id);
    for (const m of members) {
      if (m?.user_id && m.user_id !== p.patient_id && Array.isArray(m.permissions) && (m.permissions.includes('meds') || m.permissions.includes('view_health'))) recipients.add(m.user_id);
    }
    for (const uid of recipients) {
      await this.create({ user_id: uid, title_key: 'notif.family_medication_missed.title', body_key: 'notif.family_medication_missed.body', params: { name }, type: NotificationType.MEDICATION, priority: NotificationPriority.HIGH, action: { route: '/family' } }).catch(() => null);
    }
  }

  // ============ LAB Lifecycle ============
  @OnEvent('lab.booking_created')
  async onLabBookingCreated(p: any) {
    if (!p.patient_id) return;
    await this.create({
      user_id: p.patient_id,
      title_key: 'notif.lab_booking_created.title',
      body_key: 'notif.lab_booking_created.body',
      params: { tracking_id: p.tracking_id, result_id: p.result_id },
      type: NotificationType.INFO,
      action: { route: `/labs/booking/view/${p.booking_id}` },
    });
  }
  @OnEvent('lab.booking_state_changed')
  async onLabBookingStateChanged(p: any) {
    if (!p.patient_id || !p.state || p.state === 'CREATED') return;
    const titleByState: Record<string, string> = {
      CONFIRMED: 'notif.lab_confirmed.title',
      SAMPLE_COLLECTED: 'notif.lab_sample_collected.title',
      PROCESSING: 'notif.lab_processing.title',
      IN_LAB: 'notif.lab_in_lab.title',
      RESULT_READY: 'notif.lab_result_ready.title',
      REPORTED: 'notif.lab_reported.title',
      CANCELLED: 'notif.lab_cancelled.title',
    };
    const bodyByState: Record<string, string> = {
      CONFIRMED: 'notif.lab_confirmed.body',
      SAMPLE_COLLECTED: 'notif.lab_sample_collected.body',
      PROCESSING: 'notif.lab_processing.body',
      IN_LAB: 'notif.lab_in_lab.body',
      RESULT_READY: 'notif.lab_result_ready.body',
      REPORTED: 'notif.lab_reported.body',
      CANCELLED: 'notif.lab_cancelled.body',
    };
    const tk = titleByState[p.state]; const bk = bodyByState[p.state];
    if (!tk) return;
    await this.create({
      user_id: p.patient_id, title_key: tk, body_key: bk,
      params: { tracking_id: p.tracking_id, result_id: p.result_id },
      type: NotificationType.INFO,
      priority: p.state === 'RESULT_READY' || p.state === 'REPORTED' ? NotificationPriority.HIGH : NotificationPriority.NORMAL,
      action: { route: `/labs/booking/view/${p.booking_id}` },
    });
  }
  @OnEvent('lab.report_uploaded')
  async onLabReportUploaded(p: any) {
    if (!p.patient_id) return;
    await this.create({
      user_id: p.patient_id,
      title_key: p.critical ? 'notif.lab_result_critical.title' : 'notif.lab_result_ready.title',
      body_key: p.critical ? 'notif.lab_result_critical.body' : 'notif.lab_result_ready.body',
      params: { tracking_id: p.tracking_id, result_id: p.report_id },
      type: NotificationType.INFO,
      priority: p.critical ? NotificationPriority.CRITICAL : NotificationPriority.HIGH,
      // decision 19 (issue 338): the push opens this result (GET /lab-results/:id resolves a report uploaded on the
      // booking too) and offers "discuss with a doctor", as lab.result_ready does
      action: p.report_id
        ? { route: `/health/results/${p.report_id}`, payload: { result_id: p.report_id, booking_id: p.booking_id, discuss: { route: '/consultations/book' } }, discuss: { route: '/consultations/book' } }
        : { route: `/labs/bookings/${p.booking_id}` },
    });
  }

  @OnEvent('lab.result_ready')
  async onLabResultReady(p: any) {
    if (!p.patient_id) return;
    await this.create({
      user_id: p.patient_id,
      title_key: p.critical ? 'notif.lab_result_critical.title' : 'notif.lab_result_ready.title',
      body_key: p.critical ? 'notif.lab_result_critical.body' : 'notif.lab_result_ready.body',
      params: { tracking_id: p.tracking_id, result_id: p.result_id },
      type: NotificationType.INFO,
      priority: p.critical ? NotificationPriority.CRITICAL : NotificationPriority.HIGH,
      action: { route: `/health/results/${p.result_id}`, payload: { result_id: p.result_id, discuss: { route: '/consultations/book' } }, discuss: { route: '/consultations/book' } },
    });
  }

  // ============ RADIOLOGY Lifecycle ============
  @OnEvent('radiology.booking_created')
  async onRadBookingCreated(p: any) {
    if (!p.patient_id) return;
    await this.create({
      user_id: p.patient_id,
      title_key: 'notif.radiology_booking_created.title',
      body_key: 'notif.radiology_booking_created.body',
      params: { tracking_id: p.tracking_id, result_id: p.result_id },
      type: NotificationType.INFO,
      action: { route: `/radiology/booking/view/${p.booking_id}` },
    });
  }
  @OnEvent('radiology.booking_state_changed')
  async onRadBookingStateChanged(p: any) {
    if (!p.patient_id || !p.state || p.state === 'PENDING') return;
    const titleByState: Record<string, string> = {
      CONFIRMED: 'notif.radiology_confirmed.title',
      SCHEDULED: 'notif.radiology_scheduled.title',
      IN_PROGRESS: 'notif.radiology_in_progress.title',
      COMPLETED: 'notif.radiology_completed.title',
      REPORT_PUBLISHED: 'notif.radiology_report_published.title',
      CANCELLED: 'notif.radiology_cancelled.title',
    };
    const bodyByState: Record<string, string> = {
      CONFIRMED: 'notif.radiology_confirmed.body',
      SCHEDULED: 'notif.radiology_scheduled.body',
      IN_PROGRESS: 'notif.radiology_in_progress.body',
      COMPLETED: 'notif.radiology_completed.body',
      REPORT_PUBLISHED: 'notif.radiology_report_published.body',
      CANCELLED: 'notif.radiology_cancelled.body',
    };
    const tk = titleByState[p.state]; const bk = bodyByState[p.state];
    if (!tk) return;
    await this.create({
      user_id: p.patient_id, title_key: tk, body_key: bk,
      params: { tracking_id: p.tracking_id, result_id: p.result_id },
      type: NotificationType.INFO,
      priority: p.state === 'REPORT_PUBLISHED' ? NotificationPriority.HIGH : NotificationPriority.NORMAL,
      action: { route: `/radiology/booking/view/${p.booking_id}` },
    });
  }
  @OnEvent('radiology.report_published')
  async onRadReportPublished(p: any) {
    if (!p.patient_id) return;
    await this.create({
      user_id: p.patient_id,
      title_key: p.critical ? 'notif.radiology_report_critical.title' : 'notif.radiology_report_published.title',
      body_key: p.critical ? 'notif.radiology_report_critical.body' : 'notif.radiology_report_published.body',
      type: NotificationType.INFO,
      priority: p.critical ? NotificationPriority.CRITICAL : NotificationPriority.HIGH,
      action: { route: `/health/results/${p.result_id}`, payload: { result_id: p.result_id }, discuss: { route: '/consultations/book' } },
    });
  }

  // ============ MEDICAL REPORTS ============
  @OnEvent('medical_report.created')
  async onMedReport(p: any) {
    if (!p.patient_id) return;
    await this.create({
      user_id: p.patient_id,
      title_key: p.critical ? 'notif.medical_report_critical.title' : 'notif.medical_report_new.title',
      body_key: p.critical ? 'notif.medical_report_critical.body' : 'notif.medical_report_new.body',
      params: { tracking_id: p.tracking_id, result_id: p.result_id },
      type: NotificationType.INFO,
      priority: p.critical ? NotificationPriority.CRITICAL : NotificationPriority.HIGH,
      action: { route: `/health/reports/${p.id}` },
    });
  }

  // ============ EPIC4/S20: Family scenarios ============
  @OnEvent('family.invite_accepted')
  async onFamilyInviteAccepted(p: any) {
    if (!p?.owner_id) return;
    await this.create({
      user_id: p.owner_id,
      title_key: 'notif.family_member_joined.title',
      body_key: 'notif.family_member_joined.body',
      type: NotificationType.INFO,
      action: { route: '/health/family-hub' },
    });
  }
  @OnEvent('family.permission_requested')
  async onFamilyPermissionRequested(p: any) {
    if (!p?.owner_id) return;
    await this.create({
      user_id: p.owner_id,
      title_key: 'notif.family_perm_requested.title',
      body_key: 'notif.family_perm_requested.body',
      type: NotificationType.INFO,
      priority: NotificationPriority.HIGH,
      action: { route: '/family/permission-request' },
    });
  }
  @OnEvent('family.permission_responded')
  async onFamilyPermissionResponded(p: any) {
    if (!p?.requester_id) return;
    const approved = p.decision === 'approved';
    await this.create({
      user_id: p.requester_id,
      title_key: approved ? 'notif.family_perm_approved.title' : 'notif.family_perm_rejected.title',
      body_key: approved ? 'notif.family_perm_approved.body' : 'notif.family_perm_rejected.body',
      type: NotificationType.INFO,
      action: { route: '/health/family-hub' },
    });
  }
  @OnEvent('family.permissions_updated')
  async onFamilyPermissionsUpdated(p: any) {
    if (!p?.member_id) return;
    await this.create({
      user_id: p.member_id,
      title_key: 'notif.family_perms_updated.title',
      body_key: 'notif.family_perms_updated.body',
      type: NotificationType.INFO,
      action: { route: '/health/family-hub' },
    });
  }

  // ============ EPIC4/S20: Referral scenarios ============
  @OnEvent('referral.converted')
  async onReferralConverted(p: any) {
    if (!p?.user_id) return;
    await this.create({
      user_id: p.user_id,
      title_key: 'notif.referral_converted.title',
      body_key: 'notif.referral_converted.body',
      type: NotificationType.PROMO,
      action: { route: '/loyalty/referrals' },
    });
  }
  @OnEvent('referral.welcome_bonus')
  async onReferralWelcome(p: any) {
    if (!p?.user_id) return;
    await this.create({
      user_id: p.user_id,
      title_key: 'notif.referral_welcome.title',
      body_key: 'notif.referral_welcome.body',
      type: NotificationType.PROMO,
      action: { route: '/loyalty/hub' },
    });
  }

  // ============ EPIC4/S20: Points / loyalty scenarios ============
  @OnEvent('loyalty.points_awarded')
  async onPointsAwarded(p: any) {
    if (!p?.user_id || !p?.points) return;
    if (p.tier_changed && p.new_tier) {
      await this.create({
        user_id: p.user_id,
        title_key: 'notif.tier_upgraded.title',
        body_key: 'notif.tier_upgraded.body',
        params: { tier: p.new_tier },
        type: NotificationType.PROMO,
        priority: NotificationPriority.HIGH,
        action: { route: '/loyalty/hub' },
      });
      return; // one meaningful notification beats two noisy ones
    }
    if (p.reason === 'challenge_completed') {
      await this.create({
        user_id: p.user_id,
        title_key: 'notif.challenge_completed.title',
        body_key: 'notif.challenge_completed.body',
        params: { points: p.points },
        type: NotificationType.PROMO,
        action: { route: '/loyalty/challenges' },
      });
    }
    // Routine per-action points are intentionally silent — the user sees them
    // in the loyalty hub; push-spamming every +10 would be terrible UX.
  }

  /** "Guaranteed appointment" credit: tell the patient in their own language. The text is stored as written (no key to translate). */
  @OnEvent('loyalty.appointment_delay_credit')
  async onAppointmentDelayCredit(p: { user_id?: string; points?: number; appointment_id?: string }) {
    if (!p?.user_id || !p.points) return;
    let locale: string | undefined;
    try {
      const u: any = await this.model.db.collection('users').findOne({ id: { $eq: String(p.user_id) } }, { projection: { _id: 0, locale: 1, language: 1 } });
      locale = u?.locale || u?.language;
    } catch { /* English */ }
    const text = delayCreditText(locale, p.points);
    await this.create({ user_id: p.user_id, title: text.title, body: text.body, type: NotificationType.PROMO, action: { route: '/loyalty/hub' }, params: { appointment_id: p.appointment_id, points: p.points } });
  }

  // ============ EPIC4/S20: AI scenarios ============
  @OnEvent('ai.triage_completed')
  async onAiTriageCompleted(p: any) {
    if (!p?.patient_id || p.patient_id === 'guest') return;
    if (p.urgency !== 'emergency' && p.urgency !== 'urgent') return; // only flag concerning triages
    await this.create({
      user_id: p.patient_id,
      title_key: p.urgency === 'emergency' ? 'notif.ai_triage_emergency.title' : 'notif.ai_triage_urgent.title',
      body_key: p.urgency === 'emergency' ? 'notif.ai_triage_emergency.body' : 'notif.ai_triage_urgent.body',
      type: NotificationType.ALERT,
      priority: p.urgency === 'emergency' ? NotificationPriority.CRITICAL : NotificationPriority.HIGH,
      action: { route: '/ai/symptom-timeline' },
    });
  }

  // ============ EPIC5/S3: Insurance decisions (approval / rejection) ============
  @OnEvent('insurance.decided')
  async onInsuranceDecided(p: any) {
    if (!p?.patient_id) return;
    // D-37: the request states are APPROVED_FULL / COPAY_PENDING / REJECTED (insurance-engine decide());
    // an approval must never be announced as a rejection, and the note opens the request itself.
    const approved = ['APPROVED_FULL', 'COPAY_PENDING', 'approved', 'partially_approved', 'partial_approval', 'APPROVED'].includes(p.state);
    await this.create({
      user_id: p.patient_id,
      title_key: approved ? 'notif.insurance_approved.title' : 'notif.insurance_rejected.title',
      body_key: approved ? 'notif.insurance_approved.body' : 'notif.insurance_rejected.body',
      params: approved && p.copay_amount != null ? { amount: p.copay_amount } : {},
      type: NotificationType.INFO,
      priority: NotificationPriority.HIGH,
      action: p.request_id ? { route: `/insurance/requests/${p.request_id}`, kind: 'insurance_request', id: p.request_id } : { route: '/insurance/hub' },
    });
  }

  // ============ EPIC5/S3: Finance — payout approved / refund rejected ============
  @OnEvent('finance.operation.executed')
  async onFinanceOperationExecuted(p: any) {
    const providerId = p?.payload?.provider_account_id || p?.payload?.provider_id;
    if (!providerId) return; // only provider-facing ops (payouts) notify here
    await this.create({
      user_id: providerId,
      title_key: 'notif.payout_approved.title',
      body_key: 'notif.payout_approved.body',
      params: p?.payload?.amount != null ? { amount: p.payload.amount } : {},
      type: NotificationType.INFO,
      priority: NotificationPriority.HIGH,
      action: { route: '/wallet/hub' },
    });
  }
  @OnEvent('finance.operation.rejected')
  async onFinanceOperationRejected(p: any) {
    const pid = p?.payload?.patient_id;
    if (!pid) return;
    await this.create({
      user_id: pid,
      title_key: 'notif.refund_rejected.title',
      body_key: 'notif.refund_rejected.body',
      type: NotificationType.INFO,
      priority: NotificationPriority.HIGH,
      action: { route: '/returns/hub' },
    });
  }

  // ============ EPIC5/S3: Payment received (in-app record; push already via push.module) ============
  @OnEvent('payment.completed')
  async onPaymentCompletedInApp(p: any) {
    if (!p?.patient_id) return;
    await this.create({
      user_id: p.patient_id,
      title_key: 'notif.payment_received.title',
      body_key: 'notif.payment_received.body',
      params: p.amount != null ? { amount: p.amount, ...(p.currency ? { currency: p.currency } : {}) } : {}, // EG-10: currency rides along for the template; legacy events unchanged
      type: NotificationType.INFO,
      // 416: the patient has no wallet; the row opens what was paid for (the apps translate these tracking routes).
      action: paidForRoute(p.booking_kind || p.kind, p.booking_id || p.id),
    });
  }
}

/** The tracking route of what a payment paid for, or the notifications inbox when the kind has no screen of its own. */
export function paidForRoute(kind: unknown, id: unknown): { route: string } {
  const ref = typeof id === 'string' && id ? encodeURIComponent(id) : '';
  const k = String(kind || '');
  if (ref && k === 'pharmacy') return { route: `/orders/${ref}` };
  if (ref && (k === 'consultation' || k === 'appointment' || k === 'doctor')) return { route: `/tracking/consultation/${ref}` };
  if (ref && (k === 'lab' || k === 'radiology' || k === 'nursing')) return { route: `/tracking/${k}/${ref}` };
  return { route: '/notifications' };
}
