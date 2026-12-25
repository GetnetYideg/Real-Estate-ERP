import { AuthenticatedUser, RequestMeta } from '../../common';
import { InvoiceView, PaymentView } from '../billing.select';
import { RecordPaymentDto } from '../dto/record-payment.dto';

export const PAYMENT_RECORDER = Symbol('PAYMENT_RECORDER');

export interface RecordPaymentResult {
  payment: PaymentView;
  invoice: InvoiceView;
  creditCreated: number;
}

/**
 * Abstraction for recording payments so an external payment gateway
 * (Stripe, mobile money webhook, etc.) can plug in later without changing controllers.
 */
export interface PaymentRecorder {
  recordPayment(
    invoiceId: string,
    dto: RecordPaymentDto,
    requester: AuthenticatedUser,
    meta?: RequestMeta,
    referenceNow?: Date,
  ): Promise<RecordPaymentResult>;
}
