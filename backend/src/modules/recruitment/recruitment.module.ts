import { Module, Controller, Get, Post, Put, Patch, Param, Query, Body, UseGuards, Injectable, Optional, ForbiddenException, NotFoundException, BadRequestException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Logger } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';
import { JwtAuthGuard, Roles, CurrentUser, Public, SelfService, hasEffectiveRole } from '../../common/auth.guard';
import { Audited } from '../../common/audit-log.interceptor';
import { NotificationType, UserRole } from '../../common/enums';
import { Permission, RequirePermissions } from '../../common/permissions';
import { CandidateProfile, CandidateProfileSchema, JobPosting, JobPostingSchema, JobApplication, JobApplicationSchema } from '../../schemas/job-board.schema';
import { currentMarketContext } from '../markets/market-context';
import { applyStampedMarketFilter } from '../markets/catalogue/catalogue-market-scope';
import { UpsertCandidateProfileDto, CreateJobDto, UpdateJobDto, GuestPostDto, GuestApplyDto, GuestJobReviewDto, ApplyForJobDto, UpdateApplicationStatusDto} from './recruitment.dto';

@Injectable()
export class RecruitmentService {
  constructor(
    @InjectModel('CandidateProfile') private candidateModel: Model<any>,
    @InjectModel('JobPosting') private jobModel: Model<any>,
    @InjectModel('JobApplication') private appModel: Model<any>,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  private readonly logger = new Logger('RecruitmentService');

  /**
   * Market restriction for the public job reads: `job_postings` is a
   * market-stamped collection, so a published-jobs read answers inside
   * the request market only (non-launch matches its stamp exactly —
   * an unstamped row is never Egypt's; launch SA keeps unstamped
   * legacy rows so correct-market jobs never vanish). No request
   * context (jobs/scripts/bare specs) keeps the global read, as the
   * other scoped public families do. Owner/admin reads never pass
   * through here: an owner must not lose their own post to a
   * mismatched request market.
   */
  private scopedPublic<T extends Record<string, any>>(filter: T): T {
    const ctx = currentMarketContext();
    return ctx ? applyStampedMarketFilter(filter, ctx.market_id) : filter;
  }

  // --- Candidate Profile ---
  async getOrCreateCandidateProfile(userId: string): Promise<any> {
    let profile = await this.candidateModel.findOne({ user_id: userId, is_deleted: false }).lean();
    return profile;
  }

  async upsertCandidateProfile(userId: string, dto: any): Promise<any> {
    const existing = await this.candidateModel.findOne({ user_id: userId });
    if (existing) {
      existing.cv_url = dto.cv_url ?? existing.cv_url;
      existing.experiences = dto.experiences ?? existing.experiences;
      existing.scfhs_license_number = dto.scfhs_license_number ?? existing.scfhs_license_number;
      existing.scfhs_license_status = dto.scfhs_license_status ?? existing.scfhs_license_status;
      existing.scfhs_license_expiry = dto.scfhs_license_expiry ? new Date(dto.scfhs_license_expiry) : existing.scfhs_license_expiry;
      existing.skills = dto.skills ?? existing.skills;
      existing.is_deleted = false;
      await existing.save();
      return existing.toObject();
    } else {
      if (!dto.cv_url || !dto.scfhs_license_number || !dto.scfhs_license_expiry) {
        throw new BadRequestException('cv_url, scfhs_license_number and scfhs_license_expiry are required for new profile');
      }
      const newProfile = await this.candidateModel.create({
        user_id: userId,
        cv_url: dto.cv_url,
        experiences: dto.experiences || [],
        scfhs_license_number: dto.scfhs_license_number,
        scfhs_license_status: dto.scfhs_license_status || 'Pending',
        scfhs_license_expiry: new Date(dto.scfhs_license_expiry),
        skills: dto.skills || [],
      });
      return newProfile.toObject();
    }
  }

  // --- Job Posting ---
  static readonly MEDICAL_ROLES = ['doctor', 'pharmacist', 'nurse', 'lab', 'radiology'];
  async createJob(userId: string, dto: any): Promise<any> {
    if (!dto.title || !dto.description || !dto.scfhs_role || !dto.location) {
      throw new BadRequestException('title, description, scfhs_role and location are required');
    }
    if (!RecruitmentService.MEDICAL_ROLES.includes(String(dto.scfhs_role))) {
      throw new BadRequestException('scfhs_role must be a medical role (doctor|pharmacist|nurse|lab|radiology)');
    }
    const postType = dto.post_type === 'request' ? 'request' : 'offer';
    const newJob = await this.jobModel.create({
      title: dto.title,
      description: dto.description,
      requirements: dto.requirements || [],
      scfhs_role: dto.scfhs_role,
      location: dto.location,
      salary_range: dto.salary_range,
      facility_id: dto.facility_id || userId, // set facility_id to creator if not provided
      status: dto.status || 'draft',
      post_type: postType,
      company: dto.company,
      contact_phone: dto.contact_phone,
      contact_preference: dto.contact_preference,
      nationality: dto.nationality,
      experience_years: dto.experience_years != null ? Number(dto.experience_years) : undefined,
      contract_type: dto.contract_type,
    });
    return newJob.toObject();
  }

  async updateJob(jobId: string, userId: string, userRole: string, dto: any): Promise<any> {
    const job = await this.jobModel.findOne({ id: jobId, is_deleted: false });
    if (!job) throw new NotFoundException('Job posting not found');

    // Only creator (facility_id) or admin can edit
    if (job.facility_id !== userId && userRole !== UserRole.ADMIN && userRole !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Not authorized to modify this job');
    }

    job.title = dto.title ?? job.title;
    job.description = dto.description ?? job.description;
    job.requirements = dto.requirements ?? job.requirements;
    job.scfhs_role = dto.scfhs_role ?? job.scfhs_role;
    job.location = dto.location ?? job.location;
    job.salary_range = dto.salary_range ?? job.salary_range;
    job.status = dto.status ?? job.status;
    await job.save();
    return job.toObject();
  }

  async listJobs(query: { location?: string; scfhs_role?: string; status?: string; facility_id?: string; post_type?: string }, requester: any): Promise<any[]> {
    const filter: any = { is_deleted: false };
    // R4-2: user-derived filters are $eq-pinned; status is allowlisted.
    if (query.location) filter.location = { $eq: query.location };
    if (query.scfhs_role) filter.scfhs_role = { $eq: query.scfhs_role };
    if (query.post_type === 'offer' || query.post_type === 'request') filter.post_type = { $eq: query.post_type };
    
    // Status logic: general users can only see 'published'
    // R4-2: status is allowlisted (schema: draft|published|closed) and pinned.
    const safeStatus = query.status && ['draft', 'published', 'closed'].includes(query.status) ? query.status : undefined;
    // Only the public published browsing below is market-scoped; the
    // admin list and a facility's own-jobs list stay unscoped.
    let publicBrowsing = false;
    if (requester && [UserRole.ADMIN, UserRole.SUPER_ADMIN].includes(requester.role as UserRole)) {
      if (safeStatus) filter.status = { $eq: safeStatus };
      if (query.facility_id) filter.facility_id = { $eq: query.facility_id };
    } else if (requester && [UserRole.HOSPITAL, UserRole.DOCTOR].includes(requester.role as UserRole)) {
      // Facilities can see their own jobs in any status
      if (query.facility_id && query.facility_id === requester.id) {
        filter.facility_id = { $eq: requester.id };
        if (safeStatus) filter.status = { $eq: safeStatus };
      } else {
        filter.status = 'published';
        publicBrowsing = true;
      }
    } else {
      filter.status = 'published';
      publicBrowsing = true;
    }

    return this.jobModel.find(publicBrowsing ? this.scopedPublic(filter) : filter).sort({ createdAt: -1 }).lean();
  }

  async getJob(id: string, requester?: any): Promise<any> {
    // Public detail: published posts inside the request market only.
    // A draft/closed post (a guest draft carries contact details
    // awaiting admin review) is not readable by id, and another
    // market's post answers not-found, never its contents.
    const job = await this.jobModel.findOne(this.scopedPublic({ id, is_deleted: false, status: 'published' })).lean();
    if (job) return job;
    // The owner and admins keep their read of their own / moderated
    // post in any status and market.
    if (requester?.id) {
      const own: any = await this.jobModel.findOne({ id, is_deleted: false }).lean();
      if (own && (own.facility_id === requester.id || [UserRole.ADMIN, UserRole.SUPER_ADMIN].includes(requester.role as UserRole))) return own;
    }
    throw new NotFoundException('Job posting not found');
  }

  async softDeleteJob(jobId: string, userId: string, userRole: string): Promise<any> {
    const job = await this.jobModel.findOne({ id: jobId, is_deleted: false });
    if (!job) throw new NotFoundException('Job posting not found');

    if (job.facility_id !== userId && userRole !== UserRole.ADMIN && userRole !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Not authorized to delete this job');
    }

    job.is_deleted = true;
    await job.save();
    return { success: true };
  }

  // --- Guest submissions (no account): device-bound drafts, admin publishes ---
  /** Admin queue: guest drafts waiting for a decision, oldest first. */
  /** Admin list of job posts by status. `source`: guest (no account, the default and what the review queue shows), facility (posted by a facility account), all. Read only. */
  async listGuestDrafts(status: string = 'draft', source: string = 'guest'): Promise<any[]> {
    const st = ['draft', 'published', 'closed'].includes(status) ? status : 'draft';
    const from = source === 'facility'
      ? { $or: [{ guest_device_id: { $exists: false } }, { guest_device_id: null }] }
      : source === 'all' ? {} : { guest_device_id: { $exists: true, $ne: null } };
    return this.jobModel
      .find({ is_deleted: false, ...from, status: { $eq: st } })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();
  }

  /** Publish or reject a guest draft. Claim-then-act: only a still-draft guest post can be decided, so two admins cannot both win. */
  async reviewGuestJob(adminId: string, jobId: string, decision: 'publish' | 'reject' | 'close', note?: string): Promise<any> {
    const next = decision === 'publish' ? 'published' : 'closed';
    // publish and reject act on a pending guest post; close takes down any published post, guest or facility
    const filter = decision === 'close'
      ? { id: jobId, is_deleted: false, status: 'published' }
      : { id: jobId, is_deleted: false, status: 'draft', guest_device_id: { $exists: true, $ne: null } };
    const job = await this.jobModel.findOneAndUpdate(
      filter,
      { $set: { status: next, reviewed_by: adminId, reviewed_at: new Date(), review_note: note } },
      { new: true },
    ).lean();
    if (!job) {
      const exists = await this.jobModel.findOne({ id: jobId, is_deleted: false }).lean();
      if (!exists) throw new NotFoundException('Job posting not found');
      throw new BadRequestException(decision === 'close' ? 'Only a published post can be closed' : 'Only a pending guest post can be reviewed');
    }
    return job;
  }

  async guestPostJob(deviceId: string, dto: any): Promise<any> {
    if (!deviceId || deviceId.length < 8) throw new BadRequestException('device_id required');
    if (!dto.title || !dto.description || !dto.location) {
      throw new BadRequestException('title, description and location are required');
    }
    if (!RecruitmentService.MEDICAL_ROLES.includes(String(dto.scfhs_role))) {
      throw new BadRequestException('scfhs_role must be a medical role (doctor|pharmacist|nurse|lab|radiology)');
    }
    const today = await this.jobModel.countDocuments({ guest_device_id: deviceId, createdAt: { $gte: new Date(Date.now() - 24 * 3600 * 1000) } });
    if (today >= 3) throw new BadRequestException('guest posting limit reached (3/day)');
    const job = await this.jobModel.create({
      title: String(dto.title).slice(0, 200),
      description: String(dto.description).slice(0, 5000),
      scfhs_role: dto.scfhs_role,
      location: String(dto.location).slice(0, 120),
      salary_range: dto.salary_range,
      facility_id: `guest:${deviceId}`,
      status: 'draft',
      post_type: dto.post_type === 'request' ? 'request' : 'offer',
      company: dto.company,
      contact_phone: dto.contact_phone,
      contact_preference: dto.contact_preference,
      nationality: dto.nationality,
      experience_years: dto.experience_years != null ? Number(dto.experience_years) : undefined,
      contract_type: dto.contract_type,
      guest_device_id: deviceId,
    });
    return { id: job.id, status: 'draft', pending_review: true };
  }

  async guestApply(deviceId: string, jobId: string, dto: any): Promise<any> {
    if (!deviceId || deviceId.length < 8) throw new BadRequestException('device_id required');
    const job = await this.jobModel.findOne(this.scopedPublic({ id: jobId, status: 'published', is_deleted: false })).lean();
    if (!job) throw new NotFoundException('Job posting not found or not open for applications');
    if (!dto.name || !dto.phone) throw new BadRequestException('name and phone are required');
    const existing = await this.appModel.findOne({ job_id: jobId, guest_device_id: deviceId, is_deleted: false }).lean();
    if (existing) throw new BadRequestException('You have already applied for this job');
    const app = await this.appModel.create({
      job_id: jobId,
      candidate_id: `guest:${deviceId}`,
      cover_letter: dto.cover_letter,
      guest_device_id: deviceId,
      guest_name: String(dto.name).slice(0, 120),
      guest_phone: String(dto.phone).slice(0, 32),
      applied_at: new Date(),
    });
    return app.toObject();
  }

  async guestMine(deviceId: string): Promise<any> {
    if (!deviceId || deviceId.length < 8) throw new BadRequestException('device_id required');
    const jobs = await this.jobModel.find({ guest_device_id: deviceId, is_deleted: false }).sort({ createdAt: -1 }).limit(50).lean();
    const apps = await this.appModel.find({ guest_device_id: deviceId, is_deleted: false }).sort({ applied_at: -1 }).limit(50).lean();
    return { jobs, applications: apps };
  }

  // --- Job Application ---
  async applyForJob(userId: string, jobId: string, dto: any): Promise<any> {
    // 1. Verify candidate profile exists
    const candidate = await this.candidateModel.findOne({ user_id: userId, is_deleted: false }).lean();
    if (!candidate) {
      throw new BadRequestException('Candidate profile must be created before applying to jobs');
    }

    // 2. Verify job is published
    const job = await this.jobModel.findOne(this.scopedPublic({ id: jobId, status: 'published', is_deleted: false })).lean();
    if (!job) throw new NotFoundException('Job posting not found or not open for applications');

    // 3. Verify not already applied
    const existing = await this.appModel.findOne({ job_id: jobId, candidate_id: (candidate as any).id, is_deleted: false }).lean();
    if (existing) {
      throw new BadRequestException('You have already applied for this job');
    }

    // 4. Create application
    const app = await this.appModel.create({
      job_id: jobId,
      candidate_id: (candidate as any).id,
      cover_letter: dto.cover_letter,
      applied_at: new Date(),
    });

    return app.toObject();
  }

  async listJobApplications(jobId: string, userId: string, userRole: string): Promise<any[]> {
    // Verify job belongs to user or user is admin
    const job = await this.jobModel.findOne({ id: jobId, is_deleted: false }).lean();
    if (!job) throw new NotFoundException('Job posting not found');

    if ((job as any).facility_id !== userId && userRole !== UserRole.ADMIN && userRole !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Not authorized to view applications for this job');
    }

    const applications = await this.appModel.find({ job_id: jobId, is_deleted: false }).sort({ applied_at: -1 }).lean();
    
    // Enrich with candidate profile details
    const candidateIds = applications.map(a => a.candidate_id);
    const profiles = await this.candidateModel.find({ id: { $in: candidateIds } }).lean();
    const profileMap = new Map<string, any>(profiles.map(p => [p.id, p]));

    return applications.map(app => ({
      ...app,
      candidate: profileMap.get(app.candidate_id) || null,
    }));
  }

  async getMyApplications(userId: string): Promise<any[]> {
    const candidate = await this.candidateModel.findOne({ user_id: userId, is_deleted: false }).lean();
    if (!candidate) return [];

    const applications = await this.appModel.find({ candidate_id: (candidate as any).id, is_deleted: false }).sort({ applied_at: -1 }).lean();
    const jobIds = applications.map(a => a.job_id);
    const jobs = await this.jobModel.find({ id: { $in: jobIds } }).lean();
    const jobMap = new Map<string, any>(jobs.map(j => [j.id, j]));

    return applications.map(app => ({
      ...app,
      job: jobMap.get(app.job_id) || null,
    }));
  }

  async updateApplicationStatus(appId: string, userId: string, userRole: string, status: string): Promise<any> {
    const app = await this.appModel.findOne({ id: appId, is_deleted: false });
    if (!app) throw new NotFoundException('Job application not found');

    const job = await this.jobModel.findOne({ id: app.job_id, is_deleted: false }).lean();
    if (!job) throw new NotFoundException('Associated job posting not found');

    if ((job as any).facility_id !== userId && userRole !== UserRole.ADMIN && userRole !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Not authorized to modify this application');
    }

    if (!['submitted', 'under_review', 'interviewing', 'accepted', 'rejected'].includes(status)) {
      throw new BadRequestException('Invalid application status');
    }

    const previous = app.status;
    app.status = status as any;
    await app.save();
    if (previous !== status) await this.tellCandidate(app, job as any, status);
    return app.toObject();
  }

  /**
   * The candidate hears of a status change from the job side (QA P2: the application moved to under_review and the candidate's inbox stayed empty).
   * One notification per real change, never for the first status ("submitted"), and a failure to notify never undoes the change.
   */
  private async tellCandidate(app: any, job: any, status: string): Promise<void> {
    if (!this.notifications || status === 'submitted') return;
    try {
      const candidate: any = await this.candidateModel.findOne({ id: app.candidate_id }, { user_id: 1 }).lean();
      if (!candidate?.user_id) return;
      await this.notifications.create({
        user_id: candidate.user_id,
        type: NotificationType.INFO,
        title_key: 'notif.job_application.title',
        body_key: `notif.job_application.${status}.body`,
        params: { job_title: String(job?.title ?? '').slice(0, 120) },
      });
    } catch (err) {
      this.logger.warn(`candidate not notified of application ${app.id}: ${(err as Error)?.message}`);
    }
  }
}

/**
 * Who may post and manage jobs: the facilities that employ medical staff and the doctors with their own practice, and admins. A provider-app
 * token carries role 'provider' with the facility type in `provider_type`, so the check reads the EFFECTIVE roles (role and provider_type), the
 * same way the `@Roles` guard does: testing the raw `role` alone refused every hospital that signed in through the provider app.
 */
export const JOB_POSTER_ROLES: Array<UserRole | string> = [
  UserRole.HOSPITAL, UserRole.HOSPITAL_ADMIN, UserRole.BRANCH_ADMIN, 'clinic', UserRole.PHARMACY, UserRole.LAB, UserRole.RADIOLOGY,
  UserRole.HOME_CARE, UserRole.NURSING, UserRole.DOCTOR, UserRole.ADMIN, UserRole.SUPER_ADMIN,
];

@Controller('recruitment')
@UseGuards(JwtAuthGuard)
export class RecruitmentController {
  constructor(private svc: RecruitmentService) {}

