import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma, Role, UnitStatus, UserStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { UnitsService } from './units.service';

describe('UnitsService', () => {
  const manager: AuthenticatedUser = {
    id: 'mgr-1',
    email: 'manager@example.com',
    role: Role.PROPERTY_MANAGER,
    status: UserStatus.ACTIVE,
  };

  const ownerUser: AuthenticatedUser = {
    id: 'owner-user-1',
    email: 'owner1@example.com',
    role: Role.OWNER,
    status: UserStatus.ACTIVE,
  };

  const txMock = {
    unit: { create: jest.fn(), update: jest.fn(), findFirst: jest.fn() },
  };

  const prismaMock = {
    property: { findFirst: jest.fn() },
    unit: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };

  const auditMock = {
    log: jest.fn(),
  };

  let service: UnitsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new UnitsService(
      prismaMock as unknown as PrismaService,
      auditMock as unknown as AuditService,
    );
  });

  it('rejects duplicate unitNumber in the same property (409)', async () => {
    prismaMock.property.findFirst.mockResolvedValue({
      id: 'prop-1',
      owner: { userId: 'owner-user-1' },
    });
    prismaMock.unit.findFirst.mockResolvedValue({ id: 'existing-unit' });

    await expect(
      service.create(
        'prop-1',
        { unitNumber: '101', bedrooms: 1, bathrooms: 1, baseRent: 150000 },
        manager,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects bulk creation with duplicate unit numbers in payload without touching transaction', async () => {
    prismaMock.property.findFirst.mockResolvedValue({
      id: 'prop-1',
      owner: { userId: 'owner-user-1' },
    });

    await expect(
      service.bulkCreate(
        'prop-1',
        {
          units: [
            { unitNumber: 'A1', bedrooms: 1, bathrooms: 1, baseRent: 100000 },
            { unitNumber: 'A1', bedrooms: 2, bathrooms: 1, baseRent: 120000 },
          ],
        },
        manager,
      ),
    ).rejects.toThrow(ConflictException);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('rejects manual transition TO or FROM OCCUPIED (400)', async () => {
    prismaMock.unit.findFirst.mockResolvedValueOnce({
      id: 'u-1',
      propertyId: 'prop-1',
      unitNumber: '101',
      status: UnitStatus.VACANT,
    });
    await expect(service.update('u-1', { status: UnitStatus.OCCUPIED }, manager)).rejects.toThrow(
      BadRequestException,
    );

    prismaMock.unit.findFirst.mockResolvedValueOnce({
      id: 'u-2',
      propertyId: 'prop-1',
      unitNumber: '102',
      status: UnitStatus.OCCUPIED,
    });
    await expect(service.update('u-2', { status: UnitStatus.VACANT }, manager)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('allows manual transition VACANT <-> UNDER_MAINTENANCE and writes audit log', async () => {
    prismaMock.unit.findFirst.mockResolvedValue({
      id: 'u-1',
      propertyId: 'prop-1',
      unitNumber: '101',
      status: UnitStatus.VACANT,
      baseRent: 150000,
    });
    txMock.unit.update.mockResolvedValue({
      id: 'u-1',
      propertyId: 'prop-1',
      unitNumber: '101',
      status: UnitStatus.UNDER_MAINTENANCE,
      baseRent: 150000,
    });

    const updated = await service.update('u-1', { status: UnitStatus.UNDER_MAINTENANCE }, manager);

    expect(updated.status).toBe(UnitStatus.UNDER_MAINTENANCE);
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.UNIT_STATUS_CHANGED, entityId: 'u-1' }),
      txMock,
    );
  });

  it('forbids OWNER from reading another owner unit (403)', async () => {
    prismaMock.unit.findFirst.mockResolvedValue({
      id: 'u-9',
      property: { owner: { userId: 'different-owner' } },
    });

    await expect(service.findOne('u-9', ownerUser)).rejects.toThrow(ForbiddenException);
  });

  it('supports internal setOccupancyStatus helper for Phase 3 leases module', async () => {
    txMock.unit.findFirst.mockResolvedValue({ id: 'u-1', status: UnitStatus.VACANT });

    await service.setOccupancyStatus(
      txMock as unknown as Prisma.TransactionClient,
      'u-1',
      true,
      'mgr-1',
    );

    expect(txMock.unit.update).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { status: UnitStatus.OCCUPIED },
    });
  });
});
