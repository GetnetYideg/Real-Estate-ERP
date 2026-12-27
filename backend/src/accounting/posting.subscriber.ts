import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  BillingEvent,
  CreditAppliedEvent,
  InvoiceIssuedEvent,
  InvoiceVoidedEvent,
  LateFeeAppliedEvent,
  LateFeeWaivedEvent,
  PaymentRecordedEvent,
  PaymentReversedEvent,
} from '../billing/billing.events';
import {
  ExpenseRecordedEvent,
  ExpenseReversedEvent,
  MaintenanceEvent,
} from '../maintenance/maintenance.events';
import { PostingService } from './posting.service';

export const LeaseAccountingEvent = {
  DEPOSIT_SETTLED: 'lease.deposit_settled',
} as const;

export interface DepositSettledEvent {
  depositId: string;
  leaseId: string;
  deductedAmount: number;
  refundedAmount: number;
}

/**
 * Post-commit domain event subscribers for real-time double-entry ledger posting.
 * Every handler is strictly idempotent (UNIQUE(source_type, source_id)) and errors
 * are logged so LedgerReconciliationService catches anything missed without
 * rolling back already-committed operational transactions.
 */
@Injectable()
export class PostingSubscriber {
  constructor(private readonly postingService: PostingService) {}

  @OnEvent(BillingEvent.INVOICE_ISSUED)
  async onInvoiceIssued(event: InvoiceIssuedEvent): Promise<void> {
    try {
      await this.postingService.postInvoiceIssued(event.invoiceId);
    } catch (error) {
      this.postingService.logSubscriberError(BillingEvent.INVOICE_ISSUED, event.invoiceId, error);
    }
  }

  @OnEvent(BillingEvent.INVOICE_VOIDED)
  async onInvoiceVoided(event: InvoiceVoidedEvent): Promise<void> {
    try {
      await this.postingService.postInvoiceVoided(event.invoiceId, event.reason);
    } catch (error) {
      this.postingService.logSubscriberError(BillingEvent.INVOICE_VOIDED, event.invoiceId, error);
    }
  }

  @OnEvent(BillingEvent.PAYMENT_RECORDED)
  async onPaymentRecorded(event: PaymentRecordedEvent): Promise<void> {
    try {
      await this.postingService.postPaymentRecorded(event.paymentId);
    } catch (error) {
      this.postingService.logSubscriberError(BillingEvent.PAYMENT_RECORDED, event.paymentId, error);
    }
  }

  @OnEvent(BillingEvent.PAYMENT_REVERSED)
  async onPaymentReversed(event: PaymentReversedEvent): Promise<void> {
    try {
      await this.postingService.postPaymentReversed(event.paymentId, event.reason);
    } catch (error) {
      this.postingService.logSubscriberError(BillingEvent.PAYMENT_REVERSED, event.paymentId, error);
    }
  }

  @OnEvent(BillingEvent.CREDIT_APPLIED)
  async onCreditApplied(event: CreditAppliedEvent): Promise<void> {
    try {
      await this.postingService.postCreditApplication(event.creditApplicationId);
    } catch (error) {
      this.postingService.logSubscriberError(
        BillingEvent.CREDIT_APPLIED,
        event.creditApplicationId,
        error,
      );
    }
  }

  @OnEvent(BillingEvent.LATE_FEE_APPLIED)
  async onLateFeeApplied(event: LateFeeAppliedEvent): Promise<void> {
    try {
      await this.postingService.postLateFeeApplied(event.invoiceId);
    } catch (error) {
      this.postingService.logSubscriberError(BillingEvent.LATE_FEE_APPLIED, event.invoiceId, error);
    }
  }

  @OnEvent(BillingEvent.LATE_FEE_WAIVED)
  async onLateFeeWaived(event: LateFeeWaivedEvent): Promise<void> {
    try {
      await this.postingService.postLateFeeWaived(event.invoiceId, event.reason);
    } catch (error) {
      this.postingService.logSubscriberError(BillingEvent.LATE_FEE_WAIVED, event.invoiceId, error);
    }
  }

  @OnEvent(MaintenanceEvent.EXPENSE_RECORDED)
  async onExpenseRecorded(event: ExpenseRecordedEvent): Promise<void> {
    try {
      await this.postingService.postExpenseRecorded(event.expenseId);
    } catch (error) {
      this.postingService.logSubscriberError(
        MaintenanceEvent.EXPENSE_RECORDED,
        event.expenseId,
        error,
      );
    }
  }

  @OnEvent(MaintenanceEvent.EXPENSE_REVERSED)
  async onExpenseReversed(event: ExpenseReversedEvent): Promise<void> {
    try {
      await this.postingService.postExpenseReversed(event.expenseId, event.reason);
    } catch (error) {
      this.postingService.logSubscriberError(
        MaintenanceEvent.EXPENSE_REVERSED,
        event.expenseId,
        error,
      );
    }
  }

  @OnEvent(LeaseAccountingEvent.DEPOSIT_SETTLED)
  async onDepositSettled(event: DepositSettledEvent): Promise<void> {
    try {
      await this.postingService.postDepositSettlement(event.depositId);
    } catch (error) {
      this.postingService.logSubscriberError(
        LeaseAccountingEvent.DEPOSIT_SETTLED,
        event.depositId,
        error,
      );
    }
  }
}
