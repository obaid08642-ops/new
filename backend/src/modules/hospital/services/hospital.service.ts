import { EventEmitter2 } from '@nestjs/event-emitter';
import { Optional, Injectable, BadRequestException, UnauthorizedException, NotFoundException, ConflictException } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as bcrypt from '../../../common/password-hash';
import { randomUUID } from 'crypto';
import { HospitalBranch } from '../schemas/hospital-branch.schema';
import { HospitalDepartment } from '../schemas/hospital-department.schema';
import { HospitalStaff } from '../schemas/hospital-staff.schema';
import { HospitalInvitation } from '../schemas/hospital-invitation.schema';
import { DoctorProfileExtended } from '../../care/schemas/doctor-profile-extended.schema';
import { User } from '../../../schemas/user.schema';
import { ForbiddenException } from '@nestjs/common';
import { Appointment } from '../../../schemas/appointment.schema';
import { getEffectiveRoles } from '../../../common/auth.guard';
import { recordAudit } from '../../../common/audit-record';
import { DEFAULT_COMMISSION_PERCENT } from '../../../common/commission-defaults';
import { preservedOrCreationStamp } from '../../markets/account-market-stamp';

// Whitelist of permission keys a facility may grant through an invitation —
// anything else in the payload is silently dropped (mass-assignment guard).
const INVITATION_PERMISSION_KEYS = [
  'pricing', 'schedule', 'insurance', 'vacation', 'availability',
  'online_consultation', 'home_visit', 'catalog', 'read_stats', 'manage_wallet',
];

