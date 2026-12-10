import { Controller, Get, Put, Body, UseGuards, BadRequestException } from '@nestjs/common';
import { recordAudit } from '../../../../common/audit-record';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { JwtAuthGuard } from '../../../../common/auth.guard';
import { Roles, CurrentUser } from '../../../../common/auth.guard';
import { UserRole } from '../../../../common/enums';
import { SlaDto, AppVersionsDto, OrdersConsoleConfigDto, DisputeConfigDto } from './admin-config.dto';

import { Permission, RequirePermissions } from '../../../../common/permissions';
const SLA_KEY = 'sla';
const SLA_DEFAULTS = { consultationDuration: 15, callRingingDuration: 45, jwtExpiry: 24 };

const DISPUTE_CONFIG_KEY = 'dispute_config';
const DISPUTE_CONFIG_DEFAULTS = { max_refund_sar: 2000 };

const ORDERS_CONSOLE_CONFIG_KEY = 'orders_console_config';
const ORDERS_CONSOLE_CONFIG_DEFAULTS = { compensation_max_sar: 500, stuck_minutes: 30 };

/** F45: SLA timers persist in system_configs (key 'sla'), every change audit-logged. */
@Controller('admin/config')
@UseGuards(JwtAuthGuard)
export class AdminConfigController {
  constructor(@InjectConnection() private readonly conn: Connection) {}

