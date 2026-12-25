import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  DepositStatus,
  InvoiceStatus,
  InvoiceType,
  PaymentMethod,
  PaymentStatus,
  Role,
  UserStatus,
} from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common';
import { parseCalendarDate } from '../common/utils/date.util';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { BillingSettingsService } from './billing-settings.service';
import { BillingEvent } from './billing.events';
import { NumberSequenceService } from './number-sequence.service';
import { PaymentsService } from './payments.service';

describe('PaymentsService.recordPayment', () => {
  const accountant: AuthenticatedUser = {
    id: 'acct-1',
    email: 'acct@example.com',
    role: Role.ACCOUNTANT,
    status: UserStatus.ACTIVE,
  };

  const txMock = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    invoice: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), update: jest.fn() },
    invoiceLine: { deleteMany: jest.fn() },
    payment: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
    },
    deposit: { findUnique: jest.fn(), update: jest.fn() },
    tenantCredit: { create: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    tenantCreditApplication: { count: jest.fn(), update: jest.fn(), aggregate: jest.fn() },
  };
  const prismaMock = {
    payment: { findUnique: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };
  const settingsMock = {
    getSettings: jest.fn().mockResolvedValue({
      gracePeriodDays: 5,
      receiptNumberPrefix: 'RCP',
      overpaymentAsCredit: true,
    }),
  };
  const seqMock = { nextReceiptNumber: jest.fn().mockResolvedValue('RCP-2027-000001') };
  const auditMock = { log: jest.fn() };
  const mailMock = { sendPaymentReceiptEmail: jest.fn().mockResolvedValue(true) };
  const emitterMock = { emit: jest.fn() };
  const configMock = {
    get: jest.fn(() => ({ timezone: 'UTC', locale: 'en-US' })),
  };

  let service: PaymentsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PaymentsService(
      prismaMock as unknown as PrismaService,
      settingsMock as unknown as BillingSettingsService,
      seqMock as unknown as NumberSequenceService,
      auditMock as unknown as AuditService,
      mailMock as unknown as MailService,
      emitterMock as unknown as EventEmitter2,
      configMock as unknown as ConfigService,
    );
  });

  it('rejects future paidAt date', async () => {
    await expect(
      service.recordPayment(
        'inv-1',
        { amount: 50000, method: PaymentMethod.CASH, paidAt: '2027-02-01' },
        accountant,
        {},
        new Date('2027-01-10T00:00:00Z'),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects payment on VOID or PAID invoice', async () => {
    txMock.invoice.findUnique.mockResolvedValueOnce({
      id: 'inv-void',
      status: InvoiceStatus.VOID,
      balance: 0,
    });
    await expect(
      service.recordPayment(
        'inv-void',
        { amount: 10000, method: PaymentMethod.CARD, paidAt: '2027-01-05' },
        accountant,
        {},
        new Date('2027-01-10T00:00:00Z'),
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('marks DEPOSIT invoice paid -> Deposit HELD, creates TenantCredit on overpayment, emits event once', async () => {
    txMock.invoice.findUnique.mockResolvedValue({
      id: 'inv-dep',
      leaseId: 'l-1',
      type: InvoiceType.DEPOSIT,
      status: InvoiceStatus.ISSUED,
      totalAmount: 100000,
      paidAmount: 0,
      balance: 100000,
      dueDate: parseCalendarDate('2027-01-01'),
      lease: { id: 'l-1', tenantId: 't-1', currency: 'USD' },
    });
    txMock.payment.create.mockResolvedValue({
      id: 'pay-1',
      receiptNumber: 'RCP-2027-000001',
      amount: 120000,
      method: PaymentMethod.BANK_TRANSFER,
      tenant: { name: 'Maya', user: { email: 'maya@example.com' } },
    });
    txMock.invoice.update.mockResolvedValue({
      id: 'inv-dep',
      invoiceNumber: 'INV-2027-000001',
      balance: 0,
      status: InvoiceStatus.PAID,
      lease: { currency: 'USD' },
    });
    txMock.deposit.findUnique.mockResolvedValue({
      id: 'dep-1',
      status: DepositStatus.PENDING,
    });
    txMock.tenantCredit.create.mockResolvedValue({ id: 'cr-1' });

    const res = await service.recordPayment(
      'inv-dep',
      { amount: 120000, method: PaymentMethod.BANK_TRANSFER, paidAt: '2027-01-05' },
      accountant,
      {},
      new Date('2027-01-10T00:00:00Z'),
    );

    expect(res.creditCreated).toBe(20000);
    expect(txMock.deposit.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'dep-1' },
        data: expect.objectContaining({ status: DepositStatus.HELD }) as Record<string, unknown>,
      }),
    );
    expect(txMock.tenantCredit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ amount: 20000, sourcePaymentId: 'pay-1' }) as Record<
          string,
          unknown
        >,
      }),
    );
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.PAYMENT_RECORDED }),
      txMock,
    );
    expect(emitterMock.emit).toHaveBeenCalledTimes(1);
    expect(emitterMock.emit).toHaveBeenCalledWith(
      BillingEvent.PAYMENT_RECORDED,
      expect.objectContaining({ paymentId: 'pay-1', creditCreated: 20000 }),
    );
    expect(mailMock.sendPaymentReceiptEmail).toHaveBeenCalledTimes(1);
  });

  it('rejects reversing an already-REVERSED payment', async () => {
    prismaMock.payment.findUnique.mockResolvedValue({ id: 'pay-1', invoiceId: 'inv-1' });
    txMock.payment.findUnique.mockResolvedValue({
      id: 'pay-1',
      status: PaymentStatus.REVERSED,
      invoice: { lease: { id: 'l-1', tenantId: 't-1' } },
    });

    await expect(service.reversePayment('pay-1', 'Oops', accountant)).rejects.toThrow(
      ConflictException,
    );
  });

  it('reverses a payment, claws back credit applications, restores balance, and emits event', async () => {
    prismaMock.payment.findUnique.mockResolvedValue({ id: 'pay-1', invoiceId: 'inv-1' });
    txMock.payment.findUnique.mockResolvedValue({
      id: 'pay-1',
      invoiceId: 'inv-1',
      tenantId: 't-1',
      amount: 120000,
      receiptNumber: 'RCP-2027-000001',
      status: PaymentStatus.COMPLETED,
      invoice: {
        id: 'inv-1',
        type: InvoiceType.RENT,
        leaseId: 'l-1',
        lease: { id: 'l-1', tenantId: 't-1' },
      },
    });
    txMock.payment.update.mockResolvedValue({ id: 'pay-1', status: PaymentStatus.REVERSED });
    txMock.tenantCredit.findMany.mockResolvedValue([
      {
        id: 'cr-1',
        applications: [{ id: 'app-1', invoiceId: 'inv-2', amount: 20000 }],
      },
    ]);
    txMock.invoice.findUniqueOrThrow
      .mockResolvedValueOnce({
        id: 'inv-2',
        totalAmount: 100000,
        dueDate: parseCalendarDate('2027-02-01'),
        status: InvoiceStatus.PARTIALLY_PAID,
      })
      .mockResolvedValueOnce({
        id: 'inv-1',
        totalAmount: 100000,
        dueDate: parseCalendarDate('2027-01-01'),
        status: InvoiceStatus.PAID,
      });
    txMock.payment.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
    txMock.tenantCreditApplication.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
    txMock.invoice.update.mockImplementation(
      (args: { where: { id: string }; data: Record<string, unknown> }) =>
        Promise.resolve({ id: args.where.id, ...args.data }),
    );

    const res = await service.reversePayment(
      'pay-1',
      'Bounced bank transfer',
      accountant,
      {},
      new Date('2027-01-10T00:00:00Z'),
    );

    expect(res.creditsClawedBack).toBe(20000);
    expect(txMock.tenantCreditApplication.update).toHaveBeenCalledTimes(1);
    expect(txMock.tenantCredit.update).toHaveBeenCalledTimes(1);
    expect(emitterMock.emit).toHaveBeenCalledWith(
      BillingEvent.PAYMENT_REVERSED,
      expect.objectContaining({ paymentId: 'pay-1' }),
    );
  });

  it('rejects voiding an invoice when a completed payment exists', async () => {
    txMock.invoice.findUnique.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.OVERDUE,
      balance: 50000,
    });
    txMock.payment.count.mockResolvedValue(1);

    await expect(service.voidInvoice('inv-1', 'Error', accountant)).rejects.toThrow(
      ConflictException,
    );
  });

  it('waives a late fee and recalculates invoice totals and status', async () => {
    txMock.invoice.findUnique.mockResolvedValue({
      id: 'inv-1',
      amount: 100000,
      lateFeeAmount: 5000,
      totalAmount: 105000,
      paidAmount: 0,
      balance: 105000,
      dueDate: parseCalendarDate('2027-01-01'),
      status: InvoiceStatus.OVERDUE,
      lease: { tenantId: 't-1' },
    });
    txMock.invoice.update.mockImplementation((args: { data: Record<string, unknown> }) =>
      Promise.resolve({ id: 'inv-1', ...args.data }),
    );

    const res = await service.waiveLateFee(
      'inv-1',
      'Goodwill waiver',
      accountant,
      {},
      new Date('2027-01-10T00:00:00Z'),
    );

    expect(txMock.invoiceLine.deleteMany).toHaveBeenCalledTimes(1);
    expect(res.invoice.lateFeeAmount).toBe(0);
    expect(res.invoice.totalAmount).toBe(100000);
    expect(res.invoice.balance).toBe(100000);
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.LATE_FEE_WAIVED }),
      txMock,
    );
  });
});