@Injectable()
export class HospitalService {
  constructor(
    @InjectModel(HospitalBranch.name) private branchModel: Model<HospitalBranch>,
    @InjectModel(HospitalDepartment.name) private departmentModel: Model<HospitalDepartment>,
    @InjectModel(HospitalStaff.name) private staffModel: Model<HospitalStaff>,
    @InjectModel(HospitalInvitation.name) private invitationModel: Model<HospitalInvitation>,
    @InjectModel(DoctorProfileExtended.name) private doctorModel: Model<DoctorProfileExtended>,
    @InjectModel(User.name) private userModel: Model<User>,
    @InjectModel(Appointment.name) private appointmentModel: Model<Appointment>,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private assertFacilityActor(actor?: any, write = false): void {
    if (!actor) return;
    const roles = getEffectiveRoles(actor);
    const allowed = ['hospital', 'hospital_admin', 'branch_admin', 'receptionist', 'finance', 'admin', 'super_admin'];
    if (!roles.some(role => allowed.includes(role))) throw new ForbiddenException('hospital facility role required');
    const writeAllowed = ['hospital', 'hospital_admin', 'branch_admin', 'admin', 'super_admin'];
    if (write && !roles.some(role => writeAllowed.includes(role))) throw new ForbiddenException('facility write permission required');
  }

  private async objectIdForUser(userId: string): Promise<Types.ObjectId> {
    if (typeof userId !== 'string' || !userId.trim() || userId.length > 128) throw new BadRequestException('invalid_user_id');
    if (Types.ObjectId.isValid(userId)) return new Types.ObjectId(userId);
    const user: any = await this.userModel.findOne({ id: { $eq: userId } }).select({ _id: 1 }).lean();
    if (!user?._id) throw new NotFoundException('hospital_user_not_found');
    return user._id;
  }

  private objectId(value: string, field: string): Types.ObjectId {
    if (!value || !Types.ObjectId.isValid(value)) throw new BadRequestException(`${field}_must_be_object_id`);
    return new Types.ObjectId(value);
  }

  // ── Facility → provider invitations (additive) ────────────────────────────

  async createInvitation(facilityId: string, body: { identifier?: string; role?: string; permissions?: Record<string, boolean> }) {
    const identifier = (body?.identifier || '').trim();
    if (!identifier) throw new BadRequestException('identifier_required');
    const invitee: any = await this.userModel.findOne({
      $or: [{ phone: identifier }, { email: identifier.toLowerCase() }, { id: identifier }],
    }).lean();
    if (!invitee) throw new NotFoundException('provider_not_found');
    if (invitee.id === facilityId) throw new BadRequestException('cannot_invite_self');
    const permissions = Object.fromEntries(
      Object.entries(body?.permissions || {})
        .filter(([k]) => INVITATION_PERMISSION_KEYS.includes(k))
        .map(([k, v]) => [k, !!v]),
    );
    // One pending invitation per facility+invitee — re-sending returns it.
    const existing = await this.invitationModel.findOne({ facility_id: facilityId, invitee_id: invitee.id, status: 'pending' });
    if (existing) return existing;
    const created = await this.invitationModel.create({
      facility_id: facilityId,
      invitee_id: invitee.id,
      invitee_identifier: identifier,
      role: body?.role || 'doctor',
      permissions,
    });
    // the invitee is told in the app (bell and push) instead of having to find the inbox
    this.events?.emit('hospital.invitation_created', { invitation_id: (created as any)?.id, invitee_id: invitee.id, facility_id: facilityId });
    return created;
  }

  async listFacilityInvitations(facilityId: string) {
    const inv = await this.invitationModel.find({ facility_id: facilityId }).sort({ createdAt: -1 }).lean();
    const users: any[] = await this.userModel.find({ id: { $in: inv.map(i => i.invitee_id) } }).lean();
    const byId = new Map(users.map(u => [u.id, u]));
    return inv.map(i => ({ ...i, invitee_name: byId.get(i.invitee_id)?.full_name || null }));
  }

  async listMyInvitations(userId: string) {
    const inv = await this.invitationModel.find({ invitee_id: userId }).sort({ createdAt: -1 }).lean();
    const facilities: any[] = await this.userModel.find({ id: { $in: inv.map(i => i.facility_id) } }).lean();
    const byId = new Map(facilities.map(u => [u.id, u]));
    return inv.map(i => ({ ...i, facility_name: byId.get(i.facility_id)?.full_name || null }));
  }

  async respondInvitation(userId: string, invitationId: string, accept: boolean) {
    const inv = await this.invitationModel.findOne({ id: invitationId });
    // Ownership check: only the invitee may respond (no IDOR).
    if (!inv || inv.invitee_id !== userId) throw new NotFoundException('invitation_not_found');
    if (inv.status !== 'pending') throw new BadRequestException('invitation_already_responded');
    inv.status = accept ? 'accepted' : 'rejected';
    inv.responded_at = new Date();
    await inv.save();
    if (accept) {
      // Link the provider under the facility with the granted permissions.
      await this.userModel.updateOne(
        { id: userId },
        { $set: { parent_provider_account_id: inv.facility_id, permissions: Object.keys(inv.permissions || {}).filter(k => inv.permissions[k]) } },
      );
      // The facility's calendar, patient tracker and sub-accounts find their providers by provider_accounts.facility_id.
      await this.staffModel.db.collection('provider_accounts').updateOne(
        { $or: [{ id: userId }, { user_id: userId }] }, { $set: { facility_id: inv.facility_id, updatedAt: new Date() } });
    }
    this.events?.emit('hospital.invitation_answered', { invitation_id: inv.id, invitee_id: userId, facility_id: inv.facility_id, accepted: accept });
    return inv;
  }

  /** The facility withdraws an invitation nobody has answered yet (an admin may withdraw any). Answered invitations stay as they are. */
  async cancelInvitation(actorId: string, invitationId: string, actor?: any, asAdmin = false) {
    this.assertFacilityActor(actor, true);
    const inv = await this.invitationModel.findOne({ id: invitationId });
    if (!inv || (!asAdmin && inv.facility_id !== actorId)) throw new NotFoundException('invitation_not_found');
    if (inv.status !== 'pending') throw new BadRequestException(`invitation_not_pending_${inv.status}`);
    inv.status = 'cancelled';
    inv.cancelled_at = new Date();
    inv.cancelled_by = String(actorId);
    await inv.save();
    await recordAudit(this.staffModel.db, { action: 'facility_invitation.cancelled', user_id: String(actorId), role: String(actor?.role ?? 'facility'), resource_kind: 'facility_invitation', resource_id: inv.id, details: { facility_id: inv.facility_id, invitee_id: inv.invitee_id, by_admin: asAdmin } } as never);
    return inv;
  }

  /** Admin: every facility invitation, newest first, with both names. Filters: status, facility_id. */
  async adminListInvitations(q: { status?: string; facility_id?: string; limit?: number }) {
    const filter: Record<string, unknown> = {};
    if (q.status) filter.status = { $eq: String(q.status) };
    if (q.facility_id) filter.facility_id = { $eq: String(q.facility_id) };
    const rows: any[] = await this.invitationModel.find(filter).sort({ createdAt: -1 }).limit(Math.min(Math.max(Number(q.limit) || 100, 1), 500)).lean();
    const ids = [...new Set(rows.flatMap((r) => [r.facility_id, r.invitee_id]))];
    const users: any[] = ids.length ? await this.userModel.find({ id: { $in: ids } }).select({ id: 1, full_name: 1 }).lean() : [];
    const name = new Map(users.map((u) => [u.id, u.full_name || null]));
    return rows.map((r) => ({ ...r, facility_name: name.get(r.facility_id) ?? null, invitee_name: name.get(r.invitee_id) ?? null }));
  }

  /** Admin: the providers linked under a facility (accepted invitations set `parent_provider_account_id`). Filter: facility_id. */
  async adminListMemberships(q: { facility_id?: string; limit?: number }) {
    const filter: Record<string, unknown> = { parent_provider_account_id: q.facility_id ? { $eq: String(q.facility_id) } : { $exists: true, $nin: [null, ''] } };
    const rows: any[] = await this.userModel.find(filter).select({ id: 1, full_name: 1, role: 1, parent_provider_account_id: 1, permissions: 1, suspended: 1, active: 1 }).limit(Math.min(Math.max(Number(q.limit) || 200, 1), 1000)).lean();
    const fac: any[] = rows.length ? await this.userModel.find({ id: { $in: [...new Set(rows.map((r) => r.parent_provider_account_id))] } }).select({ id: 1, full_name: 1 }).lean() : [];
    const name = new Map(fac.map((u) => [u.id, u.full_name || null]));
    return rows.map((r) => ({ user_id: r.id, full_name: r.full_name || null, role: r.role, facility_id: r.parent_provider_account_id, facility_name: name.get(r.parent_provider_account_id) ?? null, permissions: r.permissions || [], suspended: r.active === false || !!r.suspended }));
  }

  /** Admin: end a provider's link to a facility (the same effect as the provider leaving), audited. */
  async adminEndMembership(adminId: string, userId: string) {
    const user: any = await this.userModel.findOne({ id: userId }).lean();
    const facilityId = user?.parent_provider_account_id;
    await this.leaveFacility(userId);
    await recordAudit(this.staffModel.db, { action: 'facility_membership.ended_by_admin', user_id: String(adminId), role: 'admin', resource_kind: 'facility_membership', resource_id: userId, details: { facility_id: facilityId } } as never);
    return { ok: true };
  }

  /** Provider leaves its linked facility: clears the link and facility-granted permissions. */
  async leaveFacility(userId: string) {
    const user: any = await this.userModel.findOne({ id: userId });
    if (!user) throw new NotFoundException('user_not_found');
    if (!user.parent_provider_account_id) throw new BadRequestException('not_linked_to_facility');
    user.parent_provider_account_id = undefined;
    user.permissions = [];
    await user.save();
    await this.staffModel.db.collection('provider_accounts').updateOne(
      { $or: [{ id: userId }, { user_id: userId }] }, { $unset: { facility_id: '' }, $set: { updatedAt: new Date() } });
    return { ok: true };
  }

  async createBranch(hospitalId: string, data: Partial<HospitalBranch>, actor?: any) {
    this.assertFacilityActor(actor, true);
    return this.branchModel.create({ ...data, hospital_id: await this.objectIdForUser(hospitalId) });
  }

  async getBranches(hospitalId: string, actor?: any) {
    this.assertFacilityActor(actor);
    return this.branchModel.find({ hospital_id: await this.objectIdForUser(hospitalId) });
  }

  async createDepartment(hospitalId: string, data: Omit<Partial<HospitalDepartment>, 'branch_id'> & { branch_id: string }, actor?: any) {
    this.assertFacilityActor(actor, true);
    return this.departmentModel.create({ ...data, hospital_id: await this.objectIdForUser(hospitalId) });
  }

  async getDepartments(hospitalId: string, actor?: any) {
    this.assertFacilityActor(actor);
    return this.departmentModel.find({ hospital_id: await this.objectIdForUser(hospitalId) });
  }

  async addStaff(hospitalId: string, data: { user_id?: string; full_name: string; name_ar?: string; name_en?: string; legal_name?: string; phone?: string; email?: string; password?: string; staff_role?: string; department?: string; scfhs?: string; permissions?: string[]; branch_id?: string; department_id?: string }, actor?: any) {
    this.assertFacilityActor(actor, true);
    const hospitalObjectId = await this.objectIdForUser(hospitalId);
    // Sub-account with login: create the central User, plus a full provider
    // account+profile for clinical roles (same dashboards as standalone).
    // Admin roles (reception/insurance) get a staff record without app login
    // because no dashboard exists for them yet.
    const CLINICAL: Record<string, { staff: string; ptype: string }> = {
      doctor: { staff: 'doctor', ptype: 'doctor' },
      nurse: { staff: 'nurse', ptype: 'nursing' },
      lab: { staff: 'lab_tech', ptype: 'laboratory' },
      pharmacist: { staff: 'pharmacist', ptype: 'pharmacy' },
      radiologist: { staff: 'radiologist', ptype: 'radiology' },
    };
    const ADMIN_STAFF: Record<string, string> = {
      reception: 'receptionist', insurance: 'insurance_coordinator',
    };
    let userObjectId = data.user_id ? await this.objectIdForUser(String(data.user_id)) : null;
    let accountId: string | null = null;
    let loginAvailable = !!userObjectId;
    if (!userObjectId) {
      const email = String((data as any).email || '').toLowerCase().trim();
      const password = String((data as any).password || '');
      const fullName = String((data as any).full_name || '').trim();
      if (!fullName) throw new BadRequestException('full_name required');
      if (email.length > 254 || !isEmail(email)) throw new BadRequestException('valid email required');
      if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) throw new BadRequestException('password must be at least 8 characters with letters and numbers');
      const roleKey = String((data as any).staff_role || '');
      const clinical = CLINICAL[roleKey];
      const adminRole = ADMIN_STAFF[roleKey];
      if (!clinical && !adminRole) throw new BadRequestException('unknown staff_role');
      const db = this.staffModel.db;
      const dupUser = await this.userModel.findOne({ email }).select({ _id: 1 }).lean();
      if (dupUser) throw new ConflictException('email already registered');
      if (clinical && await db.collection('provider_accounts').findOne({ email })) throw new ConflictException('email already registered');
      const password_hash = await bcrypt.hash(password, 10);
      const createdUser = await this.userModel.create({
        full_name: fullName, email, password_hash,
        role: clinical ? clinical.ptype : adminRole, active: true,
      } as never);
      userObjectId = createdUser._id;
      if (clinical) {
        const accId = createdUser.id; // same id for login user and provider account, as provider onboarding does
        // P3.0b: link to the login identity; the credential stays on users.
        await db.collection('provider_accounts').insertOne({
          // EG-8: raw insert bypasses the plugin; staff bind to the market
          // their login identity was created under (facility's resolution).
          ...preservedOrCreationStamp(createdUser as any),
          id: accId, user_id: createdUser.id, email, provider_type: clinical.ptype,
          status: 'email_verified', email_verified: true,
          // raw insert: set what the ProviderAccount schema defaults would
          failed_login_attempts: 0, token_version: 0, onboarding_progress: {}, facility_id: hospitalId,
          status_history: [{ from: '', to: 'email_verified', by_user_id: hospitalId, by_role: 'facility', at: new Date() }],
          createdAt: new Date(), updatedAt: new Date(),
        });
        await db.collection('provider_profiles').insertOne({
          ...preservedOrCreationStamp(createdUser as any), // EG-8: raw insert, same binding as the account row
          // raw insert: the unique `id` (and other schema defaults) are not applied — without an id the
          // second sub-account collided on the unique index (409)
          id: randomUUID(), phones: [], enabled_modules: [], commission_rate: DEFAULT_COMMISSION_PERCENT, has_own_delivery: false,
          use_platform_delivery: true, profile_completeness: 0,
          account_id: accId, provider_type: clinical.ptype,
          display_name_ar: (data as any).name_ar || fullName,
          display_name_en: (data as any).name_en || fullName,
          legal_name: (data as any).legal_name || fullName,
          parent_facility_id: hospitalObjectId, staff_role: roleKey,
          specialty: (data as any).department, scfhs_number: (data as any).scfhs,
          // a facility never verifies a practitioner: pending licence review, not bookable until an admin approves the account
          license_verified: false, public_eligibility: false, medical_review_status: 'pending',
          createdAt: new Date(), updatedAt: new Date(),
        });
        accountId = accId;
        loginAvailable = true;
      }
    }
    const staff: any = {
      hospital_id: hospitalObjectId, user_id: userObjectId,
      role: (CLINICAL[String((data as any).staff_role || '')]?.staff) || (ADMIN_STAFF[String((data as any).staff_role || '')]) || 'receptionist',
      is_active: true,
    };
    if ((data as any).department) staff.department = String((data as any).department);
    if ((data as any).scfhs) staff.scfhs = String((data as any).scfhs);
    if (accountId) staff.account_id = accountId;
    if (data.branch_id) staff.branch_id = this.objectId(String(data.branch_id), 'branch_id');
    if (data.department_id) staff.department_id = this.objectId(String(data.department_id), 'department_id');
    const created = await this.staffModel.create(staff);
    await recordAudit(this.staffModel.db, { action: 'facility_staff.added', user_id: String(actor?.id ?? hospitalId), role: String(actor?.role ?? 'facility'), resource_kind: 'facility_staff', resource_id: String(created?._id ?? userObjectId), details: { facility_id: hospitalId, staff_role: String(staff.role), account_id: accountId } });
    return { staff: created, account_id: accountId, login_available: loginAvailable };
  }

