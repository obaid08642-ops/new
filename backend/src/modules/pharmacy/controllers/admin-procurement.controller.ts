import {
  Controller,
  Post,
  Get,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
  Header,
  Res,
} from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../../../common/auth.guard';
import { ProcurementService } from '../services/procurement.service';
import { AdminCreateQuotationDto } from '../dto/admin-create-quotation.dto';
import { ProcurementStatus } from '../enums/procurement-status.enum';

import { Permission, RequirePermissions } from '../../../common/permissions';
@Controller('admin/procurement')
@UseGuards(JwtAuthGuard)
@Roles('admin' as any)
export class AdminProcurementController {
  constructor(private readonly procurementService: ProcurementService) {}

  /** GET /admin/procurement - List all requests, optional filter by status */
  @RequirePermissions(Permission.PHARMACY_INVENTORY_READ)
  @Get()
  async listAll(@Query('status') status?: ProcurementStatus) {
    return this.procurementService.adminListRequests(status);
  }

  /** GET /admin/procurement/summary - status counts for the dashboard chips */
  @RequirePermissions(Permission.PHARMACY_INVENTORY_READ)
  @Get('summary')
  async summary() {
    return this.procurementService.adminSummary();
  }

  /** GET /admin/procurement/:id/export - download the request items as a CSV (opens in Excel) */
  @RequirePermissions(Permission.DATA_EXPORT)
  @Get(':id/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(@Param('id') id: string, @Res() res: any) {
    const csv = await this.procurementService.adminExportCsv(id);
    res.setHeader('Content-Disposition', `attachment; filename="procurement-${id}.csv"`);
    res.send(csv);
  }

  /** GET /admin/procurement/:id - Get single request details */
  @RequirePermissions(Permission.PHARMACY_INVENTORY_READ)
  @Get(':id')
  async getOne(@Param('id') id: string) {
    return this.procurementService.adminGetRequest(id);
  }

  /** PATCH /admin/procurement/:id/review - Move to UNDER_ADMIN_REVIEW */
  @RequirePermissions(Permission.PHARMACY_INVENTORY_EDIT)
  @Patch(':id/review')
  async startReview(@Param('id') id: string) {
    return this.procurementService.adminStartReview(id);
  }

  /** POST /admin/procurement/:id/quotation - Create & send quotation to pharmacy */
  @RequirePermissions(Permission.PHARMACY_INVENTORY_EDIT)
  @Post(':id/quotation')
  async createQuotation(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: AdminCreateQuotationDto,
  ) {
    const adminId = req.user.sub;
    return this.procurementService.adminCreateQuotation(adminId, id, dto);
  }

  /** GET /admin/procurement/:id/quotation - Get quotation for a request */
  @RequirePermissions(Permission.PHARMACY_INVENTORY_READ)
  @Get(':id/quotation')
  async getQuotation(@Param('id') id: string) {
    return this.procurementService.adminGetQuotation(id);
  }

  /** PATCH /admin/procurement/:id/cancel - Cancel a request */
  @RequirePermissions(Permission.PHARMACY_INVENTORY_EDIT)
  @Patch(':id/cancel')
  async cancelRequest(@Param('id') id: string) {
    return this.procurementService.adminCancelRequest(id);
  }

  /** PATCH /admin/procurement/:id/complete - Mark as COMPLETED after delivery */
  @RequirePermissions(Permission.PHARMACY_INVENTORY_EDIT)
  @Patch(':id/complete')
  async completeRequest(@Param('id') id: string) {
    return this.procurementService.adminCompleteRequest(id);
  }
}
