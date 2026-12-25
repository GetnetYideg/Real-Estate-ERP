import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../common';
import { BillingReportsService } from './billing-reports.service';
import { CollectionRateQueryDto } from './dto/reports-query.dto';

@ApiTags('Reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly billingReportsService: BillingReportsService) {}

  @Get('arrears')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({
    summary:
      'Overdue balances grouped by tenant and aging buckets (current, 1-30, 31-60, 61-90, 90+ days)',
  })
  @ApiResponse({ status: 200, description: 'Arrears aging report' })
  async arrears() {
    return this.billingReportsService.getArrearsReport();
  }

  @Get('collection-rate')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'Billed vs collected rent for a month, overall and per property' })
  @ApiResponse({ status: 200, description: 'Collection rate report' })
  async collectionRate(@Query() query: CollectionRateQueryDto) {
    return this.billingReportsService.getCollectionRateReport(query.month);
  }
}
