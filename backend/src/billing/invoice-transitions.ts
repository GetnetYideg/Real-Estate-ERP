import { ConflictException } from '@nestjs/common';
import { InvoiceStatus } from '@prisma/client';
import { addDays, parseCalendarDate } from '../common/utils/date.util';

/**
 * Single source of truth for permitted Invoice status transitions.
 *
 * | From                          | To                              | Trigger                                    |
 * | ----------------------------- | ------------------------------- | ------------------------------------------ |
 * | ISSUED                        | PARTIALLY_PAID                  | partial payment                            |
 * | ISSUED / PARTIALLY_PAID       | PAID                            | balance reaches zero                       |
 * | ISSUED / PARTIALLY_PAID       | OVERDUE                         | late fee job (past due + grace)            |
 * | OVERDUE                       | PARTIALLY_PAID / PAID           | payment                                    |
 * | PAID / PARTIALLY_PAID / OVERDUE | ISSUED / PARTIALLY_PAID / OVERDUE | payment reversal (recomputed from balance) |
 * | ISSUED / OVERDUE (no payments)| VOID                            | void                                       |
 * | VOID                          | none                            | final                                      |
 */
export const INVOICE_ALLOWED_TRANSITIONS: Readonly<
  Record<InvoiceStatus, readonly InvoiceStatus[]>
> = {
  [InvoiceStatus.ISSUED]: [
    InvoiceStatus.PARTIALLY_PAID,
    InvoiceStatus.PAID,
    InvoiceStatus.OVERDUE,
    InvoiceStatus.VOID,
  ],
  [InvoiceStatus.PARTIALLY_PAID]: [InvoiceStatus.PAID, InvoiceStatus.OVERDUE, InvoiceStatus.ISSUED],
  [InvoiceStatus.PAID]: [InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE, InvoiceStatus.ISSUED],
  [InvoiceStatus.OVERDUE]: [
    InvoiceStatus.PARTIALLY_PAID,
    InvoiceStatus.PAID,
    InvoiceStatus.ISSUED,
    InvoiceStatus.VOID,
  ],
  [InvoiceStatus.VOID]: [],
};

export function canTransitionInvoice(from: InvoiceStatus, to: InvoiceStatus): boolean {
  return INVOICE_ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertInvoiceTransition(from: InvoiceStatus, to: InvoiceStatus): void {
  if (from === to) {
    return;
  }
  if (!canTransitionInvoice(from, to)) {
    throw new ConflictException(`Invalid invoice status transition from ${from} to ${to}.`);
  }
}

/**
 * Pure status recomputation from amounts and calendar due date so status can never drift.
 */
export function recomputeInvoiceStatus(params: {
  currentStatus: InvoiceStatus;
  totalAmount: number;
  paidAmount: number;
  dueDate: Date;
  gracePeriodDays: number;
  today: Date;
}): InvoiceStatus {
  if (params.currentStatus === InvoiceStatus.VOID) {
    return InvoiceStatus.VOID;
  }

  if (params.paidAmount >= params.totalAmount) {
    return InvoiceStatus.PAID;
  }

  if (params.paidAmount > 0) {
    return InvoiceStatus.PARTIALLY_PAID;
  }

  const graceEnd = addDays(parseCalendarDate(params.dueDate), params.gracePeriodDays);
  const todayNorm = parseCalendarDate(params.today);
  if (todayNorm.getTime() > graceEnd.getTime()) {
    return InvoiceStatus.OVERDUE;
  }

  return InvoiceStatus.ISSUED;
}
