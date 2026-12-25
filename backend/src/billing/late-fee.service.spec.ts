import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InvoiceStatus, InvoiceType, LateFeeType, Role } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { parseCalendarDate } from '../common/utils/date.util';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { BillingSettingsService } from './billing-settings.service';
import { BillingEvent } from './billing.events';
import { computeLateFeeAmount, LateFeeService } from './late-fee.service';

describe('computeLateFeeAmount', () => {
  it('computes flat fees, percentage of unpaid balance, and respects cap', () => {
    expect(
      computeLateFeeAmount(100000, {
        lateFeeType: LateFeeType.FLAT,
        lateFeeValue: 5000,
        lateFeeCap: null,
      }),
    ).toBe(5000);

    expect(
      computeLateFeeAmount(200000, {
        lateFeeType: LateFeeType.PERCENTAGE,
        lateFeeValue: 500, // 5.00%
        lateFeeCap: null,
      }),
    ).toBe(10000);

    expect(
      computeLateFeeAmount(500000, {
        lateFeeType: LateFeeType.PERCENTAGE,
        lateFeeValue: 500, // 5% = 25000 -> capped at 15000
        lateFeeCap: 15000,
      }),
    ).toBe(15000);
  });
});

describe('LateFeeService.runDaily', () => {
  const txMock = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    invoice: { findUnique: jest.fn(), update: jest.fn() },
    invoiceLine: { create: jest.fn() },
  };
  const prismaMock = {
    invoice: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };
  const settingsMock = {
    getSettings: jest.fn().mockResolvedValue({
      gracePeriodDays: 5,
      lateFeeType: LateFeeType.PERCENTAGE,
      lateFeeValue: 500,
      lateFeeCap: 15000,
      exemptDepositFromLateFee: true,
    }),
  };
  const auditMock = { log: jest.fn() };
  const mailMock = { sendOverdueNoticeEmail: jest.fn().mockResolvedValue(true) };
  const emitterMock = { emit: jest.fn() };
  const configMock = {
    get: jest.fn((k: string) =>
      k === 'app' ? { timezone: 'UTC', locale: 'en-US', enableManualJobs: true } : 'development',
    ),
  };

  let service: LateFeeService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new LateFeeService(
      prismaMock as unknown as PrismaService,
      settingsMock as unknown as BillingSettingsService,
      auditMock as unknown as AuditService,
      mailMock as unknown as MailService,
      emitterMock as unknown as EventEmitter2,
      configMock as unknown as ConfigService,
    );
  });

  it('skips DEPOSIT invoices, applies late fee once, notifies tenant & managers, and emits event', async () => {
    prismaMock.invoice.findMany.mockResolvedValue([
      {
        id: 'inv-dep',
        invoiceNumber: 'INV-2027-000001',
        type: InvoiceType.DEPOSIT,
        dueDate: parseCalendarDate('2027-01-01'),
        lease: {
          currency: 'USD',
          tenant: { name: 'Maya', user: { email: 'maya@example.com' } },
        },
      },
      {
        id: 'inv-rent',
        invoiceNumber: 'INV-2027-000002',
        type: InvoiceType.RENT,
        dueDate: parseCalendarDate('2027-01-01'),
        lease: {
          currency: 'USD',
          tenant: { name: 'Maya', user: { email: 'maya@example.com' } },
        },
      },
    ]);
    prismaMock.user.findMany.mockResolvedValue([
      { email: 'mgr@example.com', role: Role.PROPERTY_MANAGER, staffProfile: { name: 'Jordan' } },
    ]);
    txMock.invoice.findUnique.mockResolvedValue({
      id: 'inv-rent',
      invoiceNumber: 'INV-2027-000002',
      leaseId: 'l-1',
      status: InvoiceStatus.ISSUED,
      totalAmount: 100000,
      lateFeeAmount: 0,
      balance: 100000,
      lateFeeAppliedAt: null,
      lateFeeWaivedAt: null,
      overdueNoticeSentAt: null,
    });

    const summary = await service.runDaily('2027-01-10');

    expect(summary).toEqual({
      runDate: '2027-01-10',
      markedOverdue: 1,
      lateFeesApplied: 1,
      noticesSent: 1,
    });
    expect(txMock.invoiceLine.create).toHaveBeenCalledTimes(1);
    expect(emitterMock.emit).toHaveBeenCalledWith(
      BillingEvent.LATE_FEE_APPLIED,
      expect.objectContaining({ invoiceId: 'inv-rent', lateFeeAmount: 5000 }),
    );
    expect(mailMock.sendOverdueNoticeEmail).toHaveBeenCalledTimes(2);
  });
});
