import { revealHealthDocs } from '../../common/health-fields';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  GoneException,
  HttpException,
  ServiceUnavailableException,
  Inject,
  Optional,
} from '@nestjs/common';
import { randomInt } from 'crypto';
import { Model, Connection } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectConnection } from '@nestjs/mongoose';
import { buildDependant, MAX_DEPENDANTS, shapeDependant } from './dependants';
import { FamilyGroupRepository } from "./repositories/familygroup.repository";
import { SharedCalendarEventRepository } from "./repositories/sharedcalendarevent.repository";
import { FamilyPermissionRequestRepository } from "./repositories/familypermissionrequest.repository";

/** Permission keys a family member can hold — matches the patient app's matrix. */
const ALLOWED_MEMBER_PERMISSIONS = [
  'vitals', 'meds', 'reports', 'appointments', 'booking',
  'pharmacy', 'payment', 'location', 'emergency', 'view_health', 'book_for',
];

/** Legacy grant aliases (698): expanded to canonical keys on write. */
const PERMISSION_ALIASES: Record<string, string[]> = {
  // view_health covered medicines too (missed-dose alerts read 'meds'), so the alias keeps it.
  view_health: ['vitals', 'meds', 'reports'],
  view_prescriptions: ['meds'],
};

/** Relation codes a member can carry (687) — free-text relation stays as display fallback. */
const RELATION_CODES = ['spouse', 'parent', 'child', 'sibling', 'grandparent', 'grandchild', 'caregiver', 'other'];

function assertRelationCode(relationCode: unknown): string | null {
  if (relationCode === undefined || relationCode === null || relationCode === '') return null;
  if (typeof relationCode !== 'string' || !RELATION_CODES.includes(relationCode)) {
    throw new BadRequestException('relation_invalid');
  }
  return relationCode;
}

function canonicalPermissions(permissions: string[]): string[] {
  const out: string[] = [];
  for (const p of Array.isArray(permissions) ? permissions : []) {
    for (const key of PERMISSION_ALIASES[p] || [p]) {
      if (ALLOWED_MEMBER_PERMISSIONS.includes(key) && !out.includes(key)) out.push(key);
    }
  }
  return out;
}

/** Journeys 68: a member's doses of the last seven days, newest first, with the taken and missed counts. */
export function doseWeek(log: unknown, now = Date.now()): { doses: Array<{ at: string; status: string; time_key?: string }>; taken_7d: number; missed_7d: number } {
  const since = now - 7 * 24 * 60 * 60 * 1000;
  const doses = (Array.isArray(log) ? log : [])
    .map((e: any) => ({ at: new Date(e?.at), status: String(e?.status || ''), time_key: typeof e?.time_key === 'string' ? e.time_key : undefined }))
    .filter((e) => !Number.isNaN(e.at.getTime()) && e.at.getTime() >= since && ['taken', 'skipped', 'missed'].includes(e.status))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
  return {
    doses: doses.slice(0, 30).map((e) => ({ at: e.at.toISOString(), status: e.status, ...(e.time_key ? { time_key: e.time_key } : {}) })),
    taken_7d: doses.filter((e) => e.status === 'taken').length,
    missed_7d: doses.filter((e) => e.status === 'missed').length,
  };
}

@Injectable()
export class FamilyService {
  constructor(
    @InjectConnection() private connection: Connection,
    @Inject('FamilyGroupRepository') private groupM: FamilyGroupRepository,
    @Inject('SharedCalendarEventRepository') private calendarM: SharedCalendarEventRepository,
    @Inject('FamilyPermissionRequestRepository') private permReqM: FamilyPermissionRequestRepository,
    @Optional() @Inject('NOTIFICATION_SERVICE') private notificationSvc?: any,
    @Optional() private eventEmitter?: EventEmitter2,
  ) {}

  // ── helpers ────────────────────────────────────────────────────────────────