  /** Staff list in the shape the facility screens read (id, full_name, role key, department, suspended). */
  async getStaff(hospitalId: string, actor?: any) {
    this.assertFacilityActor(actor);
    const rows: any[] = await this.staffModel.find({ hospital_id: await this.objectIdForUser(hospitalId), is_active: true }).sort({ createdAt: -1 }).lean();
    const users: any[] = rows.length ? await this.userModel.find({ _id: { $in: rows.map((r) => r.user_id) } })
      .select({ full_name: 1, email: 1, phone: 1, id: 1, active: 1, suspended: 1 }).lean() : [];
    const byId = new Map(users.map((u) => [String(u._id), u]));
    // staff record role -> the role keys of the add-sub-account form
    const ROLE_KEY: Record<string, string> = { lab_tech: 'lab', receptionist: 'reception', insurance_coordinator: 'insurance', pharmacist: 'pharmacist', radiologist: 'radiologist' };
    return rows.map((r) => {
      const u: any = byId.get(String(r.user_id)) || {};
      return {
        id: String(r._id), user_id: u.id || String(r.user_id), account_id: r.account_id || null,
        full_name: u.full_name || '', email: u.email || null, phone: u.phone || null,
        role: ROLE_KEY[r.role] || r.role, department: r.department || null, scfhs: r.scfhs || null,
        license_expiry: r.license_expiry || null, malpractice_insurance: !!r.malpractice_insurance, malpractice_expiry: r.malpractice_expiry || null,
        suspended: u.active === false || !!u.suspended, createdAt: r.createdAt,
      };
    });
  }

