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
import { BillingReasonDto } from './dto/reason.dto';
import { RecordPaymentDto } from './dto/record-payment.dto';
import { RunBillingJobDto } from './dto/run-billing-job.dto';
import { PAYMENT_RECORDER, PaymentRecorder } from './interfaces/payment-recorder.interface';
import { InvoiceGenerationService } from './invoice-generation.service';
import { LateFeeService } from './late-fee.service';
import { PaymentsService } from './payments.service';

@ApiTags('Invoices')
@ApiBearerAuth()
@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly invoiceGenerationService: InvoiceGenerationService,
    private readonly lateFeeService: LateFeeService,
    private readonly paymentsService: PaymentsService,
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

  @Post('late-fees/run')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Manually trigger idempotent daily overdue & late-fee job (disabled in prod)',
  })
  @ApiResponse({ status: 200, description: 'Late fee run summary' })
  @ApiResponse({ status: 403, description: 'Forbidden or disabled in production' })
  async runLateFees(@Body() dto: RunBillingJobDto) {
    return this.lateFeeService.runManual(dto.date);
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

  @Post(':id/void')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Void an unpaid invoice (ADMIN, ACCOUNTANT)' })
  @ApiResponse({ status: 200, description: 'Invoice voided' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 409, description: 'Invoice already VOID or has completed payments' })
  async voidInvoice(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BillingReasonDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.paymentsService.voidInvoice(id, dto.reason, requester, extractRequestMeta(req));
  }

  @Post(':id/waive-late-fee')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Waive an invoice late fee with reason and recalculate totals (audited)',
  })
  @ApiResponse({ status: 200, description: 'Late fee waived' })
  @ApiResponse({ status: 400, description: 'No late fee on this invoice' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Invoice not found' })
  @ApiResponse({ status: 409, description: 'Invoice is VOID' })
  async waiveLateFee(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BillingReasonDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.paymentsService.waiveLateFee(id, dto.reason, requester, extractRequestMeta(req));
  }
}
