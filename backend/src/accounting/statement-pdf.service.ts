import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingSettingsService } from '../billing/billing-settings.service';
import { AppConfig } from '../config/configuration';
import { OwnerStatementView } from './owner-statements.service';
import { renderOwnerStatementPdf } from './templates/owner-statement.template';

@Injectable()
export class StatementPdfService {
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

  async generateOwnerStatementPdf(statement: OwnerStatementView): Promise<Buffer> {
    const settings = await this.billingSettingsService.getSettings();
    return renderOwnerStatementPdf({
      companyName: this.companyName,
      currency: settings.currency,
      locale: this.locale,
      statement,
    });
  }
}
