import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthenticatedUser, CurrentUser, Roles } from '../common';
import {
  ListExpensesQueryDto,
  ListWorkOrdersQueryDto,
  MaintenanceCostReportQueryDto,
} from './dto/list-work-orders-query.dto';
import { RunMaintenanceJobDto } from './dto/work-order-actions.dto';
import { MaintenanceMonitorService } from './maintenance-monitor.service';
import { MaintenanceReportsService } from './maintenance-reports.service';
import { WorkOrdersService } from './work-orders.service';

@ApiTags('Expenses')
@ApiBearerAuth()
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly workOrdersService: WorkOrdersService) {}

  @Get()
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({ summary: 'List expenses with filters and pagination (OWNER scoped to own)' })
  @ApiResponse({ status: 200, description: 'Paginated expenses' })
  async findAll(@Query() query: ListExpensesQueryDto, @CurrentUser() requester: AuthenticatedUser) {
    return this.workOrdersService.listExpenses(query, requester);
  }
}

@ApiTags('Maintenance Jobs')
@ApiBearerAuth()
@Controller('maintenance/jobs')
export class MaintenanceJobsController {
  constructor(private readonly monitorService: MaintenanceMonitorService) {}

  @Post('run')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Manually trigger idempotent SLA / quote-expiry monitor job (disabled in prod)',
  })
  @ApiResponse({ status: 200, description: 'Monitor run summary' })
  @ApiResponse({ status: 403, description: 'Forbidden or disabled in production' })
  async run(@Body() dto: RunMaintenanceJobDto) {
    return this.monitorService.runManual(dto.now);
  }
}

@ApiTags('Reports')
@ApiBearerAuth()
@Controller('reports')
export class MaintenanceReportsController {
  constructor(private readonly reportsService: MaintenanceReportsService) {}

  @Get('maintenance-cost')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({
    summary: 'Maintenance cost report grouped by property, unit, category, or vendor',
  })
  @ApiResponse({ status: 200, description: 'Grouped maintenance costs' })
  async costReport(@Query() query: MaintenanceCostReportQueryDto) {
    return this.reportsService.getCostReport(query);
  }

  @Get('maintenance-summary')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({
    summary: 'Open counts by priority, SLA/overdue counts, avg times, and recurring-issue units',
  })
  @ApiResponse({ status: 200, description: 'Maintenance KPI summary' })
  async summaryReport() {
    return this.reportsService.getSummaryReport();
  }
}

@ApiTags('Tenants')
@ApiBearerAuth()
@Controller('tenants')
export class TenantsMaintenanceController {
  constructor(private readonly workOrdersService: WorkOrdersService) {}

  @Get('me/work-orders')
  @Roles(Role.TENANT)
  @ApiOperation({ summary: 'List work orders reported by the authenticated tenant' })
  async myWorkOrders(
    @Query() query: ListWorkOrdersQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.workOrdersService.findAll(query, requester);
  }
}

@ApiTags('Vendors')
@ApiBearerAuth()
@Controller('vendors')
export class VendorsMaintenanceController {
  constructor(private readonly workOrdersService: WorkOrdersService) {}

  @Get('me/work-orders')
  @Roles(Role.VENDOR)
  @ApiOperation({ summary: 'List work orders assigned to the authenticated vendor' })
  async myWorkOrders(
    @Query() query: ListWorkOrdersQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.workOrdersService.findAll(query, requester);
  }
}

@ApiTags('Owners')
@ApiBearerAuth()
@Controller('owners')
export class OwnersMaintenanceController {
  constructor(private readonly workOrdersService: WorkOrdersService) {}

  @Get('me/work-orders')
  @Roles(Role.OWNER)
  @ApiOperation({ summary: 'List work orders on the authenticated owner properties (read-only)' })
  async myWorkOrders(
    @Query() query: ListWorkOrdersQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.workOrdersService.findAll(query, requester);
  }
}
