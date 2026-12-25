import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request, Response } from 'express';
import { Readable } from 'stream';
import { AuthenticatedUser, CurrentUser, Roles } from '../common';
import { extractRequestMeta } from '../common/utils/request.util';
import { BillingPdfService } from './billing-pdf.service';
import { BillingQueriesService } from './billing-queries.service';
import { ListPaymentsQueryDto } from './dto/list-payments-query.dto';
import { BillingReasonDto } from './dto/reason.dto';
import { PaymentsService } from './payments.service';

@ApiTags('Payments')
@ApiBearerAuth()
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly billingQueriesService: BillingQueriesService,
    private readonly billingPdfService: BillingPdfService,
  ) {}

  @Get()
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER, Role.TENANT)
  @ApiOperation({
    summary: 'List payments with filters and pagination (scoped by role/ownership)',
  })
  @ApiResponse({ status: 200, description: 'Paginated payment list' })
  async findAll(@Query() query: ListPaymentsQueryDto, @CurrentUser() requester: AuthenticatedUser) {
    return this.billingQueriesService.listPayments(query, requester);
  }

  @Get(':id/receipt')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER, Role.TENANT)
  @ApiOperation({ summary: 'Download payment receipt PDF (ownership-checked)' })
  @ApiResponse({ status: 200, description: 'Receipt PDF stream' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Payment not found' })
  async downloadReceipt(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Res() res: Response,
  ): Promise<void> {
    const payment = await this.billingQueriesService.getPaymentById(id, requester);
    const pdfBuffer = await this.billingPdfService.generateReceiptPdf(payment);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${payment.receiptNumber}.pdf"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(pdfBuffer.length));
    Readable.from(pdfBuffer).pipe(res);
  }

  @Post(':id/reverse')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Reverse a COMPLETED payment (ADMIN/ACCOUNTANT; restores invoice balance & claws back credit)',
  })
  @ApiResponse({ status: 200, description: 'Payment reversed' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Payment not found' })
  @ApiResponse({ status: 409, description: 'Payment already reversed' })
  async reverse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BillingReasonDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.paymentsService.reversePayment(id, dto.reason, requester, extractRequestMeta(req));
  }
}
