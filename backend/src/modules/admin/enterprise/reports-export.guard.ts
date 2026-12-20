import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';
import { Permission } from '../../../common/permissions';
import { hasEffectivePermission } from '../../../common/effective-permissions';
import { StepUpService } from '../../../common/step-up.guard';
import { PasskeyCredential } from '../../auth/schemas/passkey-credential.schema';
import { recordAudit } from '../../../common/audit-record';

/**
 * S4-3 (D-11, sharpened): every AdminReportsController GET doubles as a
 * bulk export via ?format=csv|xlsx. The JSON read stays behind the
 * controller's ANALYTICS_READ permission, but the moment a caller asks for
 * a file format the request becomes an export and must meet the platform's
 * governed export pattern (the one PR #2907 set on users/providers/tickets
 * exports): Permission.DATA_EXPORT + a fresh step-up token + one audit
 * entry per execution.
 *
 * Step-up semantics mirror StepUpGuard exactly: an account with no passkey
 * enrolled has no second factor to re-present, so the base authentication
 * stands; with a passkey, a valid `X-Step-Up-Token` bound to
 * `${method}:${path}` is required.
 */
@Injectable()
export class ReportsExportGuard implements CanActivate {
  constructor(
    @InjectConnection() private conn: Connection,
    private stepUp: StepUpService,
    @InjectModel(PasskeyCredential.name) private passkeyModel: Model<any>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const format = String(req.query?.format || '').toLowerCase();
    if (format !== 'csv' && format !== 'xlsx') return true;

    const user = req.user;
    if (!user) throw new ForbiddenException('authentication_required');

    if (!(await hasEffectivePermission(this.conn, user, Permission.DATA_EXPORT))) {
      throw new ForbiddenException('Insufficient permissions');
    }

    const uid = user.id || user.sub;
    const hasFactor = await this.passkeyModel.findOne({ user_id: uid }).lean().catch(() => null);
    if (hasFactor) {
      const token = req.headers?.['x-step-up-token'];
      if (!token) throw new ForbiddenException('step_up_required');
      const action = `${req.method}:${req.path}`;
      if (!(await this.stepUp.verify(uid, action, String(token)))) {
        throw new ForbiddenException('step_up_invalid');
      }
    }

    await recordAudit(this.conn, {
      action: 'admin_report_exported',
      user_id: uid,
      role: user.role,
      resource_kind: 'bulk_export',
      resource_id: String(req.path || '').split('/').filter(Boolean).pop() || 'reports',
      severity: 'warn',
      details: { format },
    });
    return true;
  }
}
