import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../common';
import { RunBillingJobDto } from './dto/run-billing-job.dto';
import { InvoiceGenerationService } from './invoice-generation.service';

@ApiTags('Invoices')
@ApiBearerAuth()
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoiceGenerationService: InvoiceGenerationService) {}

  @Post('generate')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Manually trigger idempotent daily rent invoice generation (disabled in prod)',
    description:
      'Invoice status transitions: ISSUED -> PARTIALLY_PAID/PAID/OVERDUE/VOID; PARTIALLY_PAID -> PAID/OVERDUE/ISSUED; OVERDUE -> PARTIALLY_PAID/PAID/ISSUED/VOID; PAID -> recomputed on reversal; VOID is final.',
  })
  @ApiResponse({
    status: 200,
    description: 'Generation summary { runDate, created, skipped, failed }',
  })
  @ApiResponse({ status: 403, description: 'Forbidden or disabled in production' })
  async generate(@Body() dto: RunBillingJobDto) {
    return this.invoiceGenerationService.runManual(dto.date);
  }
}
