import { Module } from '@nestjs/common';
import { BillingPdfService } from './billing-pdf.service';
import { BillingSettingsController } from './billing-settings.controller';
import { BillingSettingsService } from './billing-settings.service';
import { PAYMENT_RECORDER } from './interfaces/payment-recorder.interface';
import { InvoiceGenerationService } from './invoice-generation.service';
import { InvoicesController } from './invoices.controller';
import { LateFeeService } from './late-fee.service';
import { NumberSequenceService } from './number-sequence.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  controllers: [BillingSettingsController, InvoicesController, PaymentsController],
  providers: [
    BillingSettingsService,
    BillingPdfService,
    NumberSequenceService,
    InvoiceGenerationService,
    LateFeeService,
    PaymentsService,
    {
      provide: PAYMENT_RECORDER,
      useExisting: PaymentsService,
    },
  ],
  exports: [
    BillingSettingsService,
    BillingPdfService,
    NumberSequenceService,
    InvoiceGenerationService,
    LateFeeService,
    PaymentsService,
    PAYMENT_RECORDER,
  ],
})
export class BillingModule {}
