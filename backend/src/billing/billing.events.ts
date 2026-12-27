import { InvoiceType, PaymentMethod } from '@prisma/client';

/**
 * Domain event names reserved for Phase 6 (Accounting & Payouts) subscribers.
 * All events are emitted strictly AFTER the database transaction commits.
 */
export const BillingEvent = {
  INVOICE_ISSUED: 'invoice.issued',
  INVOICE_VOIDED: 'invoice.voided',
  LATE_FEE_APPLIED: 'late_fee.applied',
  LATE_FEE_WAIVED: 'late_fee.waived',
  PAYMENT_RECORDED: 'payment.recorded',
  PAYMENT_REVERSED: 'payment.reversed',
  CREDIT_APPLIED: 'credit.applied',
} as const;

export interface LateFeeWaivedEvent {
  invoiceId: string;
  invoiceNumber: string;
  leaseId: string;
  waivedAmount: number;
  reason: string;
}

export interface CreditAppliedEvent {
  creditApplicationId: string;
  creditId: string;
  invoiceId: string;
  tenantId: string;
  amount: number;
}

export interface InvoiceIssuedEvent {
  invoiceId: string;
  invoiceNumber: string;
  leaseId: string;
  type: InvoiceType;
  totalAmount: number;
  issueDate: string;
  dueDate: string;
}

export interface InvoiceVoidedEvent {
  invoiceId: string;
  invoiceNumber: string;
  leaseId: string;
  type: InvoiceType;
  amount: number;
  reason: string;
}

export interface LateFeeAppliedEvent {
  invoiceId: string;
  invoiceNumber: string;
  leaseId: string;
  lateFeeAmount: number;
  newTotalAmount: number;
}

export interface PaymentRecordedEvent {
  paymentId: string;
  receiptNumber: string;
  invoiceId: string;
  leaseId: string;
  tenantId: string;
  amount: number;
  appliedToInvoice: number;
  creditCreated: number;
  method: PaymentMethod;
  paidAt: string;
}

export interface PaymentReversedEvent {
  paymentId: string;
  receiptNumber: string;
  invoiceId: string;
  leaseId: string;
  tenantId: string;
  amount: number;
  reason: string;
}
