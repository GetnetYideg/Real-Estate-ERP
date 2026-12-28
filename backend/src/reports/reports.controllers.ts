import { Body, Controller, Get, Patch, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request, Response } from 'express';
import { Readable } from 'stream';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { BillingReportsService } from '../billing/billing-reports.service';
import { AuthenticatedUser, CurrentUser, Roles } from '../common';
import { assertExportRowCap, createSafeCsvStream, CsvCellValue } from '../common/utils/csv.util';
import { extractRequestMeta } from '../common/utils/request.util';
import { DashboardSettingsService } from './dashboard-settings.service';
import { DashboardService } from './dashboard.service';
import {
  AnalyticsReportQueryDto,
  DashboardPropertiesQueryDto,
  DashboardSummaryQueryDto,
  DashboardTrendsQueryDto,
  UpdateDashboardSettingsDto,
} from './dto/reports.dto';
import { ReportPdfService } from './report-pdf.service';
import { ReportsConsolidationService } from './reports-consolidation.service';

@ApiTags('Dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboardService: DashboardService,
    private readonly settingsService: DashboardSettingsService,
  ) {}

  @Get('settings')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Get dashboard & export settings (ADMIN only)' })
  async getSettings() {
    return this.settingsService.getSettings();
  }

  @Patch('settings')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Update dashboard thresholds & export row cap (ADMIN only, audited)' })
  async updateSettings(
    @Body() dto: UpdateDashboardSettingsDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.settingsService.updateSettings(dto, requester, extractRequestMeta(req));
  }

  @Get('summary')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER, Role.TENANT, Role.VENDOR)
  @ApiOperation({ summary: 'Role-aware dashboard KPI summary (strictly scoped by role)' })
  @ApiResponse({
    status: 200,
    description: '{ data, meta: { from, to, asOf, generatedAt, scope } }',
  })
  async summary(
    @Query() query: DashboardSummaryQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.dashboardService.getSummary(query, requester);
  }

  @Get('trends')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({ summary: 'Zero-filled monthly time-series trends (max 36 months)' })
  async trends(
    @Query() query: DashboardTrendsQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.dashboardService.getTrends(query, requester);
  }

  @Get('attention')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({
    summary: 'Prioritized needs-action attention list using DashboardSettings thresholds',
  })
  async attention(
    @Query('asOf') asOf: string | undefined,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.dashboardService.getAttentionList(asOf, requester);
  }

  @Get('properties')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({ summary: 'Sortable, paginated property comparison table (OWNER scoped to own)' })
  async properties(
    @Query() query: DashboardPropertiesQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.dashboardService.getPropertiesComparison(query, requester);
  }

  @Get('activity')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER, Role.TENANT, Role.VENDOR)
  @ApiOperation({ summary: 'Recent human-readable activity feed from audit logs (role-scoped)' })
  async activity(
    @Query('limit') limit: number | undefined,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.dashboardService.getActivityFeed(requester, limit ? Number(limit) : 30);
  }
}

@ApiTags('Reports')
@ApiBearerAuth()
@Controller('reports')
export class AnalyticsReportsController {
  constructor(
    private readonly reportsService: ReportsConsolidationService,
    private readonly billingReportsService: BillingReportsService,
    private readonly reportPdfService: ReportPdfService,
    private readonly settingsService: DashboardSettingsService,
    private readonly auditService: AuditService,
  ) {}

