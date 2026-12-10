import { Controller, Get } from '@nestjs/common';
import { Permission, RequirePermissions } from '../../../../common/permissions';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { HeatmapData } from '../schemas/heatmap-data.schema';
import { Roles } from '../../../../common/auth.guard';
import { UserRole } from '../../../../common/enums';

const GRID = 0.05; // ~5 km grid cells

/**
 * Live demand heatmap — computed from REAL platform data, never fixtures:
 * clusters of home-visit appointments, aggregated into ~5 km grid cells
 * (decision 14: emergency dispatch is gone, so only home-visit demand is counted). Intensity = number of real requests in the cell.
 */
@Controller('nabd-extensions/admin/analytics')
export class AnalyticsController {
  constructor(
    @InjectModel(HeatmapData.name) private heatmapModel: Model<HeatmapData>,
    @InjectModel('Appointment') private appointmentModel: Model<any>,
  ) {}

  private addPoint(cells: Map<string, any>, lat: any, lng: any, type: string) {
    const la = Number(lat), ln = Number(lng);
    if (!isFinite(la) || !isFinite(ln) || (la === 0 && ln === 0)) return;
    const key = `${Math.round(la / GRID)}:${Math.round(ln / GRID)}:${type}`;
    const cell = cells.get(key) || {
      clusterId: key,
      latitude: Math.round(la / GRID) * GRID,
      longitude: Math.round(ln / GRID) * GRID,
      intensity: 0,
      type,
    };
    cell.intensity += 1;
    cells.set(key, cell);
  }

  @RequirePermissions(Permission.ANALYTICS_READ)
  @Roles(UserRole.ADMIN)
  @Get('heatmaps')
  async getHeatmaps() {
    const cells = new Map<string, any>();

    // Real home-visit appointment demand (last 30 days)
    // ADMIN F-7: the catch used to be empty — a failed read returned
    // { source: 'live', data: [] }, an outage dressed as a genuinely empty
    // map. A failed read now reports degraded: true (the CRM pattern).
    let degraded = false;
    try {
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const appts = await this.appointmentModel
        .find({ createdAt: { $gte: since }, 'visit_location.lat': { $exists: true } }, { visit_location: 1 })
        .lean();
      for (const a of appts as any[]) this.addPoint(cells, a.visit_location?.lat, a.visit_location?.lng, 'home_care');
    } catch { degraded = true; }

    const data = [...cells.values()].sort((a, b) => b.intensity - a.intensity).slice(0, 200);
    return { data, source: 'live', generated_at: new Date().toISOString(), ...(degraded ? { degraded: true } : {}) };
  }
}
