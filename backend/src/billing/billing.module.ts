import { Module } from '@nestjs/common';
import { BillingSettingsController } from './billing-settings.controller';
import { BillingSettingsService } from './billing-settings.service';
import { PAYMENT_RECORDER } from './interfaces/payment-recorder.interface';
import { InvoiceGenerationService } from './invoice-generation.service';
import { InvoicesController } from './invoices.controller';
import { NumberSequenceService } from './number-sequence.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  controllers: [BillingSettingsController, InvoicesController, PaymentsController],
  providers: [
    BillingSettingsService,
    NumberSequenceService,
    InvoiceGenerationService,
    PaymentsService,
    {
      provide: PAYMENT_RECORDER,
      useExisting: PaymentsService,
    },
  ],
  exports: [
    BillingSettingsService,
    NumberSequenceService,
    InvoiceGenerationService,
    PaymentsService,
    PAYMENT_RECORDER,
  ],
})
export class BillingModule {}
