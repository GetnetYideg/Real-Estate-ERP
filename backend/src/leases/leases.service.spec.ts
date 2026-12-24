import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LeaseStatus, Role, UnitStatus, UserStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common';
import { parseCalendarDate } from '../common/utils/date.util';
import { PrismaService } from '../prisma/prisma.service';
import { LeasesService } from './leases.service';

describe('LeasesService (CRUD)', () => {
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
    lease: { create: jest.fn(), update: jest.fn(), delete: jest.fn() },
  };

  const prismaMock = {
    unit: { findFirst: jest.fn() },
    tenant: { findFirst: jest.fn() },
    lease: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };

  const auditMock = {
    log: jest.fn(),
  };

  const configMock = {
    get: jest.fn().mockReturnValue({ timezone: 'UTC' }),
  };

  let service: LeasesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new LeasesService(
      prismaMock as unknown as PrismaService,
      auditMock as unknown as AuditService,
      configMock as unknown as ConfigService,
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
});
