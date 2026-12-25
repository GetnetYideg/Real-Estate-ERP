import { Module } from '@nestjs/common';
import { BillingSettingsController } from './billing-settings.controller';
import { BillingSettingsService } from './billing-settings.service';
import { InvoiceGenerationService } from './invoice-generation.service';
import { InvoicesController } from './invoices.controller';
import { NumberSequenceService } from './number-sequence.service';

@Module({
  controllers: [BillingSettingsController, InvoicesController],
  providers: [BillingSettingsService, NumberSequenceService, InvoiceGenerationService],
  exports: [BillingSettingsService, NumberSequenceService, InvoiceGenerationService],
})
export class BillingModule {}
