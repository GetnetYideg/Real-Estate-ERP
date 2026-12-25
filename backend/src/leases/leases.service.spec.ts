import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DepositStatus, LeaseStatus, Role, UnitStatus, UserStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { InvoiceGenerationService } from '../billing/invoice-generation.service';
import { AuthenticatedUser } from '../common';
import { parseCalendarDate } from '../common/utils/date.util';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { UnitsService } from '../units/units.service';
import { LeasesService } from './leases.service';

describe('LeasesService', () => {
  const manager: AuthenticatedUser = {
    id: 'mgr-1',
    email: 'manager@example.com',
    role: Role.PROPERTY_MANAGER,
    status: UserStatus.ACTIVE,
  };

  const tenantUser: AuthenticatedUser = {
    id: 'tenant-user-1',
    email: 't1@example.com',
    role: Role.TENANT,
    status: UserStatus.ACTIVE,
  };

  const ownerUser: AuthenticatedUser = {
    id: 'owner-user-1',
    email: 'o1@example.com',
    role: Role.OWNER,
    status: UserStatus.ACTIVE,
  };

  const txMock = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    lease: {
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      count: jest.fn(),
    },
    deposit: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    depositDeduction: {
      createMany: jest.fn(),
    },
    invoice: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };

  const prismaMock = {
    unit: { findFirst: jest.fn() },
    tenant: { findFirst: jest.fn() },
    lease: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };

  const auditMock = {
    log: jest.fn(),
  };

  const configMock = {
    get: jest.fn((key: string) => {
      if (key === 'app') return { timezone: 'UTC', locale: 'en-US' };
      if (key === 'leases') return { maxFutureActivationDays: 7, maxBackdatedTerminationDays: 30 };
      return undefined;
    }),
  };

  const unitsMock = {
    setOccupancyStatus: jest.fn().mockResolvedValue(undefined),
  };

  const mailMock = {
    sendLeaseActivatedEmail: jest.fn().mockResolvedValue(true),
    sendLeaseTerminatedEmail: jest.fn().mockResolvedValue(true),
  };

  const invoiceGenMock = {
    handleLeaseActivation: jest.fn().mockResolvedValue([]),
  };

  const emitterMock = {
    emit: jest.fn(),
  };

  let service: LeasesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new LeasesService(
      prismaMock as unknown as PrismaService,
      auditMock as unknown as AuditService,
      configMock as unknown as ConfigService,
      unitsMock as unknown as UnitsService,
      mailMock as unknown as MailService,
      invoiceGenMock as unknown as InvoiceGenerationService,
      emitterMock as unknown as EventEmitter2,
    );
  });

  it('rejects lease term shorter than 1 calendar month', async () => {
    await expect(
      service.create(
        {
          unitId: 'u-1',
          tenantId: 't-1',
          startDate: '2027-01-01',
          endDate: '2027-01-20',
          rentAmount: 150000,
          depositAmount: 150000,
          billingDay: 1,
        },
        manager,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects creating a lease for a unit UNDER_MAINTENANCE', async () => {
    prismaMock.unit.findFirst.mockResolvedValue({
      id: 'u-1',
      status: UnitStatus.UNDER_MAINTENANCE,
    });
    prismaMock.tenant.findFirst.mockResolvedValue({ id: 't-1' });

    await expect(
      service.create(
        {
          unitId: 'u-1',
          tenantId: 't-1',
          startDate: '2027-01-01',
          endDate: '2027-12-31',
          rentAmount: 150000,
          depositAmount: 150000,
          billingDay: 1,
        },
        manager,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects modifying rent, dates, or tenant on an ACTIVE lease with renewal/termination hint', async () => {
    prismaMock.lease.findUnique.mockResolvedValue({
      id: 'l-1',
      status: LeaseStatus.ACTIVE,
      startDate: parseCalendarDate('2027-01-01'),
      endDate: parseCalendarDate('2027-12-31'),
      terms: 'Old terms',
    });

    await expect(service.update('l-1', { rentAmount: 200000 }, manager)).rejects.toThrow(
      /renewal or termination/i,
    );
    await expect(service.update('l-1', { endDate: '2028-12-31' }, manager)).rejects.toThrow(
      /renewal or termination/i,
    );
    await expect(service.update('l-1', { tenantId: 'other-t' }, manager)).rejects.toThrow(
      /renewal or termination/i,
    );
  });

  it('allows deleting DRAFT leases only', async () => {
    prismaMock.lease.findUnique.mockResolvedValueOnce({ id: 'l-1', status: LeaseStatus.ACTIVE });
    await expect(service.remove('l-1', manager)).rejects.toThrow(ConflictException);

    prismaMock.lease.findUnique.mockResolvedValueOnce({
      id: 'l-2',
      unitId: 'u-1',
      tenantId: 't-1',
      startDate: parseCalendarDate('2027-01-01'),
      endDate: parseCalendarDate('2027-12-31'),
      rentAmount: 150000,
      status: LeaseStatus.DRAFT,
    });
    await service.remove('l-2', manager);
    expect(txMock.lease.delete).toHaveBeenCalledWith({ where: { id: 'l-2' } });
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.LEASE_DELETED, entityId: 'l-2' }),
      txMock,
    );
  });

  it('enforces ownership checks on findOne for TENANT and OWNER (403)', async () => {
    prismaMock.lease.findUnique.mockResolvedValue({
      id: 'l-1',
      tenant: { userId: 'other-tenant-user' },
      unit: { property: { owner: { userId: 'other-owner-user' } } },
    });

    await expect(service.findOne('l-1', tenantUser)).rejects.toThrow(ForbiddenException);
    await expect(service.findOne('l-1', ownerUser)).rejects.toThrow(ForbiddenException);
  });

  it('rejects activating a lease whose unit is UNDER_MAINTENANCE', async () => {
    prismaMock.lease.findUnique.mockResolvedValue({ id: 'l-1', unitId: 'u-1' });
    txMock.lease.findUnique.mockResolvedValue({
      id: 'l-1',
      unitId: 'u-1',
      status: LeaseStatus.DRAFT,
      startDate: parseCalendarDate('2027-01-01'),
      endDate: parseCalendarDate('2027-12-31'),
      unit: { id: 'u-1', status: UnitStatus.UNDER_MAINTENANCE, deletedAt: null },
      tenant: { id: 't-1' },
    });

    await expect(
      service.activate('l-1', manager, {}, new Date('2027-01-01T00:00:00Z')),
    ).rejects.toThrow(BadRequestException);
    expect(unitsMock.setOccupancyStatus).not.toHaveBeenCalled();
  });

  it('activates a DRAFT lease, sets unit OCCUPIED, creates PENDING deposit, invokes billing hook, and emails tenant', async () => {
    prismaMock.lease.findUnique.mockResolvedValue({ id: 'l-1', unitId: 'u-1' });
    txMock.lease.findUnique.mockResolvedValue({
      id: 'l-1',
      unitId: 'u-1',
      tenantId: 't-1',
      status: LeaseStatus.DRAFT,
      startDate: parseCalendarDate('2027-01-01'),
      endDate: parseCalendarDate('2027-12-31'),
      rentAmount: 150000,
      depositAmount: 150000,
      billingDay: 1,
      currency: 'USD',
      renewedFromLeaseId: null,
      unit: { id: 'u-1', status: UnitStatus.VACANT, deletedAt: null },
      tenant: { id: 't-1' },
    });
    txMock.lease.findFirst.mockResolvedValue(null);
    txMock.deposit.create.mockResolvedValue({
      id: 'dep-1',
      amount: 150000,
      status: DepositStatus.HELD,
    });
    txMock.lease.findUniqueOrThrow.mockResolvedValue({
      id: 'l-1',
      unitId: 'u-1',
      tenantId: 't-1',
      status: LeaseStatus.ACTIVE,
      startDate: parseCalendarDate('2027-01-01'),
      endDate: parseCalendarDate('2027-12-31'),
      rentAmount: 150000,
      depositAmount: 150000,
      billingDay: 1,
      currency: 'USD',
      unit: { unitNumber: '101', property: { name: 'Oakwood' } },
      tenant: { name: 'Maya', user: { email: 'maya@example.com' } },
    });

    const activated = await service.activate('l-1', manager, {}, new Date('2026-12-28T00:00:00Z'));

    expect(activated.status).toBe(LeaseStatus.ACTIVE);
    expect(txMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(unitsMock.setOccupancyStatus).toHaveBeenCalledWith(txMock, 'u-1', true, manager.id, {});
    expect(txMock.deposit.create).toHaveBeenCalledWith({
      data: {
        leaseId: 'l-1',
        amount: 150000,
        status: DepositStatus.PENDING,
        paidAt: null,
      },
    });
    expect(invoiceGenMock.handleLeaseActivation).toHaveBeenCalledTimes(1);
    expect(mailMock.sendLeaseActivatedEmail).toHaveBeenCalledTimes(1);
  });

  it('rejects activation if startDate is more than maxFutureActivationDays away', async () => {
    prismaMock.lease.findUnique.mockResolvedValue({ id: 'l-1', unitId: 'u-1' });
    txMock.lease.findUnique.mockResolvedValue({
      id: 'l-1',
      unitId: 'u-1',
      status: LeaseStatus.DRAFT,
      startDate: parseCalendarDate('2027-02-01'),
      endDate: parseCalendarDate('2028-01-31'),
      unit: { id: 'u-1', status: UnitStatus.VACANT, deletedAt: null },
      tenant: { id: 't-1' },
    });

    await expect(
      service.activate('l-1', manager, {}, new Date('2027-01-01T00:00:00Z')),
    ).rejects.toThrow(BadRequestException);
  });

  it('creates a renewal DRAFT starting the day after endDate and blocks a second pending renewal', async () => {
    txMock.lease.findUnique.mockResolvedValue({
      id: 'l-old',
      unitId: 'u-1',
      tenantId: 't-1',
      status: LeaseStatus.EXPIRING,
      startDate: parseCalendarDate('2026-01-01'),
      endDate: parseCalendarDate('2026-12-31'),
      rentAmount: 150000,
      depositAmount: 150000,
      billingDay: 1,
      currency: 'USD',
      terms: 'Original terms',
      unit: { deletedAt: null },
    });
    txMock.lease.findFirst.mockResolvedValueOnce(null);
    txMock.lease.create.mockResolvedValue({
      id: 'l-new',
      renewedFromLeaseId: 'l-old',
      startDate: parseCalendarDate('2027-01-01'),
      endDate: parseCalendarDate('2027-12-31'),
      rentAmount: 160000,
      depositAmount: 150000,
      status: LeaseStatus.DRAFT,
    });

    const renewed = await service.renew(
      'l-old',
      { newEndDate: '2027-12-31', newRentAmount: 160000 },
      manager,
    );
    expect(renewed.id).toBe('l-new');
    expect(txMock.lease.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          startDate: parseCalendarDate('2027-01-01'),
          renewedFromLeaseId: 'l-old',
          status: LeaseStatus.DRAFT,
        }) as Record<string, unknown>,
      }),
    );

    txMock.lease.findFirst.mockResolvedValueOnce({ id: 'l-new' });
    await expect(service.renew('l-old', { newEndDate: '2027-12-31' }, manager)).rejects.toThrow(
      ConflictException,
    );
  });

  it('rejects termination when deductions exceed deposit amount', async () => {
    prismaMock.lease.findUnique.mockResolvedValue({ id: 'l-1', unitId: 'u-1' });
    txMock.lease.findUnique.mockResolvedValue({
      id: 'l-1',
      unitId: 'u-1',
      status: LeaseStatus.ACTIVE,
      startDate: parseCalendarDate('2026-01-01'),
      deposit: { id: 'dep-1', amount: 100000, status: DepositStatus.HELD },
    });

    await expect(
      service.terminate(
        'l-1',
        {
          terminationDate: '2027-01-10',
          reason: 'Early exit',
          depositDeductions: [{ reason: 'Damage', amount: 120000 }],
        },
        manager,
        {},
        new Date('2027-01-10T00:00:00Z'),
      ),
    ).rejects.toThrow(BadRequestException);
    expect(txMock.deposit.update).not.toHaveBeenCalled();
  });

  it.each([
    { deductions: [], expectedStatus: DepositStatus.REFUNDED, expectedRefund: 100000 },
    {
      deductions: [{ reason: 'Cleaning', amount: 25000 }],
      expectedStatus: DepositStatus.PARTIALLY_REFUNDED,
      expectedRefund: 75000,
    },
    {
      deductions: [{ reason: 'Severe damage', amount: 100000 }],
      expectedStatus: DepositStatus.FORFEITED,
      expectedRefund: 0,
    },
  ])(
    'settles deposit as $expectedStatus, cancels pending renewals, and vacates unit',
    async ({ deductions, expectedStatus, expectedRefund }) => {
      prismaMock.lease.findUnique.mockResolvedValue({ id: 'l-1', unitId: 'u-1' });
      txMock.lease.findUnique.mockResolvedValue({
        id: 'l-1',
        unitId: 'u-1',
        status: LeaseStatus.ACTIVE,
        startDate: parseCalendarDate('2026-01-01'),
        deposit: { id: 'dep-1', amount: 100000, status: DepositStatus.HELD },
      });
      txMock.lease.findMany.mockResolvedValue([{ id: 'l-renewal-draft' }]);
      txMock.lease.count.mockResolvedValue(0);
      txMock.lease.findUniqueOrThrow.mockResolvedValue({
        id: 'l-1',
        unitId: 'u-1',
        status: LeaseStatus.TERMINATED,
        currency: 'USD',
        unit: { unitNumber: '101', property: { name: 'Oakwood' } },
        tenant: { name: 'Maya', user: { email: 'maya@example.com' } },
      });

      await service.terminate(
        'l-1',
        {
          terminationDate: '2027-01-10',
          reason: 'Relocation',
          depositDeductions: deductions,
        },
        manager,
        {},
        new Date('2027-01-10T00:00:00Z'),
      );

      expect(txMock.deposit.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: expectedStatus,
            refundedAmount: expectedRefund,
          }) as Record<string, unknown>,
        }),
      );
      expect(txMock.lease.delete).toHaveBeenCalledWith({ where: { id: 'l-renewal-draft' } });
      expect(unitsMock.setOccupancyStatus).toHaveBeenCalledWith(
        txMock,
        'u-1',
        false,
        manager.id,
        {},
      );
      expect(mailMock.sendLeaseTerminatedEmail).toHaveBeenCalledTimes(1);
    },
  );

  it('rejects deductions on termination when deposit was never paid', async () => {
    prismaMock.lease.findUnique.mockResolvedValue({ id: 'l-unpaid', unitId: 'u-1' });
    txMock.lease.findUnique.mockResolvedValue({
      id: 'l-unpaid',
      unitId: 'u-1',
      status: LeaseStatus.ACTIVE,
      startDate: parseCalendarDate('2026-01-01'),
      deposit: { id: 'dep-1', amount: 100000, status: DepositStatus.PENDING },
    });
    txMock.invoice.findFirst.mockResolvedValueOnce({ paidAmount: 0 });

    await expect(
      service.terminate(
        'l-unpaid',
        {
          terminationDate: '2027-01-10',
          reason: 'Exit',
          depositDeductions: [{ reason: 'Damage', amount: 10000 }],
        },
        manager,
        {},
        new Date('2027-01-10T00:00:00Z'),
      ),
    ).rejects.toThrow(/exceed the paid deposit/i);
  });
});