  private async streamCsv(
    res: Response,
    req: Request,
    requester: AuthenticatedUser,
    reportName: string,
    filename: string,
    headers: string[],
    rows: CsvCellValue[][],
  ): Promise<void> {
    const settings = await this.settingsService.getSettings();
    assertExportRowCap(rows.length, settings.exportRowCap);

    await this.auditService.log({
      userId: requester.id,
      action: AuditAction.REPORT_EXPORTED,
      entity: 'Report',
      entityId: reportName,
      after: { format: 'csv', rowCount: rows.length, path: req.originalUrl },
      ...extractRequestMeta(req),
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    createSafeCsvStream(headers, rows, settings.exportRowCap).pipe(res);
  }

  private async streamPdf(
    res: Response,
    req: Request,
    requester: AuthenticatedUser,
    reportName: string,
    filename: string,
    pdfBuffer: Buffer,
  ): Promise<void> {
    await this.auditService.log({
      userId: requester.id,
      action: AuditAction.REPORT_EXPORTED,
      entity: 'Report',
      entityId: reportName,
      after: { format: 'pdf', sizeBytes: pdfBuffer.length, path: req.originalUrl },
      ...extractRequestMeta(req),
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(pdfBuffer.length));
    Readable.from(pdfBuffer).pipe(res);
  }

  @Get('occupancy')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({ summary: 'Occupancy snapshot and per-unit vacancy list (supports ?format=csv)' })
  async occupancy(
    @Query() query: AnalyticsReportQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const data = await this.reportsService.getOccupancyReport(query, requester);
    if (query.format === 'csv') {
      return this.streamCsv(
        res,
        req,
        requester,
        'occupancy',
        'occupancy.csv',
        ['propertyName', 'unitNumber', 'baseRent', 'vacantSince', 'daysVacant'],
        data.vacantUnits.map((u) => [
          u.propertyName,
          u.unitNumber,
          u.baseRent,
          u.vacantSince,
          u.daysVacant,
        ]),
      );
    }
    return res.json(data);
  }

  @Get('rent-roll')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({ summary: 'Rent roll per unit (supports ?format=csv and ?format=pdf)' })
  async rentRoll(
    @Query() query: AnalyticsReportQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const data = await this.reportsService.getRentRoll(query, requester);
    if (query.format === 'csv') {
      return this.streamCsv(
        res,
        req,
        requester,
        'rent-roll',
        'rent-roll.csv',
        [
          'propertyName',
          'unitNumber',
          'status',
          'tenantName',
          'leaseStart',
          'leaseEnd',
          'rentAmount',
          'depositAmount',
          'balance',
          'lastPaymentDate',
        ],
        data.allRows.map((r) => [
          r.propertyName,
          r.unitNumber,
          r.status,
          r.tenantName,
          r.leaseStart,
          r.leaseEnd,
          r.rentAmount,
          r.depositAmount,
          r.balance,
          r.lastPaymentDate,
        ]),
      );
    }
    if (query.format === 'pdf') {
      const pdf = await this.reportPdfService.generateRentRollPdf(data.asOf, data.allRows);
      return this.streamPdf(res, req, requester, 'rent-roll', 'rent-roll.pdf', pdf);
    }
    return res.json({ asOf: data.asOf, data: data.data, meta: data.meta });
  }

  @Get('lease-expiry')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({
    summary: 'Leases expiring within N days with renewal status (supports ?format=csv)',
  })
  async leaseExpiry(
    @Query() query: AnalyticsReportQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const data = await this.reportsService.getLeaseExpiryReport(query, requester);
    if (query.format === 'csv') {
      return this.streamCsv(
        res,
        req,
        requester,
        'lease-expiry',
        'lease-expiry.csv',
        [
          'propertyName',
          'unitNumber',
          'tenantName',
          'endDate',
          'daysRemaining',
          'rentAmount',
          'hasRenewalDraft',
        ],
        data.rows.map((r) => [
          r.propertyName,
          r.unitNumber,
          r.tenantName,
          r.endDate,
          r.daysRemaining,
          r.rentAmount,
          r.hasRenewalDraft,
        ]),
      );
    }
    return res.json(data);
  }

  @Get('tenant-payment-behavior')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({
    summary: 'Per-tenant payment timeliness & late fees (staff only; supports ?format=csv)',
  })
  async tenantBehavior(
    @Query() query: AnalyticsReportQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const data = await this.reportsService.getTenantPaymentBehavior(query);
    if (query.format === 'csv') {
      return this.streamCsv(
        res,
        req,
        requester,
        'tenant-payment-behavior',
        'tenant-payment-behavior.csv',
        [
          'tenantName',
          'totalPayments',
          'onTimeCount',
          'latePaymentCount',
          'onTimeRate',
          'averageDaysLate',
          'totalLateFees',
        ],
        data.rows.map((r) => [
          r.tenantName,
          r.totalPayments,
          r.onTimeCount,
          r.latePaymentCount,
          r.onTimeRate,
          r.averageDaysLate,
          r.totalLateFees,
        ]),
      );
    }
    return res.json(data);
  }

  @Get('vendor-performance')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'Vendor performance metrics report (supports ?format=csv)' })
  async vendorPerformance(
    @Query() query: AnalyticsReportQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const data = await this.reportsService.getVendorPerformanceReport(query);
    if (query.format === 'csv') {
      return this.streamCsv(
        res,
        req,
        requester,
        'vendor-performance',
        'vendor-performance.csv',
        [
          'name',
          'category',
          'jobsCompleted',
          'averageCost',
          'averageCompletionHours',
          'averageRating',
          'ratingCount',
        ],
        data.rows.map((r) => [
          r.name,
          r.category,
          r.jobsCompleted,
          r.averageCost,
          r.averageCompletionHours,
          r.averageRating,
          r.ratingCount,
        ]),
      );
    }
    return res.json(data);
  }

  @Get('expenses-by-category')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({
    summary: 'Recorded expenses grouped by category & cost bearer (supports ?format=csv)',
  })
  async expensesByCategory(
    @Query() query: AnalyticsReportQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const data = await this.reportsService.getExpensesByCategory(query, requester);
    if (query.format === 'csv') {
      return this.streamCsv(
        res,
        req,
        requester,
        'expenses-by-category',
        'expenses-by-category.csv',
        ['category', 'count', 'totalAmount'],
        data.categories.map((c) => [c.category, c.count, c.totalAmount]),
      );
    }
    return res.json(data);
  }

  @Get('owner-summary')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.OWNER)
  @ApiOperation({
    summary: 'Single owner portfolio summary (supports ?format=csv and ?format=pdf)',
  })
  async ownerSummary(
    @Query() query: AnalyticsReportQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const data = await this.reportsService.getOwnerSummary(query, requester);
    if (query.format === 'csv') {
      return this.streamCsv(
        res,
        req,
        requester,
        'owner-summary',
        'owner-summary.csv',
        [
          'ownerName',
          'from',
          'to',
          'grossRentCollected',
          'ownerLateFees',
          'managementFees',
          'expensesDeducted',
          'netStatementsTotal',
          'totalPayoutsReceived',
        ],
        [
          [
            data.ownerName,
            data.from,
            data.to,
            data.grossRentCollected,
            data.ownerLateFees,
            data.managementFees,
            data.expensesDeducted,
            data.netStatementsTotal,
            data.totalPayoutsReceived,
          ],
        ],
      );
    }
    if (query.format === 'pdf') {
      const pdf = await this.reportPdfService.generateOwnerSummaryPdf(data);
      return this.streamPdf(res, req, requester, 'owner-summary', 'owner-summary.pdf', pdf);
    }
    return res.json(data);
  }

  @Get('arrears/export')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'Export arrears aging report as CSV or PDF' })
  async exportArrears(
    @Query('format') format: 'csv' | 'pdf' = 'pdf',
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const report = await this.billingReportsService.getArrearsReport();
    if (format === 'csv') {
      return this.streamCsv(
        res,
        req,
        requester,
        'arrears',
        'arrears.csv',
        ['tenantName', 'current', 'days1To30', 'days31To60', 'days61To90', 'days90Plus', 'total'],
        report.tenants.map((t) => [
          t.tenantName,
          t.buckets.current,
          t.buckets.days1To30,
          t.buckets.days31To60,
          t.buckets.days61To90,
          t.buckets.days90Plus,
          t.buckets.total,
        ]),
      );
    }
    const pdf = await this.reportPdfService.generateArrearsPdf(
      report.asOf,
      report.totals,
      report.tenants,
    );
    return this.streamPdf(res, req, requester, 'arrears', 'arrears.pdf', pdf);
  }

  @Get('health')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @ApiOperation({
    summary: 'Live cross-report consistency checks proving numbers match across modules & ledger',
  })
  async health(@Query('asOf') asOf?: string) {
    return this.reportsService.getReportsHealth(asOf);
  }
}
