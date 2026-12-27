import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { AccountingReportsService, toCsv } from './accounting-reports.service';
import { AccountingSettingsService } from './accounting-settings.service';
import { AccountsService } from './accounts.service';
import {
  AccountingReasonDto,
  AddStatementAdjustmentDto,
  CreateAccountDto,
  CreateManualJournalEntryDto,
  DateRangeReportQueryDto,
  GenerateOwnerStatementsDto,
  ListJournalEntriesQueryDto,
  ListOwnerStatementsQueryDto,
  ReconcileLedgerDto,
  RecordPayoutDto,
  UpdateAccountDto,
  UpdateAccountingSettingsDto,
} from './dto/accounting.dto';
import { FiscalPeriodsService } from './fiscal-periods.service';
import { LedgerReconciliationService } from './ledger-reconciliation.service';
import { LedgerService } from './ledger.service';
import { OwnerStatementsService } from './owner-statements.service';
import { StatementPdfService } from './statement-pdf.service';

@ApiTags('Accounting Settings')
@ApiBearerAuth()
@Controller('accounting/settings')
export class AccountingSettingsController {
  constructor(private readonly settingsService: AccountingSettingsService) {}

  @Get()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Get global accounting settings (ADMIN only)' })
  async getSettings() {
    return this.settingsService.getSettings();
  }

  @Patch()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Update global accounting settings (ADMIN only)' })
  async updateSettings(
    @Body() dto: UpdateAccountingSettingsDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.settingsService.updateSettings(dto, requester, extractRequestMeta(req));
  }
}

@ApiTags('Accounts (Chart of Accounts)')
@ApiBearerAuth()
@Controller('accounts')
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Get()
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'List chart of accounts' })
  async findAll() {
    return this.accountsService.findAll();
  }

  @Post()
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a non-system account' })
  async create(
    @Body() dto: CreateAccountDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.accountsService.create(dto, requester, extractRequestMeta(req));
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @ApiOperation({
    summary: 'Update account name, parent, or active state (system accounts protected)',
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAccountDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.accountsService.update(id, dto, requester, extractRequestMeta(req));
  }
}

@ApiTags('Journal Entries & Ledger')
@ApiBearerAuth()
@Controller('journal-entries')
export class JournalEntriesController {
  constructor(private readonly ledgerService: LedgerService) {}

  @Post()
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Post a balanced MANUAL journal entry (append-only)' })
  async create(
    @Body() dto: CreateManualJournalEntryDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.ledgerService.postManualEntry(dto, requester, extractRequestMeta(req));
  }

  @Get()
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'List journal entries with filters and pagination' })
  async findAll(@Query() query: ListJournalEntriesQueryDto) {
    return this.ledgerService.findAllEntries(query);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'Get journal entry with lines' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.ledgerService.findOneEntry(id);
  }

  @Post(':id/reverse')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reverse a POSTED journal entry once' })
  async reverse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AccountingReasonDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.ledgerService.reverseEntry(
      id,
      dto.reason,
      dto.entryDate ?? new Date(),
      requester.id,
      { meta: extractRequestMeta(req) },
    );
  }
}

@ApiTags('Journal Entries & Ledger')
@ApiBearerAuth()
@Controller('ledger')
export class LedgerController {
  constructor(
    private readonly ledgerService: LedgerService,
    private readonly reconciliationService: LedgerReconciliationService,
  ) {}

  @Get('accounts/:id')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'Account ledger with running balance and date range' })
  async accountLedger(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.ledgerService.getAccountLedger(id, from, to);
  }

  @Post('reconcile')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Run ledger reconciliation check (read-only) or fix mode (disabled in production)',
  })
  async reconcile(@Body() dto: ReconcileLedgerDto) {
    return this.reconciliationService.runManual(dto.mode, dto.date);
  }
}

@ApiTags('Fiscal Periods')
@ApiBearerAuth()
@Controller('fiscal-periods')
export class FiscalPeriodsController {
  constructor(private readonly fiscalPeriodsService: FiscalPeriodsService) {}

  @Get()
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'List fiscal periods' })
  async findAll() {
    return this.fiscalPeriodsService.findAll();
  }

  @Post(':id/close')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Close a fiscal period (blocked if DRAFT statements or unposted events exist)',
  })
  async close(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.fiscalPeriodsService.closePeriod(id, requester, extractRequestMeta(req));
  }

  @Post(':id/reopen')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reopen a CLOSED fiscal period (ADMIN only; reason required)' })
  async reopen(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AccountingReasonDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.fiscalPeriodsService.reopenPeriod(
      id,
      dto.reason,
      requester,
      extractRequestMeta(req),
    );
  }
}

@ApiTags('Owner Statements & Payouts')
@ApiBearerAuth()
@Controller('owner-statements')
export class OwnerStatementsController {
  constructor(
    private readonly statementsService: OwnerStatementsService,
    private readonly statementPdfService: StatementPdfService,
  ) {}

