import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InvoiceStatus, LateFeeType, LeaseStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { formatCalendarDate, parseCalendarDate } from '../common/utils/date.util';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { BillingSettingsService } from './billing-settings.service';
import { BillingEvent } from './billing.events';
import { computeDueBillingPeriods, InvoiceGenerationService } from './invoice-generation.service';
import { NumberSequenceService } from './number-sequence.service';

describe('computeDueBillingPeriods', () => {
  it('handles full months, mid-month start, mid-month end, and leap-year February', () => {
    // Leap year Feb 2024 has 29 days; starts Feb 15 -> 15 occupied days (15..29)
    const leapPeriods = computeDueBillingPeriods({
      leaseStart: parseCalendarDate('2024-02-15'),
      leaseEnd: parseCalendarDate('2024-03-10'),
      billingDay: 1,
      rentAmount: 150000,
      today: parseCalendarDate('2024-03-01'),
      leadDays: 5,
    });

    expect(leapPeriods).toHaveLength(2);
    expect(formatCalendarDate(leapPeriods[0].periodStart)).toBe('2024-02-15');
    expect(formatCalendarDate(leapPeriods[0].periodEnd)).toBe('2024-02-29');
    expect(leapPeriods[0].isProrated).toBe(true);
    expect(leapPeriods[0].daysInMonth).toBe(29);
    expect(leapPeriods[0].occupiedDays).toBe(15);
    expect(leapPeriods[0].amount).toBe(77586); // round_half_up(150000 * 15 / 29)

    // March 1..10 (10/31 days)
    expect(leapPeriods[1].isProrated).toBe(true);
    expect(leapPeriods[1].occupiedDays).toBe(10);
    expect(leapPeriods[1].daysInMonth).toBe(31);
    expect(leapPeriods[1].amount).toBe(48387); // round_half_up(150000 * 10 / 31)
  });

  it('never generates periods beyond lease end date or before lead window', () => {
    const periods = computeDueBillingPeriods({
      leaseStart: parseCalendarDate('2027-01-01'),
      leaseEnd: parseCalendarDate('2027-02-28'),
      billingDay: 28,
      rentAmount: 140000,
      today: parseCalendarDate('2027-01-23'), // 5 days before Jan 28
      leadDays: 5,
    });

    expect(periods).toHaveLength(1);
    expect(formatCalendarDate(periods[0].dueDate)).toBe('2027-01-28');
    expect(periods[0].isProrated).toBe(false);
    expect(periods[0].amount).toBe(140000);
  });
});

describe('InvoiceGenerationService.runDaily', () => {
  const txMock = {
    invoice: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    tenantCredit: { findMany: jest.fn(), update: jest.fn() },
    tenantCreditApplication: { create: jest.fn() },
  };
  const prismaMock = {
    lease: { findMany: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };
  const settingsMock = {
    getSettings: jest.fn().mockResolvedValue({
      gracePeriodDays: 5,
      lateFeeType: LateFeeType.FLAT,
      lateFeeValue: 5000,
      invoiceLeadDays: 5,
      invoiceNumberPrefix: 'INV',
    }),
  };
  const seqMock = { nextInvoiceNumber: jest.fn().mockResolvedValue('INV-2027-000001') };
  const auditMock = { log: jest.fn() };
  const mailMock = { sendInvoiceIssuedEmail: jest.fn().mockResolvedValue(true) };
  const emitterMock = { emit: jest.fn() };
  const configMock = {
    get: jest.fn((k: string) =>
      k === 'app' ? { timezone: 'UTC', locale: 'en-US', enableManualJobs: true } : 'development',
    ),
  };

  let service: InvoiceGenerationService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new InvoiceGenerationService(
      prismaMock as unknown as PrismaService,
      settingsMock as unknown as BillingSettingsService,
      seqMock as unknown as NumberSequenceService,
      auditMock as unknown as AuditService,
      mailMock as unknown as MailService,
      emitterMock as unknown as EventEmitter2,
      configMock as unknown as ConfigService,
    );
  });

  it('auto-applies available tenant credit, isolates per-lease failures, and emits domain event', async () => {
    prismaMock.lease.findMany.mockResolvedValue([
      {
        id: 'l-ok',
        tenantId: 't-1',
        startDate: parseCalendarDate('2027-01-01'),
        endDate: parseCalendarDate('2027-01-31'),
        billingDay: 1,
        rentAmount: 100000,
        currency: 'USD',
        status: LeaseStatus.ACTIVE,
        tenant: { name: 'Maya', user: { email: 'maya@example.com' } },
      },
      {
        id: 'l-fail',
        tenantId: 't-2',
        startDate: parseCalendarDate('2027-01-01'),
        endDate: parseCalendarDate('2027-01-31'),
        billingDay: 1,
        rentAmount: 120000,
        currency: 'USD',
        status: LeaseStatus.ACTIVE,
        tenant: { name: 'Liam', user: { email: 'liam@example.com' } },
      },
    ]);

    txMock.invoice.findUnique.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('boom'));
    txMock.invoice.create.mockResolvedValueOnce({
      id: 'inv-1',
      invoiceNumber: 'INV-2027-000001',
      totalAmount: 100000,
      balance: 100000,
      dueDate: parseCalendarDate('2027-01-01'),
      status: InvoiceStatus.ISSUED,
    });
    txMock.tenantCredit.findMany.mockResolvedValueOnce([
      { id: 'cr-1', amount: 30000, usedAmount: 0 },
    ]);

    const summary = await service.runDaily('2027-01-01');

    expect(summary).toEqual({
      runDate: '2027-01-01',
      created: 1,
      skipped: 0,
      failed: 1,
    });
    expect(txMock.invoice.update).toHaveBeenCalledWith({
      where: { id: 'inv-1' },
      data: {
        paidAmount: 30000,
        balance: 70000,
        status: InvoiceStatus.PARTIALLY_PAID,
      },
    });
    expect(emitterMock.emit).toHaveBeenCalledTimes(1);
    expect(emitterMock.emit).toHaveBeenCalledWith(
      BillingEvent.INVOICE_ISSUED,
      expect.objectContaining({ invoiceId: 'inv-1' }),
    );
  });
});
