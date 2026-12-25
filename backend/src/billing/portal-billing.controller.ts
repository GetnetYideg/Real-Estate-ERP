import { Controller, Get, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Response } from 'express';
import { Readable } from 'stream';
import { AuthenticatedUser, CurrentUser, Roles } from '../common';
import { BillingPdfService } from './billing-pdf.service';
import { BillingQueriesService } from './billing-queries.service';
import { ListInvoicesQueryDto } from './dto/list-invoices-query.dto';
import { ListPaymentsQueryDto } from './dto/list-payments-query.dto';
import { TenantStatementQueryDto } from './dto/reports-query.dto';

@ApiTags('Tenants')
@ApiBearerAuth()
@Controller('tenants')
export class TenantsBillingController {
  constructor(
    private readonly billingQueriesService: BillingQueriesService,
    private readonly billingPdfService: BillingPdfService,
  ) {}

  @Get('me/invoices')
  @Roles(Role.TENANT)
  @ApiOperation({ summary: 'List invoices for the authenticated tenant' })
  @ApiResponse({ status: 200, description: 'Paginated tenant invoices' })
  async myInvoices(
    @Query() query: ListInvoicesQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.billingQueriesService.listInvoices(query, requester);
  }

  @Get('me/payments')
  @Roles(Role.TENANT)
  @ApiOperation({ summary: 'List payments made by the authenticated tenant' })
  @ApiResponse({ status: 200, description: 'Paginated tenant payments' })
  async myPayments(
    @Query() query: ListPaymentsQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.billingQueriesService.listPayments(query, requester);
  }

  @Get('me/balance')
  @Roles(Role.TENANT)
  @ApiOperation({ summary: 'Get total owed, available credit, and net balance for current tenant' })
  @ApiResponse({ status: 200, description: 'Tenant balance summary' })
  async myBalance(@CurrentUser() requester: AuthenticatedUser) {
    return this.billingQueriesService.getTenantBalance(requester);
  }

  @Get(':id/statement')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER, Role.TENANT)
  @ApiOperation({
    summary: 'Tenant statement (invoices, payments, running balance) as JSON or PDF',
  })
  @ApiResponse({ status: 200, description: 'JSON statement or application/pdf stream' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Tenant not found' })
  async statement(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: TenantStatementQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Res() res: Response,
  ): Promise<void> {
    const statement = await this.billingQueriesService.getTenantStatement(
      id,
      query.from,
      query.to,
      requester,
    );

    if (query.format === 'pdf') {
      const pdfBuffer = await this.billingPdfService.generateStatementPdf(statement);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="statement-${id.slice(0, 8)}-${query.from}-to-${query.to}.pdf"`,
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Length', String(pdfBuffer.length));
      Readable.from(pdfBuffer).pipe(res);
      return;
    }

    res.json(statement);
  }
}

@ApiTags('Owners')
@ApiBearerAuth()
@Controller('owners')
export class OwnersBillingController {
  constructor(private readonly billingQueriesService: BillingQueriesService) {}

  @Get('me/payments')
  @Roles(Role.OWNER)
  @ApiOperation({
    summary: 'List payments received for the authenticated owner properties (read-only)',
  })
  @ApiResponse({ status: 200, description: 'Paginated owner property payments' })
  async myPayments(
    @Query() query: ListPaymentsQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.billingQueriesService.listPayments(query, requester);
  }
}