  @Post('generate')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Generate/regenerate DRAFT owner statements for a period (omitting ownerId generates all)',
    description:
      'Transitions: (none)->DRAFT, DRAFT->FINALIZED|VOID, FINALIZED->PAID|VOID, PAID->FINALIZED (payout reversal), VOID final.',
  })
  async generate(
    @Body() dto: GenerateOwnerStatementsDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.statementsService.generateStatements(dto, requester, extractRequestMeta(req));
  }

  @Get()
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({ summary: 'List owner statements (OWNER sees only own FINALIZED/PAID)' })
  async findAll(
    @Query() query: ListOwnerStatementsQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.statementsService.findAll(query, requester);
  }

  @Get(':id/pdf')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({ summary: 'Download owner statement PDF (ownership & status checked)' })
  @ApiResponse({ status: 200, description: 'application/pdf stream' })
  async downloadPdf(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Res() res: Response,
  ): Promise<void> {
    const stmt = await this.statementsService.findOne(id, requester);
    const pdfBuffer = await this.statementPdfService.generateOwnerStatementPdf(stmt);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${stmt.statementNumber}.pdf"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(pdfBuffer.length));
    Readable.from(pdfBuffer).pipe(res);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({ summary: 'Get owner statement detail with reconciliation block' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.statementsService.findOne(id, requester);
  }

  @Post(':id/adjustments')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add an ADJUSTMENT line to a DRAFT owner statement' })
  async addAdjustment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddStatementAdjustmentDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.statementsService.addAdjustment(id, dto, requester, extractRequestMeta(req));
  }

  @Post(':id/finalize')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Finalize a DRAFT owner statement, lock numbers, post fee, notify owner',
  })
  async finalize(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.statementsService.finalize(id, requester, extractRequestMeta(req));
  }

  @Post(':id/payouts')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Record a payout against a FINALIZED owner statement (row-locked)' })
  async recordPayout(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordPayoutDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.statementsService.recordPayout(id, dto, requester, extractRequestMeta(req));
  }

  @Post(':id/void')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Void a statement (no completed payouts), release source links' })
  async voidStatement(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AccountingReasonDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.statementsService.voidStatement(id, dto.reason, requester, extractRequestMeta(req));
  }
}

@ApiTags('Owner Statements & Payouts')
@ApiBearerAuth()
@Controller('payouts')
export class PayoutsController {
  constructor(private readonly statementsService: OwnerStatementsService) {}

  @Post(':id/reverse')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reverse a COMPLETED payout and revert PAID statement to FINALIZED' })
  async reverse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AccountingReasonDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.statementsService.reversePayout(
      id,
      dto.reason,
      dto.entryDate,
      requester,
      extractRequestMeta(req),
    );
  }
}

@ApiTags('Owners')
@ApiBearerAuth()
@Controller('owners')
export class OwnersAccountingController {
  constructor(
    private readonly statementsService: OwnerStatementsService,
    private readonly statementPdfService: StatementPdfService,
  ) {}

  @Get('me/statements')
  @Roles(Role.OWNER)
  @ApiOperation({ summary: 'List FINALIZED and PAID statements for authenticated owner' })
  async myStatements(
    @Query() query: ListOwnerStatementsQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.statementsService.findAll(query, requester);
  }

  @Get('me/statements/:id/pdf')
  @Roles(Role.OWNER)
  @ApiOperation({ summary: 'Download PDF for authenticated owner statement' })
  async myStatementPdf(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Res() res: Response,
  ): Promise<void> {
    const stmt = await this.statementsService.findOne(id, requester);
    const pdfBuffer = await this.statementPdfService.generateOwnerStatementPdf(stmt);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${stmt.statementNumber}.pdf"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(pdfBuffer.length));
    Readable.from(pdfBuffer).pipe(res);
  }

  @Get('me/statements/:id')
  @Roles(Role.OWNER)
  @ApiOperation({ summary: 'Get authenticated owner statement detail' })
  async myStatement(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.statementsService.findOne(id, requester);
  }

  @Get('me/payouts')
  @Roles(Role.OWNER)
  @ApiOperation({ summary: 'List payouts received by authenticated owner' })
  async myPayouts(@CurrentUser() requester: AuthenticatedUser) {
    return this.statementsService.listOwnerPayouts(requester.id);
  }
}

@ApiTags('Reports')
@ApiBearerAuth()
@Controller('reports')
export class AccountingReportsController {
  constructor(private readonly reportsService: AccountingReportsService) {}