  // --- Candidate endpoints ---
  @Get('candidate/profile')
  getCandidateProfile(@CurrentUser() u: any) {
    return this.svc.getOrCreateCandidateProfile(u.id);
  }

  @SelfService()
  @Post('candidate/profile')
  upsertCandidateProfile(@CurrentUser() u: any, @Body() b: UpsertCandidateProfileDto) {
    return this.svc.upsertCandidateProfile(u.id, b);
  }

  @Get('applications/my')
  getMyApplications(@CurrentUser() u: any) {
    return this.svc.getMyApplications(u.id);
  }

  // --- Job Posting endpoints ---
  @Roles(...JOB_POSTER_ROLES)
  @Post('jobs')
  createJob(@CurrentUser() u: any, @Body() b: CreateJobDto) {
    if (!hasEffectiveRole(u, ...(JOB_POSTER_ROLES as string[]))) {
      throw new ForbiddenException('Only healthcare facilities, clinics, doctors and admins can post jobs');
    }
    return this.svc.createJob(u.id, b);
  }

  @Roles(...JOB_POSTER_ROLES)
  @Put('jobs/:id')
  @Audited({ model: 'JobPosting', idParam: 'id', action: 'job_posting_update' })
  updateJob(@CurrentUser() u: any, @Param('id') id: string, @Body() b: UpdateJobDto) {
    return this.svc.updateJob(id, u.id, u.role, b);
  }

