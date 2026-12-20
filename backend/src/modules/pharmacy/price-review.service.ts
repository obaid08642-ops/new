import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { recordAudit } from '../../common/audit-record';
import { LedgerService } from '../finance-engine/finance-engine.module';
import { ProviderAdminService } from '../provider/services/provider-admin.service';
import { ProviderNotificationsService } from '../provider/services/provider-notifications.service';
import { ProviderNotificationType } from '../provider/schemas/requests.schema';
import { PRICE_REVIEWS, type PriceReviewAction } from './price-review';
import { ScheduledOnce } from '../../common/scheduled-once';

/**
 * Admin side of the price reviews (owner decision 2026-10-25). Every action needs a reason, is recorded on the row (admin_id, action, note,
 * acted_at) and in the audit trail, and works only on an OPEN review, once: the row is claimed first, so two admins cannot both act.
 *  - update the catalogue price to the offered one (audit-logged as the medicine's own `sfda_price_changed`),
 *  - dismiss (the price is justified),
 *  - act on the pharmacy: a warning (a notice in its app), a temporary suspension (until a date), a block, or a penalty (a ledger debit).
 */
@Injectable()
export class PharmacyPriceReviewService {
  private readonly ledger: LedgerService;
  private readonly logger = new Logger(PharmacyPriceReviewService.name);
  private lifting = false;

  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly providerAdmin: ProviderAdminService,
    private readonly providerNotifications: ProviderNotificationsService,
  ) {
    this.ledger = new LedgerService(conn);
  }

  private get col() { return this.conn.collection(PRICE_REVIEWS); }

  /** FP-A-43: the offer-level rows (one per offer) live in their own collection, written by PharmacyOfferService.reportPriceReview. */
  private get offerCol() { return this.conn.collection('pharmacy_price_reviews'); }

  async list(q: { status?: string; pharmacy_id?: string; min_percent?: string; page?: string; limit?: string }) {
    const filter: Record<string, unknown> = {};
    const status = q.status ?? 'open';
    if (status !== 'all') filter.status = status;
    if (q.pharmacy_id) filter.pharmacy_id = { $eq: String(q.pharmacy_id) };
    const min = Number(q.min_percent);
    if (Number.isFinite(min) && min > 0) filter.percent_above = { $gte: min };
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 25));
    const [rows, total] = await Promise.all([
      this.col.find(filter, { projection: { _id: 0 } }).sort({ created_at: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      this.col.countDocuments(filter),
    ]);
    return { items: await this.withPharmacyNames(rows), total, page, limit };
  }

  async get(id: string) {
    const row = await this.col.findOne({ id: { $eq: String(id) } }, { projection: { _id: 0 } });
    if (!row) throw new NotFoundException('price_review_not_found');
    const [one] = await this.withPharmacyNames([row]);
    // the same pharmacy and medicine in other reviews: what the admin weighs before acting
    const history = await this.col.find({ pharmacy_id: one.pharmacy_id, medicine_id: one.medicine_id, id: { $ne: one.id } }, { projection: { _id: 0, id: 1, status: 1, action: 1, percent_above: 1, offered_price: 1, created_at: 1 } }).sort({ created_at: -1 }).limit(10).toArray();
    return { ...one, history };
  }

  private async withPharmacyNames(rows: any[]) {
    const ids = [...new Set(rows.map((r) => r.pharmacy_id).filter((v) => typeof v === 'string' && v))];
    const profiles: any[] = ids.length
      ? await this.conn.collection('provider_profiles').find({ account_id: { $in: ids } }, { projection: { _id: 0, account_id: 1, display_name_ar: 1, display_name_en: 1, name_ar: 1, name_en: 1, business_name: 1, legal_name: 1 } }).toArray()
      : [];
    const names = new Map(profiles.map((p) => {
      const registered = p.business_name || p.legal_name || null;
      return [p.account_id, { pharmacy_name_ar: p.display_name_ar || p.name_ar || registered || null, pharmacy_name_en: p.display_name_en || p.name_en || registered || null }];
    }));
    return rows.map((r) => ({ ...r, ...(names.get(r.pharmacy_id) ?? { pharmacy_name_ar: null, pharmacy_name_en: null }) }));
  }

  /** Claims an open review for an admin's decision; 404 when it does not exist, 409 when it was already decided. */
  private async claim(id: string, admin: any, action: PriceReviewAction, status: 'catalogue_updated' | 'pharmacy_actioned' | 'dismissed', note: string, extra: Record<string, unknown> = {}) {
    const now = new Date();
    const res: any = await this.col.findOneAndUpdate(
      { id: { $eq: String(id) }, status: 'open' },
      { $set: { status, action, note: note.trim(), admin_id: admin?.id ?? null, acted_at: now, updated_at: now, ...extra } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    const row = res?.value ?? res;
    if (!row?.id) throw await this.notOpen(id);
    return row;
  }

  /** Why a review cannot be decided now: it does not exist (404) or somebody already decided it (409). */
  private async notOpen(id: string): Promise<Error> {
    const exists = await this.col.countDocuments({ id: { $eq: String(id) } });
    return exists ? new ConflictException('price_review_already_decided') : new NotFoundException('price_review_not_found');
  }

  /** Gives the review back when what the decision needed to do failed, so the admin can try again. */
  private async release(id: string) {
    await this.col.updateOne({ id: { $eq: String(id) } }, { $set: { status: 'open', action: null, note: null, admin_id: null, acted_at: null, updated_at: new Date() } });
  }

  private async audit(admin: any, row: any, action: PriceReviewAction, changes?: Record<string, unknown>) {
    await recordAudit(this.conn, {
      action: `pharmacy.price_review.${action}`, user_id: admin?.id, role: 'admin', resource_kind: 'pharmacy_price_review', resource_id: row.id,
      reason: row.note, severity: action === 'block' || action === 'suspend_temporary' || action === 'penalty' ? 'warn' : 'info',
      details: { pharmacy_id: row.pharmacy_id, medicine_id: row.medicine_id, catalogue_price: row.catalogue_price, offered_price: row.offered_price, percent_above: row.percent_above, ...(changes ?? {}) },
    });
  }

  async updateCatalogue(admin: any, id: string, note: string) {
    const current: any = await this.col.findOne({ id: { $eq: String(id) }, status: 'open' }, { projection: { _id: 0 } });
    if (!current) throw await this.notOpen(id);
    if (!current.medicine_id) throw new BadRequestException('price_review_line_has_no_catalogue_item');
    const med: any = await this.conn.collection('medicines').findOne({ id: { $eq: String(current.medicine_id) }, is_deleted: { $ne: true } }, { projection: { _id: 0, id: 1, sfda_price: 1 } });
    if (!med) throw new NotFoundException('catalogue_item_not_found');
    const next = Number(current.offered_price);
    if (!Number.isFinite(next) || next <= 0) throw new BadRequestException('invalid_offered_price');
    const row = await this.claim(id, admin, 'catalogue_updated', 'catalogue_updated', note);
    try {
      await this.conn.collection('medicines').updateOne({ id: med.id }, { $set: { sfda_price: next, sfda_price_source: `price review ${row.id} by admin ${admin?.id ?? ''}`.trim(), sfda_price_updated_at: new Date() } });
    } catch (e) { await this.release(id); throw e; }
    await recordAudit(this.conn, { action: 'medicine.sfda_price_changed', user_id: admin?.id, role: 'admin', resource_kind: 'medicine', resource_id: med.id, reason: row.note, changes: { before: { sfda_price: med.sfda_price ?? null }, after: { sfda_price: next } }, details: { price_review_id: row.id } });
    await this.audit(admin, row, 'catalogue_updated', { before_sfda_price: med.sfda_price ?? null, after_sfda_price: next });
    return row;
  }

  async dismiss(admin: any, id: string, note: string) {
    const row = await this.claim(id, admin, 'dismissed', 'dismissed', note);
    await this.audit(admin, row, 'dismissed');
    return row;
  }

  private async notifyPharmacy(row: any, titleAr: string, titleEn: string, bodyAr: string, bodyEn: string) {
    await this.providerNotifications.createSystem(row.pharmacy_id, {
      type: ProviderNotificationType.ADMIN_MESSAGE, title_ar: titleAr, title_en: titleEn, body_ar: bodyAr, body_en: bodyEn, related_id: row.id, related_type: 'pharmacy_price_review',
    });
  }

  async warn(admin: any, id: string, note: string) {
    const row = await this.claim(id, admin, 'warning', 'pharmacy_actioned', note);
    try {
      await this.notifyPharmacy(row, 'تحذير بشأن سعر عرض', 'Warning about an offer price',
        `سعر ${row.name_ar || 'صنف'} في عرضك أعلى ${row.percent_above}% من سعر الكتالوج. ${row.note}`,
        `Your price for ${row.name_en || row.name_ar || 'an item'} is ${row.percent_above}% above the catalogue price. ${row.note}`);
    } catch (e) { await this.release(id); throw e; }
    await this.audit(admin, row, 'warning');
    return row;
  }

  async suspend(admin: any, id: string, note: string, until: string) {
    const end = new Date(until);
    if (Number.isNaN(end.getTime()) || end.getTime() <= Date.now()) throw new BadRequestException('suspension_end_must_be_in_the_future');
    const row = await this.claim(id, admin, 'suspend_temporary', 'pharmacy_actioned', note, { suspended_until: end });
    try {
      await this.providerAdmin.suspend(admin, row.pharmacy_id, { reason: `price review ${row.id}: ${row.note} (until ${end.toISOString()})` });
    } catch (e) { await this.release(id); throw e; }
    await this.audit(admin, row, 'suspend_temporary', { suspended_until: end.toISOString() });
    return row;
  }

  /**
   * A temporary suspension ends by itself at `suspended_until`: every 10 minutes the pharmacy of each expired suspension is reactivated and
   * the pharmacy is told. The row is claimed first (`lifted_at`), so two instances never lift it twice; the lift is skipped, with the reason on the row,
   * when the pharmacy is no longer suspended (an admin already acted), is blocked by a price review, or has a LATER temporary suspension still running.
   * A failed reactivation (for example the licence check) gives the claim back and is retried on the next run.
   */
  @Cron('*/10 * * * *', { timeZone: 'UTC' })
  @ScheduledOnce()
  async liftExpiredSuspensions(now: Date = new Date()): Promise<{ lifted: number; skipped: number; failed: number }> {
    const out = { lifted: 0, skipped: 0, failed: 0 };
    if (this.lifting) return out;
    this.lifting = true;
    try {
      const due: any[] = await this.col.find({ action: 'suspend_temporary', status: 'pharmacy_actioned', suspended_until: { $lte: now }, lifted_at: { $exists: false } }, { projection: { _id: 0 } }).limit(50).toArray();
      for (const candidate of due) {
        const claimed: any = await this.col.findOneAndUpdate({ id: { $eq: candidate.id }, lifted_at: { $exists: false } }, { $set: { lifted_at: now, lifted_state: 'lifting' } }, { returnDocument: 'after', projection: { _id: 0 } });
        const row = claimed?.value ?? claimed;
        if (!row?.id) continue;
        try {
          const skip = await this.liftBlocker(row, now);
          if (skip) {
            await this.col.updateOne({ id: row.id }, { $set: { lifted_state: `skipped:${skip}`, updated_at: now } });
            out.skipped += 1;
            continue;
          }
          const system = { id: 'system', role: 'admin' };
          await this.providerAdmin.reactivate(system, row.pharmacy_id, { reason: `price review ${row.id}: temporary suspension ended` });
          await this.col.updateOne({ id: row.id }, { $set: { lifted_state: 'lifted', updated_at: now } });
          await this.audit(system, row, 'suspension_lifted', { suspended_until: new Date(row.suspended_until).toISOString() });
          await this.notifyPharmacy(row, 'انتهى تعليق حسابك', 'Your suspension has ended', 'انتهت مدة تعليق حساب الصيدلية وأُعيد تفعيله.', 'The suspension of your pharmacy account has ended and it is active again.').catch(() => undefined);
          out.lifted += 1;
        } catch (e: any) {
          // give the claim back: the next run tries again
          await this.col.updateOne({ id: row.id }, { $unset: { lifted_at: '', lifted_state: '' } });
          this.logger.error(`suspension_lift_failed review=${row.id}: ${e?.message}`);
          out.failed += 1;
        }
      }
    } finally {
      this.lifting = false;
    }
    return out;
  }

  /** Why the lift must not happen (null = lift it). */
  private async liftBlocker(row: any, now: Date): Promise<string | null> {
    const account: any = await this.conn.collection('provider_accounts').findOne({ id: { $eq: String(row.pharmacy_id) } }, { projection: { _id: 0, status: 1 } });
    if (!account) return 'pharmacy_not_found';
    if (String(account.status) !== 'suspended') return 'not_suspended';
    const blocked = await this.conn.collection('provider_profiles').countDocuments({ account_id: { $eq: String(row.pharmacy_id) }, blocked_by_price_review: { $exists: true, $ne: null } });
    if (blocked) return 'blocked_by_price_review';
    const later = await this.col.countDocuments({ pharmacy_id: { $eq: String(row.pharmacy_id) }, id: { $ne: row.id }, action: 'suspend_temporary', status: 'pharmacy_actioned', suspended_until: { $gt: now } });
    return later ? 'later_suspension_running' : null;
  }

  async block(admin: any, id: string, note: string) {
    const row = await this.claim(id, admin, 'block', 'pharmacy_actioned', note);
    try {
      await this.providerAdmin.suspend(admin, row.pharmacy_id, { reason: `price review ${row.id}: blocked: ${row.note}` });
      await this.conn.collection('provider_profiles').updateMany({ account_id: row.pharmacy_id }, { $set: { blocked_by_price_review: row.id } });
    } catch (e) { await this.release(id); throw e; }
    await this.audit(admin, row, 'block');
    return row;
  }

  async penalty(admin: any, id: string, note: string, amount: number) {
    const row = await this.claim(id, admin, 'penalty', 'pharmacy_actioned', note, { penalty_amount_sar: amount });
    try {
      if (!(await this.ledger.exists('provider_debit', 'price_review', row.id))) {
        await this.ledger.append({
          type: 'provider_debit', amount, provider_account_id: row.pharmacy_id, ref_type: 'price_review', ref_id: row.id, order_id: row.order_id,
          description: `Price review penalty: ${row.note}`, actor_id: admin?.id,
        });
      }
      await this.notifyPharmacy(row, 'غرامة بشأن سعر عرض', 'Penalty for an offer price', `خُصمت ${amount} ر.س بسبب سعر أعلى من الكتالوج. ${row.note}`, `${amount} SAR was deducted for a price above the catalogue. ${row.note}`).catch(() => undefined);
    } catch (e) { await this.release(id); throw e; }
    await this.audit(admin, row, 'penalty', { amount_sar: amount });
    return row;
  }

  /**
   * FP-A-43: the offer-level queue, ported unchanged from the retired AdminPharmacyController.priceReview
   * (GET /admin/pharmacy/price-review). One row per offer in `pharmacy_price_reviews`; the row's lines are the ones that
   * map to no catalogue item (`not_verified`) — plus, on rows written before the 2026-10-25 split, lines above the
   * catalogue price. The pharmacy name and each line's catalogue match are enriched exactly as before.
   */
  async listOfferReviews(q: { status?: string; reason?: string; order_id?: string; page?: string; limit?: string }) {
    const col = this.offerCol;
    const filter: any = { status: q?.status === 'closed' ? 'closed' : 'open' };
    if (typeof q?.order_id === 'string' && q.order_id) filter.order_id = { $eq: q.order_id };
    if (q?.reason === 'price_above_catalogue' || q?.reason === 'not_verified') filter['lines.reason'] = q.reason;
    const page = Math.max(1, Number(q?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(q?.limit) || 25));
    const [rows, total] = await Promise.all([
      col.find(filter, { projection: { _id: 0 } }).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      col.countDocuments(filter),
    ]);
    // The admin queue (medicines-catalog "items to review") shows which pharmacy priced each line.
    const ids = [...new Set(rows.map((r: any) => r.pharmacy_account_id).filter((v: unknown): v is string => typeof v === 'string' && v.length > 0))];
    const profiles: any[] = ids.length
      ? await this.conn.collection('provider_profiles')
        .find({ account_id: { $in: ids } }, { projection: { _id: 0, account_id: 1, display_name_ar: 1, display_name_en: 1, name_ar: 1, name_en: 1, business_name: 1, legal_name: 1 } })
        .toArray()
      : [];
    const names = new Map(profiles.map((p) => {
      const registered = p.business_name || p.legal_name || null;
      const ar = p.display_name_ar || p.name_ar || registered;
      const en = p.display_name_en || p.name_en || registered;
      return [p.account_id, { pharmacy_name_ar: ar || en || null, pharmacy_name_en: en || ar || null }];
    }));
    // A `not_verified` line either matches no catalogue item (the admin can create one from it) or matches an item
    // that has no reference price yet (sfda_price): say which, so the queue offers "create" only for the first.
    const lineKeys = rows.flatMap((r: any) => (Array.isArray(r.lines) ? r.lines : []).flatMap((l: any) => [l.medicine_id, l.sku]))
      .filter((v: unknown) => (typeof v === 'string' && v.length > 0) || typeof v === 'number').map((v: unknown) => String(v));
    const keys = [...new Set(lineKeys)];
    const meds: any[] = keys.length
      ? await this.conn.collection('medicines')
        .find({ is_deleted: { $ne: true }, $or: [{ id: { $in: keys } }, { sku: { $in: [...keys, ...keys.filter((k) => /^\d+$/.test(k)).map(Number)] } }] }, { projection: { _id: 0, id: 1, sku: 1 } })
        .toArray()
      : [];
    const byKey = new Map<string, string>();
    for (const m of meds) {
      byKey.set(String(m.id), m.id);
      if (m.sku !== undefined && m.sku !== null) byKey.set(String(m.sku), m.id);
    }
    const items = rows.map((r: any) => ({
      ...r,
      ...(names.get(r.pharmacy_account_id) ?? { pharmacy_name_ar: null, pharmacy_name_en: null }),
      lines: (Array.isArray(r.lines) ? r.lines : []).map((l: any) => ({
        ...l,
        catalogue_item_id: (l.medicine_id && byKey.get(String(l.medicine_id))) || (l.sku !== null && l.sku !== undefined ? byKey.get(String(l.sku)) : undefined) || null,
      })),
    }));
    return { items, total, page, limit };
  }

  /**
   * FP-A-43: closes an open offer-level review, ported unchanged from the retired
   * AdminPharmacyController.resolvePriceReview (POST /admin/pharmacy/price-review/:id/resolve): who, when, how and the
   * note stay on the row, and the admin notice for the offer is marked read.
   */
  async resolveOfferReview(admin: any, id: string, body: { resolution: 'catalogue_updated' | 'price_confirmed'; note?: string }) {
    const col = this.offerCol;
    const now = new Date();
    const res: any = await col.findOneAndUpdate(
      { id: { $eq: String(id) }, status: 'open' },
      { $set: { status: 'closed', resolution: body.resolution, resolution_note: body.note?.trim() || null, resolved_by: admin?.id ?? null, resolved_at: now, updatedAt: now } },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    const row = res?.value ?? res;
    if (!row?.id) {
      const exists = await col.countDocuments({ id: { $eq: String(id) } });
      throw exists ? new BadRequestException('price_review_already_closed') : new NotFoundException('price_review_not_found');
    }
    await this.conn.collection('notifications').updateMany({ role: 'admin', type: 'pharmacy_price_review', 'body.review_id': row.id }, { $set: { read: true, read_at: now } });
    return row;
  }
}