  /** Licence number, licence expiry and malpractice cover of one staff member (what the credentialing screen tracks). */
  async updateStaffCredentials(hospitalId: string, staffId: string, data: { scfhs?: string; license_expiry?: string; malpractice_insurance?: boolean; malpractice_expiry?: string }, actor?: any) {
    this.assertFacilityActor(actor, true);
    const set: Record<string, unknown> = {};
    if (data.scfhs !== undefined) set.scfhs = String(data.scfhs);
    if (data.license_expiry !== undefined) set.license_expiry = new Date(data.license_expiry);
    if (data.malpractice_insurance !== undefined) set.malpractice_insurance = data.malpractice_insurance === true;
    if (data.malpractice_expiry !== undefined) set.malpractice_expiry = new Date(data.malpractice_expiry);
    const staff: any = await this.staffModel.findOneAndUpdate(
      { _id: this.objectId(staffId, 'staff_id'), hospital_id: await this.objectIdForUser(hospitalId), is_active: true },
      { $set: set }, { new: true },
    ).lean();
    if (!staff) throw new NotFoundException('staff_not_found');
    await recordAudit(this.staffModel.db, { action: 'facility_staff.credentials_updated', user_id: String(actor?.id ?? hospitalId), role: String(actor?.role ?? 'facility'), resource_kind: 'facility_staff', resource_id: String(staff._id), details: { facility_id: hospitalId, fields: Object.keys(set) } });
    return { id: String(staff._id), scfhs: staff.scfhs || null, license_expiry: staff.license_expiry || null, malpractice_insurance: !!staff.malpractice_insurance, malpractice_expiry: staff.malpractice_expiry || null };
  }