  private sendCsv(res: Response, filename: string, csv: string): void {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Get('trial-balance')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'Trial balance (supports ?format=csv)' })
  async trialBalance(@Query() query: DateRangeReportQueryDto, @Res() res: Response) {
    const data = await this.reportsService.getTrialBalance(query.asOf);
    if (query.format === 'csv') {
      const csv = toCsv(
        ['code', 'name', 'type', 'debit', 'credit', 'balance'],
        data.accounts.map((a) => [a.code, a.name, a.type, a.debit, a.credit, a.balance]),
      );
      return this.sendCsv(res, 'trial-balance.csv', csv);
    }
    return res.json(data);
  }

  @Get('income-statement')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'Company income statement (supports ?format=csv)' })
  async incomeStatement(@Query() query: DateRangeReportQueryDto, @Res() res: Response) {
    const data = await this.reportsService.getIncomeStatement(query);
    if (query.format === 'csv') {
      const csv = toCsv(
        ['code', 'name', 'type', 'amount'],
        [...data.income, ...data.expenses].map((a) => [a.code, a.name, a.type, a.amount]),
      );
      return this.sendCsv(res, 'income-statement.csv', csv);
    }
    return res.json(data);
  }

  @Get('balance-sheet')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'Balance sheet (supports ?format=csv)' })
  async balanceSheet(@Query() query: DateRangeReportQueryDto, @Res() res: Response) {
    const data = await this.reportsService.getBalanceSheet(query.asOf);
    if (query.format === 'csv') {
      const csv = toCsv(
        ['section', 'code', 'name', 'balance'],
        [
          ...data.assets.map((a) => ['ASSET', a.code, a.name, a.balance]),
          ...data.liabilities.map((a) => ['LIABILITY', a.code, a.name, a.balance]),
          ...data.equity.map((a) => ['EQUITY', a.code, a.name, a.balance]),
          ['EQUITY', 'CURRENT', 'Current Period Earnings', data.currentPeriodEarnings],
        ],
      );
      return this.sendCsv(res, 'balance-sheet.csv', csv);
    }
    return res.json(data);
  }

  @Get('receivables')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({
    summary: 'AR ledger vs Phase 4 invoice balances reconciliation (supports ?format=csv)',
  })
  async receivables(@Query() query: DateRangeReportQueryDto, @Res() res: Response) {
    const data = await this.reportsService.getReceivablesReconciliation();
    if (query.format === 'csv') {
      const csv = toCsv(
        ['accountCode', 'ledgerBalance', 'subledgerInvoiceTotal', 'difference', 'reconciled'],
        [
          [
            data.accountCode,
            data.ledgerBalance,
            data.subledgerInvoiceTotal,
            data.difference,
            data.reconciled,
          ],
        ],
      );
      return this.sendCsv(res, 'receivables.csv', csv);
    }
    return res.json(data);
  }

  @Get('owner-funds')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'Owner Funds Payable per owner (supports ?format=csv)' })
  async ownerFunds(@Query() query: DateRangeReportQueryDto, @Res() res: Response) {
    const data = await this.reportsService.getOwnerFundsReport(query.asOf);
    if (query.format === 'csv') {
      const csv = toCsv(
        [
          'ownerId',
          'ownerName',
          'ledgerBalance',
          'finalizedUnpaidStatements',
          'unreleasedCollectionsDelta',
        ],
        data.owners.map((o) => [
          o.ownerId,
          o.ownerName,
          o.ledgerBalance,
          o.finalizedUnpaidStatements,
          o.unreleasedCollectionsDelta,
        ]),
      );
      return this.sendCsv(res, 'owner-funds.csv', csv);
    }
    return res.json(data);
  }

  @Get('property-profitability')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({
    summary: 'Per-property profitability (OWNER scoped to own; supports ?format=csv)',
  })
  async propertyProfitability(
    @Query() query: DateRangeReportQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const data = await this.reportsService.getPropertyProfitability(query, requester);
    if (query.format === 'csv') {
      const csv = toCsv(
        [
          'propertyId',
          'propertyName',
          'rentCollected',
          'lateFees',
          'managementFee',
          'expenses',
          'netToOwner',
        ],
        data.properties.map((p) => [
          p.propertyId,
          p.propertyName,
          p.rentCollected,
          p.lateFees,
          p.managementFee,
          p.expenses,
          p.netToOwner,
        ]),
      );
      return this.sendCsv(res, 'property-profitability.csv', csv);
    }
    return res.json(data);
  }

  @Get('cash-flow')
  @Roles(Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'Direct cash flow from Cash/Bank account lines (supports ?format=csv)' })
  async cashFlow(@Query() query: DateRangeReportQueryDto, @Res() res: Response) {
    const data = await this.reportsService.getCashFlow(query);
    if (query.format === 'csv') {
      const csv = toCsv(
        ['date', 'entryNumber', 'sourceType', 'description', 'inflow', 'outflow'],
        data.lines.map((l) => [
          l.date,
          l.entryNumber,
          l.sourceType,
          l.description,
          l.inflow,
          l.outflow,
        ]),
      );
      return this.sendCsv(res, 'cash-flow.csv', csv);
    }
    return res.json(data);
  }
}
