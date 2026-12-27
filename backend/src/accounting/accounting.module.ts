import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { AccountingReportsService } from './accounting-reports.service';
import { AccountingSettingsService } from './accounting-settings.service';
import {
  AccountingReportsController,
  AccountingSettingsController,
  AccountsController,
  FiscalPeriodsController,
  JournalEntriesController,
  LedgerController,
  OwnerStatementsController,
  OwnersAccountingController,
  PayoutsController,
} from './accounting.controllers';
import { AccountsService } from './accounts.service';
import { FiscalPeriodsService } from './fiscal-periods.service';
import { LedgerReconciliationService } from './ledger-reconciliation.service';
import { LedgerService } from './ledger.service';
import { OwnerStatementsService } from './owner-statements.service';
import { PostingService } from './posting.service';
import { PostingSubscriber } from './posting.subscriber';
import { StatementPdfService } from './statement-pdf.service';

@Module({
  imports: [BillingModule],
  controllers: [
    AccountingSettingsController,
    AccountsController,
    JournalEntriesController,
    LedgerController,
    FiscalPeriodsController,
    OwnerStatementsController,
    PayoutsController,
    OwnersAccountingController,
    AccountingReportsController,
  ],
  providers: [
    AccountingSettingsService,
    AccountsService,
    LedgerService,
    PostingService,
    PostingSubscriber,
    FiscalPeriodsService,
    LedgerReconciliationService,
    OwnerStatementsService,
    StatementPdfService,
    AccountingReportsService,
  ],
  exports: [
    AccountingSettingsService,
    AccountsService,
    LedgerService,
    PostingService,
    FiscalPeriodsService,
    LedgerReconciliationService,
    OwnerStatementsService,
    StatementPdfService,
    AccountingReportsService,
  ],
})
export class AccountingModule {}