  @RequirePermissions(Permission.ADMIN_CONSOLE_READ)
  @Get('sla')
  @Roles(UserRole.ADMIN)
  async getSLA() {
    const doc = await this.conn.collection('system_configs').findOne({ key: SLA_KEY });
    return { ...(doc?.value || SLA_DEFAULTS), systemStatus: 'online' };
  }

  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.SETTINGS_EDIT)
  @Put('sla')
  @Roles(UserRole.ADMIN)
  async updateSLA(@Body() body: SlaDto, @CurrentUser() admin: any) {
    const value = { ...SLA_DEFAULTS, ...body };
    delete (value as any).reason;
    delete (value as any).systemStatus;
    await this.conn.collection('system_configs').updateOne(
      { key: SLA_KEY },
      { $set: { key: SLA_KEY, value, updated_at: new Date() }, $setOnInsert: { created_at: new Date() } },
      { upsert: true },
    );
    await recordAudit(this.conn, {
      action: 'sla_update',
      resource_kind: 'system_config',
      resource_id: `system_config:${SLA_KEY}`,
      user_id: admin?.id,
      role: admin?.role,
      reason: body?.reason || undefined,
      changes: { after: { value } },
      severity: 'warn',
    });
    return { ...(await this.conn.collection('system_configs').findOne({ key: SLA_KEY }))?.value, systemStatus: 'online' };
  }

  /** 7B-B4: per-dispute refund cap (audited). Read by the disputes controller. */
  @RequirePermissions(Permission.ADMIN_CONSOLE_READ)
  @Get('dispute-config')
  @Roles(UserRole.ADMIN)
  async getDisputeConfig() {
    const doc = await this.conn.collection('system_configs').findOne({ key: DISPUTE_CONFIG_KEY });
    return { ...DISPUTE_CONFIG_DEFAULTS, ...(doc?.value || {}) };
  }

  @RequirePermissions(Permission.SETTINGS_EDIT)
  @Put('dispute-config')
  @Roles(UserRole.ADMIN)
  async updateDisputeConfig(@Body() body: DisputeConfigDto, @CurrentUser() admin: any) {
    const value: any = { ...DISPUTE_CONFIG_DEFAULTS };
    if (body?.max_refund_sar !== undefined) {
      const n = Number(body.max_refund_sar);
      if (!Number.isFinite(n) || n <= 0) throw new BadRequestException('max_refund_sar must be a positive number');
      value.max_refund_sar = n;
    }
    await this.conn.collection('system_configs').updateOne(
      { key: DISPUTE_CONFIG_KEY },
      { $set: { key: DISPUTE_CONFIG_KEY, value, updated_at: new Date() }, $setOnInsert: { created_at: new Date() } },
      { upsert: true },
    );
    await recordAudit(this.conn, {
      action: 'dispute_config_update',
      resource_kind: 'system_config',
      resource_id: `system_config:${DISPUTE_CONFIG_KEY}`,
      user_id: admin?.id,
      role: admin?.role,
      reason: (body as any)?.reason || undefined,
      changes: { after: { value } },
      severity: 'warn',
    });
    return value;
  }

  /** 7B-B4: goodwill compensation cap (audited). Read by the orders console. */
  @RequirePermissions(Permission.ORDER_READ)
  @Get('orders-console-config')
  @Roles(UserRole.ADMIN)
  async getOrdersConsoleConfig() {
    const doc = await this.conn.collection('system_configs').findOne({ key: ORDERS_CONSOLE_CONFIG_KEY });
    return { ...ORDERS_CONSOLE_CONFIG_DEFAULTS, ...(doc?.value || {}) };
  }

  @RequirePermissions(Permission.SETTINGS_EDIT)
  @Put('orders-console-config')
  @Roles(UserRole.ADMIN)
  async updateOrdersConsoleConfig(@Body() body: OrdersConsoleConfigDto, @CurrentUser() admin: any) {
    // A setting not sent keeps its saved value (saving one field never resets the other).
    const saved = await this.conn.collection('system_configs').findOne({ key: ORDERS_CONSOLE_CONFIG_KEY });
    const value: any = { ...ORDERS_CONSOLE_CONFIG_DEFAULTS, ...(saved?.value || {}) };
    if (body?.compensation_max_sar !== undefined) {
      const n = Number(body.compensation_max_sar);
      if (!Number.isFinite(n) || n <= 0) throw new BadRequestException('compensation_max_sar must be a positive number');
      value.compensation_max_sar = n;
    }
    if (body?.stuck_minutes !== undefined) value.stuck_minutes = body.stuck_minutes;
    await this.conn.collection('system_configs').updateOne(
      { key: ORDERS_CONSOLE_CONFIG_KEY },
      { $set: { key: ORDERS_CONSOLE_CONFIG_KEY, value, updated_at: new Date() }, $setOnInsert: { created_at: new Date() } },
      { upsert: true },
    );
    await recordAudit(this.conn, {
      action: 'orders_console_config_update',
      resource_kind: 'system_config',
      resource_id: `system_config:${ORDERS_CONSOLE_CONFIG_KEY}`,
      user_id: admin?.id,
      role: admin?.role,
      reason: (body as any)?.reason || undefined,
      changes: { after: { value } },
      severity: 'warn',
    });
    return value;
  }

  /** P6.x-13: per-app force-update versions + maintenance flags (audited). */
  @RequirePermissions(Permission.ADMIN_CONSOLE_READ)
  @Get('app-versions')
  @Roles(UserRole.ADMIN)
  async getAppVersions() {
    const doc = await this.conn.collection('system_configs').findOne({ key: 'app_versions' });
    return doc?.value || { apps: {} };
  }

  @Roles(UserRole.ADMIN)
  @RequirePermissions(Permission.SETTINGS_EDIT)
  @Put('app-versions')
  @Roles(UserRole.ADMIN)
  async updateAppVersions(@Body() body: AppVersionsDto, @CurrentUser() admin: any) {
    const allowedApps = ['patient', 'provider', 'driver', 'pharmacy', 'web'];
    const apps: any = {};
    for (const [k, v] of Object.entries(body?.apps || {})) {
      if (!allowedApps.includes(k) || !v || typeof v !== 'object') continue;
      const app: any = {};
      if (typeof (v as any).min_version === 'string') app.min_version = (v as any).min_version.slice(0, 20);
      if (typeof (v as any).latest_version === 'string') app.latest_version = (v as any).latest_version.slice(0, 20);
      if (typeof (v as any).maintenance === 'boolean') app.maintenance = (v as any).maintenance;
      if (typeof (v as any).message_ar === 'string') app.message_ar = (v as any).message_ar.slice(0, 500);
      if (typeof (v as any).message_en === 'string') app.message_en = (v as any).message_en.slice(0, 500);
      apps[k] = app;
    }
    const value = { apps };
    await this.conn.collection('system_configs').updateOne(
      { key: 'app_versions' },
      { $set: { key: 'app_versions', value, updated_at: new Date() }, $setOnInsert: { created_at: new Date() } },
      { upsert: true },
    );
    await recordAudit(this.conn, {
      action: 'app_versions_update',
      resource_kind: 'system_config',
      resource_id: 'system_config:app_versions',
      user_id: admin?.id,
      role: admin?.role,
      reason: (body as any)?.reason || undefined,
      changes: { after: { value } },
      severity: 'warn',
    });
    return value;
  }
}