  /** Remove a staff member from the facility: the record is deactivated and their login is switched off. */
  async removeStaff(hospitalId: string, staffId: string, actor?: any) {
    this.assertFacilityActor(actor, true);
    const staff: any = await this.staffModel.findOne({ _id: this.objectId(staffId, 'staff_id'), hospital_id: await this.objectIdForUser(hospitalId), is_active: true });
    if (!staff) throw new NotFoundException('staff_not_found');
    staff.is_active = false;
    await staff.save();
    await this.userModel.updateOne({ _id: staff.user_id }, { $set: { active: false } });
    if (staff.account_id) {
      await this.staffModel.db.collection('provider_accounts').updateOne({ id: staff.account_id }, { $set: { status: 'suspended', updatedAt: new Date() } });
    }
    await recordAudit(this.staffModel.db, { action: 'facility_staff.removed', user_id: String(actor?.id ?? hospitalId), role: String(actor?.role ?? 'facility'), resource_kind: 'facility_staff', resource_id: String(staff._id), details: { facility_id: hospitalId, staff_role: String(staff.role) } });
    return { ok: true };
  }

  async onboardDoctor(hospitalId: string, doctorId: string, actor?: any) {
    this.assertFacilityActor(actor, true);
    const hospitalObjectId = await this.objectIdForUser(hospitalId);
    const doctorObjId = await this.objectIdForUser(doctorId);
    const doctorProfile = await this.doctorModel.findOneAndUpdate(
      { doctor_id: doctorObjId },
      { $set: { affiliated_hospital_id: hospitalObjectId } },
      { new: true, upsert: true },
    );
    // doctorObjId is an ObjectId resolved by objectIdForUser above (uuid `id`
    // mapped to `_id`, or a validated ObjectId string) — never raw user input.
    await this.userModel.findByIdAndUpdate(doctorObjId, { $set: { verified: true, active: true } });
    return doctorProfile;
  }

