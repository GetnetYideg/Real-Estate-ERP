import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module';
import { BillingModule } from '../billing/billing.module';
import { AnalyticsQueriesService } from './analytics-queries.service';
import { DashboardCacheService } from './dashboard-cache.service';
import { DashboardSettingsService } from './dashboard-settings.service';
import { DashboardService } from './dashboard.service';
import { ReportPdfService } from './report-pdf.service';
import { ReportsConsolidationService } from './reports-consolidation.service';
import { AnalyticsReportsController, DashboardController } from './reports.controllers';

@Module({
  imports: [BillingModule, AccountingModule],
  controllers: [DashboardController, AnalyticsReportsController],
  providers: [
    DashboardCacheService,
    DashboardSettingsService,
    AnalyticsQueriesService,
    DashboardService,
    ReportsConsolidationService,
    ReportPdfService,
  ],
  exports: [
    DashboardCacheService,
    DashboardSettingsService,
    AnalyticsQueriesService,
    DashboardService,
    ReportsConsolidationService,
    ReportPdfService,
  ],
})
export class ReportsModule {}