  // Public: visitors (no account) can browse open medical jobs from the landing screen
  @Public()
  @Get('jobs')
  listJobs(@CurrentUser() u: any, @Query() q: any) {
    return this.svc.listJobs(q, u);
  }

  // Guest submissions: device-bound, throttled, admin-reviewed before publishing
  @Public()
  @Throttle({ default: { limit: 3, ttl: 86400000 } })
  @Post('jobs/guest')
  guestPost(@Body() b: GuestPostDto) {
    return this.svc.guestPostJob(String(b?.device_id || ''), b);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 86400000 } })
  @Post('jobs/:id/guest-apply')
  guestApply(@Param('id') id: string, @Body() b: GuestApplyDto) {
    return this.svc.guestApply(String(b?.device_id || ''), id, b);
  }

  @Public()
  @Get('guest/mine')
  guestMine(@Query('device_id') deviceId: string) {
    return this.svc.guestMine(String(deviceId || ''));
  }

  @Public()
  @Get('jobs/:id')
  getJob(@CurrentUser() u: any, @Param('id') id: string) {
    return this.svc.getJob(id, u);
  }

  @SelfService()
  @Post('jobs/:id/apply')
  applyForJob(@CurrentUser() u: any, @Param('id') id: string, @Body() b: ApplyForJobDto) {
    return this.svc.applyForJob(u.id, id, b);
  }

  @Get('jobs/:id/applications')
  listJobApplications(@CurrentUser() u: any, @Param('id') id: string) {
    return this.svc.listJobApplications(id, u.id, u.role);
  }

  @Roles(...JOB_POSTER_ROLES)
  @Patch('applications/:id/status')
  @Audited({ model: 'JobApplication', idParam: 'id', action: 'job_application_status_update' })
  updateApplicationStatus(@CurrentUser() u: any, @Param('id') id: string, @Body() b: UpdateApplicationStatusDto) {
    return this.svc.updateApplicationStatus(id, u.id, u.role, b.status);
  }
}