  async getUnifiedAppointments(hospitalId: string, branchId?: string, actor?: any) {
    this.assertFacilityActor(actor);
    const affiliatedHospitalId = await this.objectIdForUser(hospitalId);
    const doctors = await this.doctorModel.find({ affiliated_hospital_id: affiliatedHospitalId });
    const doctorIds = doctors.map(d => d.doctor_id.toString());
    const query: any = { doctor_id: { $in: doctorIds } };
    if (branchId) query.branch_id = branchId;
    return this.appointmentModel.find(query).sort({ slot_start: 1 }).limit(100);
  }

  async updateAppointmentStatus(hospitalId: string, appointmentId: string, status: string, actor?: any) {
    this.assertFacilityActor(actor, true);
    if (!['scheduled', 'confirmed', 'completed', 'cancelled', 'no_show'].includes(String(status))) {
      throw new BadRequestException('invalid_appointment_status');
    }
    const affiliatedHospitalId = await this.objectIdForUser(hospitalId);
    const doctors = await this.doctorModel.find({ affiliated_hospital_id: affiliatedHospitalId }).select({ doctor_id: 1 }).lean();
    const doctorIds = doctors.map((d: any) => d.doctor_id);
    const appointment = await this.appointmentModel.findOneAndUpdate(
      { id: appointmentId, doctor_id: { $in: doctorIds } },
      { $set: { status } },
      { new: true },
    );
    if (!appointment) throw new NotFoundException('appointment_not_found');
    return appointment;
  }

  async getAggregatedWallet(hospitalId: string, userRole: string, actor?: any) {
    this.assertFacilityActor(actor);
    if (userRole === 'receptionist') throw new UnauthorizedException('Access Denied: Financial data restricted.');
    const affiliatedHospitalId = await this.objectIdForUser(hospitalId);
    const doctors = await this.doctorModel.find({ affiliated_hospital_id: affiliatedHospitalId });
    const doctorIds = doctors.map(d => d.doctor_id.toString());
    const completed = await this.appointmentModel.find({ doctor_id: { $in: doctorIds }, status: 'COMPLETED' });
    const totalRevenue = completed.reduce((sum, app: any) => sum + (app.total_price || 0), 0);
    return { success: true, total_revenue: totalRevenue, transactions_count: completed.length };
  }
}
