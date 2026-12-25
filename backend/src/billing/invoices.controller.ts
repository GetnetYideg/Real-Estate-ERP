import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { AuthenticatedUser, CurrentUser, Roles } from '../common';
import { extractRequestMeta } from '../common/utils/request.util';
import { RecordPaymentDto } from './dto/record-payment.dto';
import { RunBillingJobDto } from './dto/run-billing-job.dto';
import { PAYMENT_RECORDER, PaymentRecorder } from './interfaces/payment-recorder.interface';
import { InvoiceGenerationService } from './invoice-generation.service';

@ApiTags('Invoices')
@ApiBearerAuth()
@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly invoiceGenerationService: InvoiceGenerationService,
    @Inject(PAYMENT_RECORDER) private readonly paymentRecorder: PaymentRecorder,
  ) {}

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

  @Post(':id/payments')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Record a payment against an invoice (row-locked, creates credit on overpayment)',
  })
  @ApiResponse({ status: 201, description: 'Payment recorded' })
  @ApiResponse({ status: 400, description: 'Invalid amount or future paidAt' })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 409, description: 'Invoice is PAID or VOID' })
  async recordPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordPaymentDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.paymentRecorder.recordPayment(id, dto, requester, extractRequestMeta(req));
  }
}