/** Admin moderation of guest job posts (QA: they could never be published). */
@Controller('admin/recruitment/guest-jobs')
@UseGuards(JwtAuthGuard)
@Roles(UserRole.ADMIN)
export class AdminRecruitmentController {
  constructor(private svc: RecruitmentService) {}

  @RequirePermissions(Permission.FACILITY_EDIT)
  @Get()
  list(@Query('status') status?: string, @Query('source') source?: string) {
    return this.svc.listGuestDrafts(status, source);
  }

  @RequirePermissions(Permission.FACILITY_EDIT)
  @Post(':id/review')
  @Audited({ model: 'JobPosting', idParam: 'id', action: 'guest_job_review' })
  review(@CurrentUser() u: any, @Param('id') id: string, @Body() b: GuestJobReviewDto) {
    return this.svc.reviewGuestJob(u.id, id, b.decision, b.note);
  }
}

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: 'CandidateProfile', schema: CandidateProfileSchema },
      { name: 'JobPosting', schema: JobPostingSchema },
      { name: 'JobApplication', schema: JobApplicationSchema },
    ]),
    NotificationsModule,
  ],
  controllers: [RecruitmentController, AdminRecruitmentController],
  providers: [RecruitmentService],
  exports: [RecruitmentService],
})
export class RecruitmentModule {}
