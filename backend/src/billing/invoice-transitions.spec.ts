import { ConflictException } from '@nestjs/common';
import { InvoiceStatus } from '@prisma/client';
import { parseCalendarDate } from '../common/utils/date.util';
import {
  assertInvoiceTransition,
  canTransitionInvoice,
  INVOICE_ALLOWED_TRANSITIONS,
  recomputeInvoiceStatus,
} from './invoice-transitions';

describe('invoice-transitions', () => {
  const allStatuses = Object.values(InvoiceStatus);

  it('enforces every allowed and disallowed transition in the transition map', () => {
    for (const from of allStatuses) {
      for (const to of allStatuses) {
        if (from === to) {
          expect(() => assertInvoiceTransition(from, to)).not.toThrow();
          continue;
        }
        const allowed = INVOICE_ALLOWED_TRANSITIONS[from].includes(to);
        expect(canTransitionInvoice(from, to)).toBe(allowed);
        if (allowed) {
          expect(() => assertInvoiceTransition(from, to)).not.toThrow();
        } else {
          expect(() => assertInvoiceTransition(from, to)).toThrow(ConflictException);
        }
      }
    }
  });

  it('treats VOID as strictly final', () => {
    expect(INVOICE_ALLOWED_TRANSITIONS[InvoiceStatus.VOID]).toEqual([]);
  });

  it('recomputes invoice status accurately from amounts and due date', () => {
    const dueDate = parseCalendarDate('2027-01-01');

    expect(
      recomputeInvoiceStatus({
        currentStatus: InvoiceStatus.ISSUED,
        totalAmount: 100000,
        paidAmount: 100000,
        dueDate,
        gracePeriodDays: 5,
        today: parseCalendarDate('2027-01-02'),
      }),
    ).toBe(InvoiceStatus.PAID);

    expect(
      recomputeInvoiceStatus({
        currentStatus: InvoiceStatus.ISSUED,
        totalAmount: 100000,
        paidAmount: 40000,
        dueDate,
        gracePeriodDays: 5,
        today: parseCalendarDate('2027-01-20'),
      }),
    ).toBe(InvoiceStatus.PARTIALLY_PAID);

    expect(
      recomputeInvoiceStatus({
        currentStatus: InvoiceStatus.PARTIALLY_PAID,
        totalAmount: 100000,
        paidAmount: 0,
        dueDate,
        gracePeriodDays: 5,
        today: parseCalendarDate('2027-01-06'), // still last day of grace
      }),
    ).toBe(InvoiceStatus.ISSUED);

    expect(
      recomputeInvoiceStatus({
        currentStatus: InvoiceStatus.PAID,
        totalAmount: 100000,
        paidAmount: 0,
        dueDate,
        gracePeriodDays: 5,
        today: parseCalendarDate('2027-01-07'), // past due + grace
      }),
    ).toBe(InvoiceStatus.OVERDUE);

    expect(
      recomputeInvoiceStatus({
        currentStatus: InvoiceStatus.VOID,
        totalAmount: 100000,
        paidAmount: 0,
        dueDate,
        gracePeriodDays: 5,
        today: parseCalendarDate('2027-02-01'),
      }),
    ).toBe(InvoiceStatus.VOID);
  });
});
