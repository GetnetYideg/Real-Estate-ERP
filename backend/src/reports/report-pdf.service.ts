import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingSettingsService } from '../billing/billing-settings.service';
import { AgingBuckets } from '../billing/billing-reports.service';
import { AppConfig } from '../config/configuration';
import { renderArrearsPdf } from './templates/arrears.template';
import { renderOwnerSummaryPdf } from './templates/owner-summary.template';
import { renderRentRollPdf } from './templates/rent-roll.template';

@Injectable()
export class ReportPdfService {
  private readonly companyName: string;
  private readonly locale: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly billingSettingsService: BillingSettingsService,
  ) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.companyName = app?.companyName ?? 'Real Estate Management ERP';
    this.locale = app?.locale ?? 'en-US';
  }

  async generateRentRollPdf(
    asOf: string,
    rows: Array<{
      propertyName: string;
      unitNumber: string;
      status: string;
      tenantName: string | null;
      rentAmount: number | null;
      balance: number;
    }>,
  ): Promise<Buffer> {
    const settings = await this.billingSettingsService.getSettings();
    return renderRentRollPdf({
      companyName: this.companyName,
      currency: settings.currency,
      locale: this.locale,
      asOf,
      rows,
    });
  }

  async generateOwnerSummaryPdf(summary: {
    ownerName: string;
    from: string;
    to: string;
    grossRentCollected: number;
    managementFees: number;
    ownerLateFees: number;
    expensesDeducted: number;
    netStatementsTotal: number;
    totalPayoutsReceived: number;
  }): Promise<Buffer> {
    const settings = await this.billingSettingsService.getSettings();
    return renderOwnerSummaryPdf({
      companyName: this.companyName,
      currency: settings.currency,
      locale: this.locale,
      summary,
    });
  }

  async generateArrearsPdf(
    asOf: string,
    totals: AgingBuckets,
    tenants: Array<{ tenantName: string; buckets: AgingBuckets }>,
  ): Promise<Buffer> {
    const settings = await this.billingSettingsService.getSettings();
    return renderArrearsPdf({
      companyName: this.companyName,
      currency: settings.currency,
      locale: this.locale,
      asOf,
      totals,
      tenants,
    });
  }
}