  private generateInviteCode(): string {
    // F-09: was Math.random() over 6 base-36 chars (~31 bits, brute-forceable
    // against an unthrottled join). Now 10 chars from an unambiguous 30-symbol
    // alphabet drawn with crypto randomInt (~49 bits).
    const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 10; i++) code += ALPHABET[randomInt(ALPHABET.length)];
    return code;
  }

  /** F-09: per-user failed-join lockout store. Accessed defensively — unit doubles
   * fake the connection without .db; wherever the connection exposes collections
   * (production always) the counter engages. The route throttle and the strong
   * code above are the primary controls and stand regardless. */
  private joinAttemptsCollection(): any | null {
    try {
      return (this.connection as any)?.db?.collection?.('family_join_attempts') ?? null;
    } catch { return null; }
  }

  private async assertJoinNotLockedOut(userId: string) {
    const coll = this.joinAttemptsCollection();
    if (!coll) return;
    try {
      const doc: any = await coll.findOne({ user_id: userId });
      const fresh = doc?.window_start && Date.now() - new Date(doc.window_start).getTime() < 15 * 60 * 1000;
      if (fresh && (doc.fails ?? 0) >= 10) throw new HttpException('too_many_attempts', 429);
    } catch (e) { if (e instanceof HttpException) throw e; }
  }

  private async recordFailedJoin(userId: string) {
    const coll = this.joinAttemptsCollection();
    if (!coll) return;
    try {
      const doc: any = await coll.findOne({ user_id: userId });
      const fresh = doc?.window_start && Date.now() - new Date(doc.window_start).getTime() < 15 * 60 * 1000;
      if (fresh) await coll.updateOne({ user_id: userId }, { $inc: { fails: 1 } });
      else await coll.updateOne({ user_id: userId }, { $set: { fails: 1, window_start: new Date() } }, { upsert: true });
    } catch { /* the counter must never break the join path */ }
  }

  private async clearFailedJoins(userId: string) {
    const coll = this.joinAttemptsCollection();
    if (!coll) return;
    try { await coll.deleteOne({ user_id: userId }); } catch { /* best-effort cleanup */ }
  }

  private async findGroupByOwnerOrMember(userId: string) {
    return this.groupM.findOne({
      is_deleted: { $ne: true },
      $or: [
        { owner_id: userId },
        { 'members.user_id': userId },
      ],
    }).lean();
  }

  private hasPermission(group: any, requesterId: string, permission: string): boolean {
    if (group.owner_id === requesterId) return true;
    const member = group.members?.find((m: any) => m.user_id === requesterId);
    return member?.permissions?.includes(permission) ?? false;
  }

  // ── Group Management ───────────────────────────────────────────────────────

  async createGroup(userId: string, name: string) {
    const existing = await this.findGroupByOwnerOrMember(userId);
    if (existing) {
      throw new BadRequestException('User already belongs to a family group');
    }
    const group = await this.groupM.create({
      id: uuidv4(),
      owner_id: userId,
      name,
      members: [{ user_id: userId, role: 'owner', permissions: ['*'], joined_at: new Date() }],
    });
    return { ok: true, group_id: group.id, name };
  }

  async getMyGroup(userId: string) {
    const group: any = await this.findGroupByOwnerOrMember(userId);
    if (!group) throw new NotFoundException('No family group found');
    // journeys 67: what the viewer may do for the others (the website's "for whom" on a new reminder reads it)
    const plain = typeof group.toObject === 'function' ? group.toObject() : group;
    const mine = (plain.members || []).find((m: any) => m.user_id === userId);
    const isOwner = plain.owner_id === userId;
    const permissions: string[] = isOwner ? ['*'] : (Array.isArray(mine?.permissions) ? mine.permissions : []);
    const manageMeds = isOwner || permissions.some((p) => p === '*' || p === 'meds' || p === 'view_health');
    return { ...plain, viewer: { user_id: userId, is_owner: isOwner, can_manage_meds: manageMeds } };
  }

  async generateInvite(userId: string) {
    const group = await this.groupM.findOne({ owner_id: userId, is_deleted: { $ne: true } }).lean();
    if (!group) throw new ForbiddenException('You must be the group owner');
    const code = this.generateInviteCode();
    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
    await this.groupM.updateOne({ id: (group as any).id }, { invite_code: code, invite_expires_at: expires });
    return { invite_code: code, expires_at: expires };
  }

  /** Contract DTO never reveals a join code. Delivery must be available or fail closed. */
  async sendInvite(userId: string, channel: string, target: string) {
    if (channel !== 'email') throw new BadRequestException('invalid_invite_channel');
    const destination = String(target || '').trim();
    if (!destination || destination.length > 254) throw new BadRequestException('invalid_invite_target');
    const generated = await this.generateInvite(userId);
    if (!this.notificationSvc?.send) {
      throw new ServiceUnavailableException('family_invite_delivery_unavailable');
    }
    await this.notificationSvc.send({
      channel,
      target: destination,
      template: 'family_invite',
      variables: { invite_code: generated.invite_code, expires_in: 86400 },
    });
    return { invite_sent: true, expires_in: 86400 };
  }

  async listMembersContract(userId: string) {
    const members = await this.listMembers(userId);
    return {
      members: members.map((member: any) => ({
        display_name: member.display_name || null,
        role: member.role,
        joined_at: member.joined_at || null,
      })),
    };
  }

  async joinGroup(userId: string, inviteCode: string, displayName?: string, relation?: string, relationCode?: string) {
    // F-09: locked-out users are refused before any code lookup.
    await this.assertJoinNotLockedOut(userId);
    const group = await this.groupM.findOne({
      invite_code: String(inviteCode || '').trim(),
      is_deleted: { $ne: true },
    }).lean();
    if (!group) {
      await this.recordFailedJoin(userId);
      throw new BadRequestException('invalid_invite_code');
    }
    if (!(group as any).invite_expires_at || new Date((group as any).invite_expires_at).getTime() <= Date.now()) {
      throw new GoneException('invite_expired');
    }
    const alreadyMember = (group as any).members?.some((m: any) => m.user_id === userId);
    if (alreadyMember) throw new ConflictException('already_member');
    const code = assertRelationCode(relationCode);
    await this.groupM.updateOne(
      { id: (group as any).id },
      {
        $push: {
          members: {
            user_id: userId,
            role: 'member',
            permissions: [],
            joined_at: new Date(),
            display_name: displayName,
            relation: relation?.trim()?.slice(0, 40) || null,
            relation_code: code,
          },
        },
      },
    );
    // F-09: a successful join resets the failure counter.
    await this.clearFailedJoins(userId);
    // Notify owner
    this.emitEvent('family.invite_accepted', { group_id: (group as any).id, owner_id: (group as any).owner_id, new_member_id: userId });
    return { ok: true, group_id: (group as any).id };
  }

  async removeMember(ownerId: string, targetUserId: string) {
    const group = await this.groupM.findOne({ owner_id: ownerId, is_deleted: { $ne: true } }).lean();
    if (!group) throw new ForbiddenException('Only the group owner can remove members');
    if (targetUserId === ownerId) throw new BadRequestException('Owner cannot remove themselves');
    await this.groupM.updateOne(
      { id: (group as any).id },
      { $pull: { members: { user_id: targetUserId } } },
    );
    return { ok: true };
  }

  async listMembers(userId: string) {
    const group = await this.findGroupByOwnerOrMember(userId);
    if (!group) throw new NotFoundException('No family group found');
    const members = ((group as any).members ?? []) as any[];
    // 702: backfill a missing display_name from the user profile.
    try {
      const missing = members.filter((m: any) => !m?.display_name && m?.user_id);
      if (missing.length) {
        const users: any[] = await (this.connection as any)?.db?.collection?.('users')
          ?.find({ id: { $in: missing.map((m: any) => m.user_id) } }, { projection: { _id: 0, id: 1, full_name: 1 } })
          ?.toArray?.() ?? [];
        const byId = new Map(users.map((u: any) => [u.id, u.full_name || null]));
        for (const m of missing) m.display_name = byId.get(m.user_id) ?? null;
      }
    } catch {
      // Unit doubles without collections keep the raw members.
    }
    return members;
  }

  async getMemberHealth(requesterId: string, targetMemberId: string) {
    const group = await this.findGroupByOwnerOrMember(requesterId);
    if (!group) throw new NotFoundException('Not part of a family group');
    // The target must belong to the requester's own group (as in getMemberRecords);
    // owning *a* group is not permission to read any patient's medical profile.
    const inGroup = (group as any).owner_id === targetMemberId
      || (group as any).members?.some((m: any) => m.user_id === targetMemberId);
    if (!inGroup) throw new NotFoundException('Member not found in your family group');
    // Accept the granular permission keys the patient app actually grants
    // (vitals/meds/reports/appointments/emergency) plus legacy view_health.
    const HEALTH_KEYS = ['view_health', 'vitals', 'meds', 'reports', 'appointments', 'emergency'];
    const canView = HEALTH_KEYS.some((k) => this.hasPermission(group, requesterId, k));
    if (!canView) throw new ForbiddenException('You do not have permission to view this member\'s health data');
    // MedicalProfile is keyed by patient_id (not user_id)
    const profile: any = await this.connection.model('MedicalProfile').findOne({ patient_id: targetMemberId }).lean();
    if (!profile) return profile;
    // F-10: holding ONE granular key must not unlock the entire profile. Only
    // view_health (and the group owner, who holds every key by construction)
    // returns the full document; otherwise return just the fields the held keys
    // cover. reports/appointments entitle no profile fields on their own — those
    // sections are served by getMemberRecords.
    if (this.hasPermission(group, requesterId, 'view_health')) return profile;
    const FIELD_MAP: Record<string, string[]> = {
      vitals: ['height_cm', 'weight_kg'],
      meds: ['long_term_medications'],
      emergency: ['blood_type', 'allergies', 'chronic_diseases', 'emergency_contact'],
      reports: [],
      appointments: [],
    };
    const picked: any = { patient_id: profile.patient_id };
    if (profile.id !== undefined) picked.id = profile.id;
    if (profile._id !== undefined) picked._id = profile._id;
    for (const [key, fields] of Object.entries(FIELD_MAP)) {
      if (!this.hasPermission(group, requesterId, key)) continue;
      for (const f of fields) if (profile[f] !== undefined) picked[f] = profile[f];
    }
    return picked;
  }

  /**
   * GET /family/member-records/:userId — granular, permission-filtered record
   * bundle. Each section is present ONLY when the requester holds the matching
   * permission; nothing is fabricated for missing sections.
   */
  async getMemberRecords(requesterId: string, targetMemberId: string) {
    const group = await this.findGroupByOwnerOrMember(requesterId);
    if (!group) throw new NotFoundException('Not part of a family group');
    const isMember = (group as any).members?.some((m: any) => m.user_id === targetMemberId);
    if (!isMember) throw new NotFoundException('Member not found in your family group');

    const can = (key: string) => this.hasPermission(group, requesterId, key);
    const out: any = { user_id: targetMemberId, granted: (group as any).members?.find((m: any) => m.user_id === requesterId)?.permissions ?? (group.owner_id === requesterId ? ['*'] : []) };

    const jobs: Promise<void>[] = [];

    if (can('vitals')) {
      jobs.push(this.connection.db.collection('vitalreadings')
        .find({ patient_id: targetMemberId }, { projection: { _id: 0, id: 1, type: 1, value: 1, unit: 1, measured_at: 1, context: 1 } })
        .sort({ measured_at: -1 }).limit(50).toArray()
        .then((r) => { out.vitals = r; }).catch(() => { out.vitals = []; }));
    }
    if (can('meds')) {
      jobs.push(Promise.all([
        this.connection.db.collection('medicationreminders')
          .find({ patient_id: targetMemberId, active: true }, { projection: { _id: 0, id: 1, medicine_name_ar: 1, medicine_name_en: 1, dose: 1, frequency: 1, times: 1, chronic: 1, log: 1 } })
          .sort({ createdAt: -1 }).limit(30).toArray()
          // journeys 68: the doses of the last seven days (taken, skipped, missed) instead of the full log
          .then((rows: any[]) => rows.map(({ log, ...r }) => ({ ...r, ...doseWeek(log) })))
          .catch(() => []),
        this.connection.db.collection('prescriptions')
          .find({ patient_id: targetMemberId, state: { $nin: ['DISPENSED', 'ARCHIVED'] } }, { projection: { _id: 0, id: 1, items: 1, state: 1, createdAt: 1, doctor_name: 1 } })
          .sort({ createdAt: -1 }).limit(30).toArray().then((r: any[]) => revealHealthDocs('prescriptions', r)).catch(() => []),
      ]).then(([reminders, prescriptions]) => { out.meds = reminders; out.prescriptions = prescriptions; }));
    }
    if (can('reports')) {
      jobs.push(Promise.all([
        this.connection.db.collection('labbookings')
          .find({ patient_id: targetMemberId }, { projection: { _id: 0, id: 1, tests: 1, status: 1, createdAt: 1, results: 1 } })
          .sort({ createdAt: -1 }).limit(20).toArray().catch(() => []),
        this.connection.db.collection('radiologybookings')
          .find({ patient_id: targetMemberId }, { projection: { _id: 0, id: 1, exam_type: 1, status: 1, createdAt: 1, report_status: 1 } })
          .sort({ createdAt: -1 }).limit(20).toArray().catch(() => []),
      ]).then(([labs, rads]) => { out.reports = { lab: labs, radiology: rads }; }));
    }
    if (can('appointments')) {
      jobs.push(this.connection.db.collection('appointments')
        .find({ patient_id: targetMemberId }, { projection: { _id: 0, id: 1, doctor_name: 1, specialty: 1, scheduled_at: 1, status: 1, type: 1 } })
        .sort({ scheduled_at: -1 }).limit(30).toArray()
        .then((r) => {
          out.appointments = r;
          const now = new Date();
          out.next_appointment = r.find((a: any) => a.scheduled_at && new Date(a.scheduled_at) > now && !['cancelled', 'CANCELLED', 'completed', 'COMPLETED'].includes(a.status)) || null;
        }).catch(() => { out.appointments = []; out.next_appointment = null; }));
    }
    if (can('emergency')) {
      jobs.push(this.connection.model('MedicalProfile').findOne({ patient_id: targetMemberId })
        .select('blood_type allergies chronic_diseases emergency_contact -_id').lean()
        .then((r) => { out.emergency_card = r || null; }).catch(() => { out.emergency_card = null; }));
    }

    if (jobs.length === 0) {
      throw new ForbiddenException('You do not have permission to view this member\'s records');
    }
    // Profile basics (age/gender/blood type) ride along with any health grant
    jobs.push(this.connection.model('MedicalProfile').findOne({ patient_id: targetMemberId })
      .select('birth_date gender blood_type -_id').lean()
      .then((r) => { out.profile = r || null; }).catch(() => { out.profile = null; }));
    await Promise.all(jobs);
    return out;
  }

  // ── Dependants (PT-03): people with no account, managed by their guardian ─────────────────────────────
  private dependants() { return this.connection.collection('family_members'); }

  async addDependant(guardianId: string, body: any) {
    const doc = buildDependant(guardianId, body);
    const count = await this.dependants().countDocuments({ owner_id: guardianId, is_deleted: { $ne: true } });
    if (count >= MAX_DEPENDANTS) throw new BadRequestException('dependants_limit_reached');
    await this.dependants().insertOne(doc as any);
    return shapeDependant(doc);
  }

  async listDependants(guardianId: string) {
    const rows = await this.dependants().find({ owner_id: guardianId, is_deleted: { $ne: true } }, { projection: { _id: 0 } }).sort({ createdAt: 1 }).toArray();
    return rows.map((r: any) => shapeDependant(r));
  }

  async removeDependant(guardianId: string, id: string) {
    const r = await this.dependants().updateOne({ id: { $eq: String(id) }, owner_id: guardianId, is_deleted: { $ne: true } }, { $set: { is_deleted: true, deleted_at: new Date() } });
    if (!r.matchedCount) throw new NotFoundException('dependant_not_found');
    return { success: true };
  }

  /** Owner sets a member's relationship label (parent/spouse/child/caregiver/…) */
  async updateMemberRelation(ownerId: string, targetUserId: string, relation?: string, relationCode?: string) {
    if (!relation?.trim() && relationCode === undefined) throw new BadRequestException('relation is required');
    const code = assertRelationCode(relationCode);
    const group = await this.groupM.findOne({ owner_id: ownerId, is_deleted: { $ne: true } }).lean();
    if (!group) throw new ForbiddenException('Only the group owner can edit members');
    const set: any = {};
    if (relation?.trim()) set['members.$.relation'] = relation.trim().slice(0, 40);
    if (code !== null || relationCode !== undefined) set['members.$.relation_code'] = code;
    const res = await this.groupM.updateOne(
      { id: (group as any).id, 'members.user_id': targetUserId },
      { $set: set },
    );
    const matched = (res as any)?.matchedCount ?? (res as any)?.nMatched;
    if (matched === 0) throw new NotFoundException('Member not found');
    return { ok: true };
  }

  /**
   * Owner replaces a member's permission set (grant AND revoke in one call).
   * Unknown keys are discarded — only the allow-list is ever stored.
   */
  async setMemberPermissions(ownerId: string, targetUserId: string, permissions: string[]) {
    const group = await this.groupM.findOne({ owner_id: ownerId, is_deleted: { $ne: true } }).lean();
    if (!group) throw new ForbiddenException('Only the group owner can edit permissions');
    if (targetUserId === ownerId) throw new BadRequestException('Owner permissions cannot be modified');
    const clean = canonicalPermissions(permissions);
    const res = await this.groupM.updateOne(
      { id: (group as any).id, 'members.user_id': targetUserId },
      { $set: { 'members.$.permissions': clean } },
    );
    const matched = (res as any)?.matchedCount ?? (res as any)?.nMatched;
    if (matched === 0) throw new NotFoundException('Member not found');
    this.emitEvent('family.permissions_updated', { group_id: (group as any).id, member_id: targetUserId, permissions: clean });
    return { ok: true, permissions: clean };
  }

  /** A non-owner member leaves their group. */
  async leaveGroup(userId: string) {
    const group = await this.groupM.findOne({ 'members.user_id': userId, is_deleted: { $ne: true } }).lean();
    if (!group) throw new NotFoundException('No family group found');
    if ((group as any).owner_id === userId) {
      throw new BadRequestException('Owner cannot leave — remove members or delete the group instead');
    }
    await this.groupM.updateOne({ id: (group as any).id }, { $pull: { members: { user_id: userId } } });
    return { ok: true };
  }

  async getEmergencyContacts(userId: string) {
    const group = await this.findGroupByOwnerOrMember(userId);
    if (!group) return [];
    const members = ((group as any).members ?? []).filter((m: any) => m.user_id !== userId);
    if (members.length === 0) return [];
    // Enrich with phone so the SOS screen can actually place calls
    const ids = members.map((m: any) => m.user_id);
    const users = await this.connection.db.collection('users')
      .find({ id: { $in: ids } }, { projection: { _id: 0, id: 1, phone: 1, full_name: 1 } })
      .toArray();
    const byId = new Map(users.map((u: any) => [u.id, u]));
    return members.map((m: any) => ({
      user_id: m.user_id,
      display_name: m.display_name || (byId.get(m.user_id) as any)?.full_name || null,
      phone: (byId.get(m.user_id) as any)?.phone || null,
      relation: m.relation || null,
    }));
  }

  // ── Shared Calendar ────────────────────────────────────────────────────────

  async addCalendarEvent(userId: string, body: {
    title: string; description?: string; type?: string;
    ref_id?: string; event_date?: string | Date; member_user_id?: string;
    member?: string; time?: string; color?: string;
  }) {
    if (!body?.title?.trim()) throw new BadRequestException('title is required');
    const group = await this.findGroupByOwnerOrMember(userId);
    if (!group) throw new NotFoundException('Not part of a family group');
    const eventDate = body.event_date ? new Date(body.event_date) : null;
    if (!eventDate || Number.isNaN(eventDate.getTime())) throw new BadRequestException('valid event_date is required');
    const memberId = String(body.member_user_id || '').trim();
    if (!memberId) throw new BadRequestException('member_user_id is required');
    const members = Array.isArray((group as any).members) ? (group as any).members : [];
    const member = members.find((candidate: any) => candidate?.user_id === memberId);
    if (memberId !== (group as any).owner_id && !member) throw new NotFoundException('Member not found in your family group');
    const type = String(body.type || '').trim();
    if (!['appointment', 'order', 'lab', 'reminder', 'medication'].includes(type)) {
      throw new BadRequestException('valid calendar event type is required');
    }
    const event = await this.calendarM.create({
      id: uuidv4(),
      group_id: (group as any).id,
      created_by: userId,
      title: body.title.trim(),
      description: body.description || null,
      type,
      ref_id: body.ref_id || null,
      event_date: eventDate,
      member_user_id: memberId,
      member_name: member?.display_name || null,
      time_label: body.time || null,
      color: body.color || null,
    });
    return { ok: true, event_id: event.id };
  }

  async getCalendarEvents(userId: string) {
    const group = await this.findGroupByOwnerOrMember(userId);
    if (!group) throw new NotFoundException('Not part of a family group');
    const events = await this.calendarM.find({
      group_id: (group as any).id,
      is_deleted: { $ne: true },
    }).sort({ event_date: 1 }).lean();
    return events.map((event: any) => ({
      ...event,
      can_delete: (group as any).owner_id === userId || event.created_by === userId,
    }));
  }

  async deleteCalendarEvent(userId: string, eventId: string) {
    const group = await this.findGroupByOwnerOrMember(userId);
    if (!group) throw new NotFoundException('Not part of a family group');
    const event: any = await this.calendarM.findOne({ id: eventId, group_id: (group as any).id, is_deleted: { $ne: true } }).lean();
    if (!event) throw new NotFoundException('Calendar event not found');
    if ((group as any).owner_id !== userId && event.created_by !== userId) {
      throw new ForbiddenException('Only the event creator or group owner can delete this event');
    }
    const result: any = await this.calendarM.updateOne(
      { id: eventId, group_id: (group as any).id, is_deleted: { $ne: true } },
      { is_deleted: true },
    );
    if (result?.matchedCount === 0 || result?.nMatched === 0) throw new NotFoundException('Calendar event not found');
    return { ok: true };
  }

  // ── Permissions ────────────────────────────────────────────────────────────

  async requestPermissions(requesterId: string, targetMemberId: string, permissions: string[]) {
    const group = await this.findGroupByOwnerOrMember(requesterId);
    if (!group) throw new NotFoundException('Not part of a family group');
    // F-11: the target must be the group owner or a member of THIS group — previously
    // any account id could be named, creating requests against strangers.
    const targetInGroup = (group as any).owner_id === targetMemberId
      || (group as any).members?.some((m: any) => m.user_id === targetMemberId);
    if (!targetInGroup) throw new BadRequestException('target_not_in_group');
    const clean = (Array.isArray(permissions) ? permissions : [])
      .filter((p) => ALLOWED_MEMBER_PERMISSIONS.includes(p));
    if (clean.length === 0) throw new BadRequestException('No valid permissions requested');
    const req = await this.permReqM.create({
      id: uuidv4(),
      group_id: (group as any).id,
      requester_id: requesterId,
      target_member_id: targetMemberId,
      requested_permissions: clean,
      status: 'pending',
    });
    // Notify group owner
    this.emitEvent('family.permission_requested', {
      group_id: (group as any).id,
      owner_id: (group as any).owner_id,
      requester_id: requesterId,
      request_id: req.id,
    });
    return { ok: true, request_id: req.id };
  }

  async respondPermission(ownerId: string, requestId: string, decision: 'approved' | 'rejected', note?: string, permissions?: string[]) {
    const group = await this.groupM.findOne({ owner_id: ownerId, is_deleted: { $ne: true } }).lean();
    if (!group) throw new ForbiddenException('Only group owner can respond to permission requests');
    const req: any = await this.permReqM.findOne({ id: requestId, group_id: (group as any).id }).lean();
    if (!req) throw new NotFoundException('Permission request not found');
    // F-08: a decided request must stay decided — re-responding previously re-ran the
    // grant, so an owner (or a second owner session) could flip or duplicate a decision.
    if (req.status !== 'pending') throw new ConflictException('request_already_decided');
    // Conditional update: only a still-pending row may transition. If a concurrent
    // response won the race, matchedCount is 0 and nothing is granted.
    const upd: any = await this.permReqM.updateOne(
      { id: requestId, status: 'pending' },
      { status: decision, responded_at: new Date(), response_note: note },
    );
    if (upd?.matchedCount === 0 || upd?.nMatched === 0) throw new ConflictException('request_already_decided');
    if (decision === 'approved') {
      // Grant the approved subset (owner may trim) — never more than requested
      const requested: string[] = req.requested_permissions || [];
      const grant = Array.isArray(permissions) && permissions.length > 0
        ? requested.filter((perm) => permissions.includes(perm))
        : requested;
      if (grant.length > 0) {
        await this.groupM.updateOne(
          { id: (group as any).id, 'members.user_id': req.requester_id },
          { $addToSet: { 'members.$.permissions': { $each: grant } } },
        );
      }
    }
    this.emitEvent('family.permission_responded', {
      group_id: (group as any).id,
      requester_id: req.requester_id,
      decision,
    });
    return { ok: true, decision };
  }

  async getPendingPermissionRequests(ownerId: string) {
    const group = await this.groupM.findOne({ owner_id: ownerId, is_deleted: { $ne: true } }).lean();
    if (!group) throw new NotFoundException('No group found');
    return this.permReqM.find({ group_id: (group as any).id, status: 'pending' }).lean();
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private emitEvent(event: string, payload: any) {
    try {
      this.eventEmitter?.emit(event, payload);
    } catch { /* silent */ }
  }
}
